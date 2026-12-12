import type { Database } from "../db/postgres.ts";
import type { ResearchRepo } from "../research/store.ts";

/** The client supplies a journal version, never a run, thread or account id.
 * Recheck the linked row under both locks in ingest, including for a late click. */
export async function interruptFromJournal(
  db: Database,
  repo: ResearchRepo,
  userId: string,
  missionId: string,
  expected: string,
) {
  const { rows } = await db.query<{
    thread_id: string;
    mission_id: string;
    owner: string;
    repo: string;
    number: number;
    is_pr: boolean;
    updated_at: number;
  }>(
    `SELECT r.thread_id, r.mission_id,r.owner,r.repo,r.number,r.is_pr,r.updated_at
     FROM journal j JOIN research_runs r ON r.id=j.research_run_id AND j.user_id=r.user_id
     WHERE j.user_id=$1 AND lower(j.mission_id)=lower($2) AND j.revision::text=$3
       AND r.status IN ('in_progress','waiting') AND r.thread_id ~ '^mcp_[a-f0-9]{48}$'`,
    [userId, missionId, expected],
  );
  const run = rows[0];
  if (!run) return false;
  const accepted = await repo.ingest(userId, {
    threadId: run.thread_id,
    missionId: run.mission_id,
    owner: run.owner,
    repo: run.repo,
    number: run.number,
    isPr: run.is_pr,
    at: Date.now(),
    status: "interrupted",
    turns: [],
    limit: null,
    expectedRevision: run.updated_at,
    expectedJournalRevision: expected,
  });
  return accepted.ok;
}
