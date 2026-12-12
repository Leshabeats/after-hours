import type { Database } from "../db/postgres.ts";
import type { TaskRef } from "../starting-tasks.ts";

export type TaskCheck = TaskRef & { checkedAt: number; available: boolean };

/** A detail-page response can suppress a task until a fresher check or the next
 * published snapshot. No GitHub call ever happens in a discovery read. */
export async function recordTaskCheck(db: Database, check: TaskCheck) {
  const { owner, repo, number, checkedAt, available } = check;
  await db.query(
    `
    INSERT INTO task_availability(snapshot_id,repo_id,number,checked_at,available)
    SELECT DISTINCT r.id,card->>'id',$3::integer,$4::bigint,$5::boolean
    FROM discovery_sync_state s JOIN discovery_runs r
      ON r.id=s.published_run_id AND r.status='completed' AND r.world_id=s.id
    CROSS JOIN LATERAL jsonb_array_elements(r.snapshot->'cards') card
    WHERE card->'isPublic'='true'::jsonb AND r.snapshot->'issuesIndexed'='true'::jsonb
      AND lower(card->>'owner')=lower($1) AND lower(card->>'repo')=lower($2)
      AND EXISTS(SELECT 1 FROM jsonb_array_elements(card->'issues') issue
        WHERE issue->>'number'=($3::integer)::text AND (issue->>'checkedAt')::bigint <= $4)
    ORDER BY 1,2
    ON CONFLICT (snapshot_id,repo_id,number) DO UPDATE
      SET checked_at=EXCLUDED.checked_at,available=EXCLUDED.available
      WHERE task_availability.checked_at < EXCLUDED.checked_at
        OR (task_availability.checked_at = EXCLUDED.checked_at AND NOT EXCLUDED.available)
  `,
    [owner, repo, number, checkedAt, available],
  );
}

export async function observeTask(check: TaskCheck) {
  try {
    const { getPool } = await import("../db/postgres.ts");
    await recordTaskCheck(getPool(), check);
  } catch {
    // A failed advisory observation cannot prevent seeing the task on GitHub.
    console.warn("Could not save task availability");
  }
}
