import type { Pool } from "pg";
import { transaction, type Database } from "../db/postgres.ts";
import { summarizeUsage, USAGE_WEEK_MS } from "./stats.ts";
import type { UsageEvent, UsageSummary } from "./types.ts";

export type UsageRepo = {
  summary: (userId: string, now?: number) => Promise<UsageSummary>;
  list: (userId: string) => Promise<UsageEvent[]>;
  record: (userId: string, event: UsageEvent) => Promise<UsageEvent[]>;
};

function clone(event: UsageEvent): UsageEvent {
  return { ...event };
}

export function createMemoryUsage(): UsageRepo {
  const byUser = new Map<string, UsageEvent[]>();

  function list(userId: string) {
    return (byUser.get(userId) ?? [])
      .slice()
      .sort((a, b) => b.at - a.at)
      .map(clone);
  }

  return {
    async summary(userId, now) {
      return summarizeUsage(list(userId), now);
    },
    async list(userId) {
      return list(userId);
    },
    async record(userId, event) {
      const current = byUser.get(userId) ?? [];
      byUser.set(userId, [clone(event), ...current]);
      return list(userId);
    },
  };
}
type UsageRow = {
  at: number;
  harness: string;
  model: string;
  input_tokens: number;
  output_tokens: number;
  mission_id: string | null;
};

export function createPostgresUsage(pool: Pool): UsageRepo {
  async function list(db: Database, userId: string): Promise<UsageEvent[]> {
    const result = await db.query<UsageRow>(
      "SELECT * FROM usage_events WHERE user_id = $1 ORDER BY at DESC, id DESC",
      [userId],
    );
    return result.rows.map((row) => ({
      at: row.at,
      harness: row.harness,
      model: row.model,
      inputTokens: row.input_tokens,
      outputTokens: row.output_tokens,
      ...(row.mission_id ? { missionId: row.mission_id } : {}),
    }));
  }
  return {
    list: (userId) => list(pool, userId),
    async summary(userId, now = Date.now()) {
      // Only the three journal counters cross the database connection.
      const result = await pool.query<UsageSummary>(
        `
        SELECT coalesce(sum(input_tokens::bigint+output_tokens) FILTER (WHERE at BETWEEN $2 AND $3),0)::bigint AS "weekTokens",
          coalesce(sum(input_tokens::bigint+output_tokens),0)::bigint AS "allTimeTokens",
          (SELECT harness FROM usage_events WHERE user_id=$1 AND at<=$3 ORDER BY at DESC,id DESC LIMIT 1) AS "lastHarness"
        FROM usage_events WHERE user_id=$1
      `,
        [userId, now - USAGE_WEEK_MS, now],
      );
      return result.rows[0];
    },
    record: (userId, event) =>
      transaction(pool, `usage:${userId}`, async (db) => {
        await db.query(
          `INSERT INTO usage_events
        (user_id, at, harness, model, input_tokens, output_tokens, mission_id)
        VALUES ($1,$2,$3,$4,$5,$6,$7)`,
          [
            userId,
            event.at,
            event.harness,
            event.model,
            event.inputTokens,
            event.outputTokens,
            event.missionId ?? null,
          ],
        );
        return list(db, userId);
      }),
  };
}
