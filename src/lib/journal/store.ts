import { randomUUID } from "node:crypto";
import type { ResearchRun } from "../research/types.ts";
import { classifyKind } from "../kinds.ts";
import type { Pool } from "pg";
import { transaction, type Database } from "../db/postgres.ts";
import {
  uniqueEntries,
  entryKey,
  isKind,
  isLogStatus,
  type LogEntry,
  type LogStatus,
} from "./types.ts";

export type JournalImportResult = {
  imported: boolean;
  entries: LogEntry[];
};

export type JournalRepo = {
  list: (userId: string) => Promise<LogEntry[]>;
  take: (userId: string, entry: LogEntry, resumeAt?: number) => Promise<LogEntry[]>;
  setStatus: (
    userId: string,
    id: string,
    status: LogStatus,
    expected?: string,
  ) => Promise<LogEntry[] | null>;
  drop: (userId: string, id: string, expected?: string) => Promise<LogEntry[] | null>;
  importIfEmpty: (userId: string, entries: LogEntry[]) => Promise<JournalImportResult>;
};

function clone(entry: LogEntry): LogEntry {
  return { ...entry };
}

export function createMemoryJournal(): JournalRepo {
  const imported = new Set<string>();
  const byUser = new Map<string, LogEntry[]>();

  function list(userId: string) {
    return (byUser.get(userId) ?? []).map(clone);
  }

  return {
    async list(userId) {
      return list(userId);
    },
    async take(userId, entry, resumeAt) {
      if (resumeAt != null) return list(userId); // This standalone store has no linked research.
      const current = byUser.get(userId) ?? [];
      if (current.some((item) => entryKey(item.id) === entryKey(entry.id))) return list(userId);
      byUser.set(userId, [{ ...entry, revision: randomUUID() }, ...current]);
      return list(userId);
    },
    async setStatus(userId, id, status, expected) {
      const current = byUser.get(userId);
      if (
        !current?.some(
          (item) => entryKey(item.id) === entryKey(id) && (!expected || item.revision === expected),
        )
      )
        return null;
      byUser.set(
        userId,
        current.map((item) =>
          entryKey(item.id) === entryKey(id) ? { ...item, status, revision: randomUUID() } : item,
        ),
      );
      return list(userId);
    },
    async drop(userId, id, expected) {
      const current = byUser.get(userId);
      if (
        !current?.some(
          (item) => entryKey(item.id) === entryKey(id) && (!expected || item.revision === expected),
        )
      )
        return null;
      byUser.set(
        userId,
        current.filter((item) => entryKey(item.id) !== entryKey(id)),
      );
      return list(userId);
    },
    async importIfEmpty(userId, entries) {
      const current = byUser.get(userId) ?? [];
      if (current.length > 0 || imported.has(userId))
        return { imported: false, entries: list(userId) };
      if (entries.length) imported.add(userId);
      byUser.set(
        userId,
        uniqueEntries(entries).map((entry) => ({ ...entry, revision: randomUUID() })),
      );
      return { imported: true, entries: list(userId) };
    },
  };
}

type JournalRow = {
  mission_id: string;
  owner: string;
  repo: string;
  number: number;
  title: string;
  kind: string;
  url: string;
  is_pr: boolean;
  status: string;
  taken_at: number;
  revision: string | null;
  research_status: ResearchRun["status"] | null;
  published: boolean;
  can_interrupt: boolean;
};

// Keep legacy case variants readable without deleting or rewriting user history.
const order = 'j.taken_at DESC, j.mission_id COLLATE "C" ASC';

export function createPostgresJournal(pool: Pool): JournalRepo {
  async function list(db: Database, userId: string) {
    const result = await db.query<JournalRow>(
      `SELECT j.*, r.status AS research_status,r.published_at IS NOT NULL AS published,
        r.status IN ('in_progress','waiting') AND r.thread_id ~ '^mcp_[a-f0-9]{48}$' AS can_interrupt
      FROM journal j LEFT JOIN research_runs r ON r.id=j.research_run_id AND r.user_id=j.user_id
      WHERE j.user_id = $1 ORDER BY ${order}`,
      [userId],
    );
    return uniqueEntries(
      result.rows.flatMap((row): LogEntry[] => {
        if (!isKind(row.kind) || !isLogStatus(row.status)) return [];
        return [
          {
            id: row.mission_id,
            owner: row.owner,
            repo: row.repo,
            number: row.number,
            title: row.title,
            kind: row.kind,
            url: row.url,
            isPr: row.is_pr,
            status: row.status,
            takenAt: row.taken_at,
            revision: row.revision ?? "0",
            ...(row.can_interrupt ? { canInterrupt: true } : {}),
            ...(row.research_status
              ? { researchStatus: row.research_status, published: row.published }
              : {}),
          },
        ];
      }),
    );
  }

  async function matches(db: Database, userId: string, id: string, expected?: string) {
    if (!expected) return true;
    const found = await db.query<{ revision: string }>(
      `SELECT coalesce(j.revision::text,'0') AS revision FROM journal j
      WHERE j.user_id=$1 AND lower(j.mission_id)=lower($2) ORDER BY ${order} LIMIT 1`,
      [userId, id],
    );
    return found.rows[0]?.revision === expected;
  }

  async function insert(db: Database, userId: string, entry: LogEntry, resumeAt?: number) {
    await db.query(
      `INSERT INTO journal
      (user_id, mission_id, owner, repo, number, title, kind, url, is_pr, status, taken_at,research_run_id)
      SELECT $1,$2,$3,$4,$5,$6,$7,$8,$9,CASE WHEN active.id IS NULL THEN $10 ELSE 'shipping' END,$11,active.id
      FROM (VALUES (1)) AS requested
      LEFT JOIN latest_mcp_runs active ON active.user_id=$1 AND active.mission_key=lower($2)
        AND active.status IN ('in_progress','waiting')
      WHERE ($12::bigint IS NULL OR active.created_at=$12)
        AND NOT EXISTS(SELECT 1 FROM journal WHERE user_id=$1 AND lower(mission_id)=lower($2))
      ON CONFLICT DO NOTHING`,
      [
        userId,
        entry.id,
        entry.owner,
        entry.repo,
        entry.number,
        entry.title,
        entry.kind,
        entry.url,
        entry.isPr,
        entry.status,
        entry.takenAt,
        resumeAt ?? null,
      ],
    );
  }
  return {
    list: (userId) => list(pool, userId),
    take: (userId, entry, resumeAt) =>
      transaction(pool, `journal:${userId}`, async (db) => {
        // A restore racing completion or a new launch cannot create a new "taken" entry.
        await insert(db, userId, entry, resumeAt);
        return list(db, userId);
      }),
    setStatus: (userId, id, status, expected) =>
      transaction(pool, `journal:${userId}`, async (db) => {
        if (!(await matches(db, userId, id, expected))) return null;
        const result = await db.query(
          "UPDATE journal SET status = $1 WHERE user_id = $2 AND lower(mission_id) = lower($3)",
          [status, userId, id],
        );
        return result.rowCount ? list(db, userId) : null;
      }),
    drop: (userId, id, expected) =>
      transaction(pool, `journal:${userId}`, async (db) => {
        if (!(await matches(db, userId, id, expected))) return null;
        const result = await db.query(
          "DELETE FROM journal WHERE user_id = $1 AND lower(mission_id) = lower($2)",
          [userId, id],
        );
        return result.rowCount ? list(db, userId) : null;
      }),
    importIfEmpty: (userId, entries) =>
      transaction(pool, `journal:${userId}`, async (db) => {
        const current = await list(db, userId);
        if (current.length) return { imported: false, entries: current };
        if (entries.length) {
          const marker = await db.query(
            "INSERT INTO journal_device_imports(user_id) VALUES ($1) ON CONFLICT DO NOTHING",
            [userId],
          );
          if (!marker.rowCount) return { imported: false, entries: current };
        }
        // One round trip for up to 200 device rows. User identity and generated
        // revisions are deliberately absent from the JSON record schema.
        if (entries.length)
          await db.query(
            `
          INSERT INTO journal (user_id,mission_id,owner,repo,number,title,kind,url,is_pr,status,taken_at,research_run_id)
          SELECT $1,item.id,item.owner,item.repo,item.number,item.title,item.kind,item.url,item."isPr",
            CASE WHEN active.id IS NULL THEN item.status ELSE 'shipping' END,item."takenAt",active.id
          FROM jsonb_to_recordset($2::jsonb) AS item(id text,owner text,repo text,number integer,
            title text,kind text,url text,"isPr" boolean,status text,"takenAt" bigint)
          LEFT JOIN latest_mcp_runs active ON active.user_id=$1 AND active.mission_key=lower(item.id)
            AND active.status IN ('in_progress','waiting')
          WHERE NOT EXISTS(SELECT 1 FROM journal j WHERE j.user_id=$1 AND lower(j.mission_id)=lower(item.id))
          ON CONFLICT DO NOTHING`,
            [userId, JSON.stringify(uniqueEntries(entries))],
          );
        return { imported: true, entries: await list(db, userId) };
      }),
  };
}

export async function upsertUser(
  db: Database,
  user: { id: string; login: string; name: string; avatarUrl: string },
) {
  await db.query(
    `INSERT INTO users (id, login, name, avatar_url, created_at)
    VALUES ($1,$2,$3,$4,$5) ON CONFLICT (id) DO UPDATE SET
    login = excluded.login, name = excluded.name, avatar_url = excluded.avatar_url`,
    [user.id, user.login, user.name, user.avatarUrl, Date.now()],
  );
}

/** Called after the run write, under the same transaction and journal:<owner> lock.
 * A later delivery may only touch the row linked to that run. Removing a task is sticky.
 */
export async function syncResearchEntry(
  db: Database,
  run: ResearchRun,
  title: string | undefined,
  first: boolean,
) {
  const { userId, missionId, owner, repo, number, isPr, id, status, createdAt } = run;
  const next: LogStatus =
    status === "completed"
      ? "shipped"
      : status === "failed" || status === "interrupted"
        ? "taken"
        : "shipping";
  if (first && title) {
    const kind = classifyKind({
      title,
      labels: [],
      isPr,
      createdAt: new Date(createdAt).toISOString(),
    });
    const created = await db.query(
      `INSERT INTO journal(user_id,mission_id,owner,repo,number,title,kind,url,is_pr,status,taken_at,research_run_id)
      SELECT $1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12
      WHERE NOT EXISTS (SELECT 1 FROM journal WHERE user_id=$1 AND lower(mission_id)=lower($2))
      ON CONFLICT DO NOTHING`,
      [
        userId,
        missionId,
        owner,
        repo,
        number,
        title.slice(0, 500),
        kind,
        "https://github.com/" +
          owner +
          "/" +
          repo +
          "/" +
          (isPr ? "pull" : "issues") +
          "/" +
          number,
        isPr,
        next,
        createdAt,
        id,
      ],
    );
    if (created.rowCount) return;
  }
  await db.query(
    `UPDATE journal SET research_run_id=$3,
    status=CASE WHEN status='shipped' AND $4='taken' THEN status ELSE $4 END
    WHERE user_id=$1 AND lower(mission_id)=lower($2) AND
      (research_run_id=$3 OR ($5 AND (research_run_id IS NULL OR NOT EXISTS (
        SELECT 1 FROM research_runs current_run WHERE current_run.id=journal.research_run_id
          AND current_run.created_at > $6
      ))))`,
    [userId, missionId, id, next, first, createdAt],
  );
}
