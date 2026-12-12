import { createServerFn } from "@tanstack/react-start";
import { z } from "zod";
import type { AuthorBoard, MissionBoard } from "./catalog.ts";
import type { LimitSnapshot, ConnectorGrant } from "./types.ts";

export type GrantLoad =
  | { ok: "anonymous" }
  | { ok: "error" }
  | { ok: "account"; grants: ConnectorGrant[]; checkedAt: number };

async function loadSession() {
  const { readJournalSession } = await import("@/lib/auth/session");
  return readJournalSession();
}

async function loadResearch() {
  const { getResearchRepo } = await import("@/lib/auth/db");
  return getResearchRepo();
}

async function currentUser(tag: string) {
  const session = await loadSession();
  return session?.sessionTag === tag ? session.user : null;
}

const sessionTag = z.string().min(1).max(64);

export const createConnectorGrant = createServerFn({ method: "POST" })
  .validator(z.object({ sessionTag }))
  .handler(
    async ({
      data,
    }): Promise<
      | { ok: "anonymous" }
      | { ok: "error" }
      | { ok: "account"; grant: ConnectorGrant; token: string }
    > => {
      try {
        const user = await currentUser(data.sessionTag);
        if (!user) return { ok: "anonymous" };
        const created = await (await loadResearch()).createGrant(user.id, Date.now());
        return { ok: "account", grant: created.grant, token: created.token };
      } catch {
        return { ok: "error" };
      }
    },
  );

export const revokeConnectorGrant = createServerFn({ method: "POST" })
  .validator(z.object({ id: z.string().trim().min(1).max(80), sessionTag }))
  .handler(
    async ({
      data,
    }): Promise<{ ok: "anonymous" } | { ok: "error" } | { ok: false } | { ok: "account" }> => {
      try {
        const user = await currentUser(data.sessionTag);
        if (!user) return { ok: "anonymous" };
        const grants = await (await loadResearch()).revokeGrant(user.id, data.id, Date.now());
        if (!grants) return { ok: false };
        return { ok: "account" };
      } catch {
        return { ok: "error" };
      }
    },
  );

export type MissionReportLoad =
  { ok: "ready"; board: MissionBoard; sessionTag: string | null } | { ok: "error" };
export type AuthorReportLoad =
  { ok: "ready"; board: AuthorBoard; sessionTag: string | null } | { ok: "error" };
export type LimitLoad =
  { ok: "anonymous" } | { ok: "error" } | { ok: "account"; limit: LimitSnapshot | null };

const missionQuery = z.object({
  owner: z.string().trim().min(1).max(80),
  repo: z.string().trim().min(1).max(120),
  number: z.number().int().positive(),
});

export const listMissionReports = createServerFn({ method: "POST" })
  .validator(missionQuery)
  .handler(async ({ data }): Promise<MissionReportLoad> => {
    try {
      const session = await loadSession();
      const repo = await loadResearch();
      const viewer = session?.user.id ?? null;
      const { refreshBoard } = await import("./refresh-board");
      const board = await refreshBoard(repo, () =>
        repo.missionBoard(data.owner, data.repo, data.number, viewer),
      );
      return { ok: "ready", board, sessionTag: session?.sessionTag ?? null };
    } catch {
      return { ok: "error" };
    }
  });

export const listAuthorReports = createServerFn({ method: "POST" })
  .validator(
    z.object({
      login: z
        .string()
        .trim()
        .regex(/^[A-Za-z0-9-]{1,39}$/),
    }),
  )
  .handler(async ({ data }): Promise<AuthorReportLoad> => {
    try {
      const session = await loadSession();
      const repo = await loadResearch();
      const { refreshBoard } = await import("./refresh-board");
      const board = await refreshBoard(repo, () =>
        repo.authorBoard(data.login, session?.user.id ?? null),
      );
      return { ok: "ready", board, sessionTag: session?.sessionTag ?? null };
    } catch {
      return { ok: "error" };
    }
  });

export const setReportPublished = createServerFn({ method: "POST" })
  .validator(
    z.object({
      id: z.string().trim().min(1).max(80),
      published: z.boolean(),
      sessionTag,
      expectedRevision: z.number().int().nonnegative().safe(),
    }),
  )
  .handler(async ({ data }) => {
    try {
      const user = await currentUser(data.sessionTag);
      if (!user) return { ok: "anonymous" as const };
      const result = await (
        await loadResearch()
      ).setPublished(user.id, data.id, data.published, Date.now(), data.expectedRevision);
      if (result === "updated") return { ok: "account" as const };
      return { ok: result };
    } catch {
      return { ok: "error" as const };
    }
  });
