import { createServerFn } from "@tanstack/react-start";
import type { GrantLoad, LimitLoad } from "../research/api";
import type { UsageLoad } from "../usage/api";
import { z } from "zod";
import { githubOAuthConfigured } from "@/lib/auth/flags";
import { consistentMission, importDeviceJournalSchema, takeInputSchema } from "./schema";
import { entryKey, LOG_STATUSES, type AuthSnapshot } from "./types";

async function loadSession() {
  const { readJournalSession } = await import("@/lib/auth/session");
  return readJournalSession();
}

async function loadJournal() {
  const { getJournalRepo } = await import("@/lib/auth/db");
  return getJournalRepo();
}

export const getAuthSnapshot = createServerFn({ method: "POST" }).handler(
  async (): Promise<AuthSnapshot> => {
    const configured = githubOAuthConfigured();
    const session = await loadSession();
    if (!session) return { configured, user: null, entries: null };
    try {
      const entries = await (await loadJournal()).list(session.user.id);
      return { configured, ...session, entries };
    } catch {
      // A database outage is not a sign-out. Do not mutate the device journal.
      return { configured, ...session, entries: null, unavailable: true };
    }
  },
);

type JournalDetails = {
  sessionTag?: string;
  grants: GrantLoad;
  limit: LimitLoad;
  usage: UsageLoad;
};

// One private request per journal page. Keep the cost and each connector
// panel independent so a failed read never replaces healthy data.
export const getJournalDetails = createServerFn({ method: "POST" }).handler(
  async (): Promise<JournalDetails> => {
    const session = await loadSession();
    if (!session)
      return {
        grants: { ok: "anonymous" },
        limit: { ok: "anonymous" },
        usage: { status: "anonymous" },
      };
    const { getResearchRepo, getUsageRepo } = await import("../auth/db");
    const { id } = session.user;
    const [grants, limit, usage] = await Promise.allSettled([
      (async () => getResearchRepo().listGrants(id))(),
      (async () => getResearchRepo().readLimit(id))(),
      (async () => getUsageRepo().summary(id))(),
    ]);
    return {
      sessionTag: session.sessionTag,
      grants:
        grants.status === "fulfilled"
          ? { ok: "account", grants: grants.value, checkedAt: Date.now() }
          : { ok: "error" },
      limit: limit.status === "fulfilled" ? { ok: "account", limit: limit.value } : { ok: "error" },
      usage:
        usage.status === "fulfilled"
          ? { status: "ready", usage: usage.value }
          : { status: "error" },
    };
  },
);

const sessionTag = z.string().min(1).max(64);
const guarded = { id: z.string().min(1).max(220), expected: z.string().min(1).max(64) };

export const signOut = createServerFn({ method: "POST" })
  .validator(z.object({ sessionTag }))
  .handler(async ({ data }) => {
    const session = await loadSession();
    if (!session || session.sessionTag !== data.sessionTag) return { ok: false };
    const { clearSession } = await import("@/lib/auth/session");
    clearSession();
    return { ok: true };
  });

export const changeJournal = createServerFn({ method: "POST" })
  .validator(
    z.object({
      sessionTag,
      change: z.discriminatedUnion("action", [
        z.object({
          action: z.literal("take"),
          entry: takeInputSchema.refine(consistentMission),
          resumeAt: z.number().int().nonnegative().safe().optional(),
        }),
        z.object({ action: z.literal("set"), ...guarded, status: z.enum(LOG_STATUSES) }),
        z.object({ action: z.literal("drop"), ...guarded }),
        z.object({ action: z.literal("interrupt"), ...guarded }),
      ]),
    }),
  )
  .handler(async ({ data }) => {
    const session = await loadSession();
    if (!session || session.sessionTag !== data.sessionTag) return { ok: "session" as const };
    const repo = await loadJournal();
    const { id } = session.user;
    const c = data.change;
    if (c.action === "interrupt") {
      const [{ getPool }, { getResearchRepo }, { interruptFromJournal }] = await Promise.all([
        import("../db/postgres"),
        import("../auth/db"),
        import("./progress"),
      ]);
      const accepted = await interruptFromJournal(
        getPool(),
        getResearchRepo(),
        id,
        c.id,
        c.expected,
      );
      return {
        ok: accepted ? ("saved" as const) : ("conflict" as const),
        entries: await repo.list(id),
      };
    }
    const result =
      c.action === "take"
        ? await repo.take(id, { ...c.entry, takenAt: Date.now(), status: "taken" }, c.resumeAt)
        : c.action === "set"
          ? await repo.setStatus(id, c.id, c.status, c.expected)
          : await repo.drop(id, c.id, c.expected);
    const saved =
      c.action === "take" && c.resumeAt != null
        ? result?.some((entry) => entryKey(entry.id) === entryKey(c.entry.id) && entry.canInterrupt)
        : !!result;
    return {
      ok: saved ? ("saved" as const) : ("conflict" as const),
      entries: result ?? (await repo.list(id)),
    };
  });

export const importDeviceJournal = createServerFn({ method: "POST" })
  .validator(z.object({ sessionTag, journal: importDeviceJournalSchema }))
  .handler(async ({ data }) => {
    const session = await loadSession();
    if (!session || session.sessionTag !== data.sessionTag) return { ok: "session" as const };
    const result = await (await loadJournal()).importIfEmpty(session.user.id, data.journal.entries);
    return {
      ok: result.imported ? ("imported" as const) : ("keep-server" as const),
      entries: result.entries,
      skipped: data.journal.skipped,
    };
  });
