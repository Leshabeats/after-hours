import { actionableTitle, discoveryIssueSchema } from "./issues.ts";
import {
  DISCOVERY_WORLD_IDS,
  ISSUE_MAX_AGE_MS,
  type DiscoveryWorld,
  type DiscoveryIssue,
} from "./types.ts";
import { githubSlug } from "../github-slug.ts";
import { validIssueNumber } from "../kinds.ts";
import {
  findStartingTask,
  startingTasks,
  plans,
  taskId,
  type StartingTask,
} from "../starting-tasks.ts";
import { singleFlight } from "../single-flight.ts";
import type { Database } from "../db/postgres.ts";
import { blockedRepositories } from "./store.ts";

const labels = { web: "Web", linux: "Linux", games: "GameDev", ai: "AI", data: "Data" };
const handChecked = Date.UTC(2026, 11, 12, 15, 39);
export type TaskFeed = {
  source: "daily" | "selection" | "empty" | "unavailable";
  updatedAt: number | null;
  tasks: StartingTask[];
};
export type FeedRow = {
  world: DiscoveryWorld;
  generatedAt: number;
  repoId: string;
  owner: string;
  repo: string;
  language: string | null;
  issue: DiscoveryIssue;
  published: boolean;
};

const priority = { reproduction: 8, behavior: 5, file: 1 };
function score(r: FeedRow) {
  const curated = findStartingTask(taskId({ ...r, number: r.issue.number }));
  const focused =
    /\b(?:bug|tests?|typo|docs?|regression|flaky|wrong|fails?|intermittent|assertion|crash|error)\b/i.test(
      r.issue.title,
    );
  return (
    Number(!r.published) * 100 +
    Number(!!curated) * 20 +
    priority[r.issue.evidence] +
    (focused ? 2 : 0)
  );
}
const fresh = (at: number, now: number) =>
  Number.isSafeInteger(at) && at <= now && now - at < ISSUE_MAX_AGE_MS;

export function rankTasks(rows: FeedRow[], now: number): StartingTask[] {
  const seen = new Set<string>();
  const seenStableIds = new Set<string>();
  const usedProjects = new Set<string>();
  const groups = new Map<string, StartingTask[]>();
  const candidates = rows
    .filter(
      (r) =>
        Object.hasOwn(labels, r.world) &&
        fresh(r.generatedAt, now) &&
        r.owner?.length <= 39 &&
        githubSlug(r.owner) &&
        githubSlug(r.repo) &&
        /^\d+$/.test(r.repoId) &&
        discoveryIssueSchema.safeParse(r.issue).success &&
        validIssueNumber(r.issue.number) &&
        fresh(r.issue.checkedAt, now) &&
        r.issue.checkedAt <= r.generatedAt &&
        actionableTitle(r.issue.title),
    )
    .sort(
      (a, b) =>
        score(b) - score(a) ||
        b.issue.checkedAt - a.issue.checkedAt ||
        a.repoId.localeCompare(b.repoId) ||
        a.issue.number - b.issue.number,
    );

  for (const r of candidates) {
    const {
      owner,
      repo,
      language,
      issue: { number, title, checkedAt, evidence },
    } = r;
    const id = taskId({ owner, repo, number }).toLowerCase();
    const stable = r.repoId + "#" + number;
    if (seen.has(id) || seenStableIds.has(stable)) continue;
    seen.add(id);
    seenStableIds.add(stable);
    const curated = findStartingTask(id);
    const plan = plans[evidence];
    const task: StartingTask = {
      owner,
      repo,
      number,
      language,
      checkedAt,
      world: labels[r.world],
      title: curated?.title ?? title.trim(),
      ...(curated ? { originalTitle: title.trim() } : {}),
      icon: curated?.icon ?? plan.icon,
      minutes: curated?.minutes ?? plan.minutes,
      reason: evidence,
    };
    const key = task.world + (usedProjects.has(r.repoId) ? "-next" : "");
    usedProjects.add(r.repoId);
    const group = groups.get(key) ?? [];
    group.push(task);
    groups.set(key, group);
  }
  // Interleave directions, then show second issues from the same project.
  const ordered: StartingTask[] = [];
  for (const suffix of ["", "-next"]) {
    const queues = Object.values(labels).map((w) => groups.get(w + suffix) ?? []);
    while (queues.some((q) => q.length)) {
      for (const q of queues) {
        const task = q.shift();
        if (task) ordered.push(task);
      }
    }
  }
  return ordered.slice(0, 60);
}

export async function readTaskFeed(db: Database, now = Date.now()): Promise<TaskFeed> {
  // Only the atomically published snapshots. Read visibility, issues and report
  // presence in the same database snapshot. Never serialize repository metadata.
  const result = await db.query<{
    world_id: number;
    generatedAt: number;
    rows: Omit<FeedRow, "world" | "generatedAt">[];
  }>(
    `
    WITH published AS MATERIALIZED (
      SELECT s.id AS world_id, r.id, r.snapshot, ARRAY(${blockedRepositories("s.id")}) AS blocked
      FROM discovery_sync_state s JOIN discovery_runs r ON r.id=s.published_run_id
        AND r.status='completed' AND r.world_id=s.id
    )
    SELECT r.world_id, (r.snapshot->>'generatedAt')::bigint AS "generatedAt",
      COALESCE((
        SELECT jsonb_agg(jsonb_build_object(
          'repoId',card->>'id','owner',card->>'owner','repo',card->>'repo',
          'language',card->>'language','issue',issue,'published',EXISTS(
            SELECT 1 FROM research_runs pr WHERE lower(pr.owner)=lower(card->>'owner')
            AND lower(pr.repo)=lower(card->>'repo') AND pr.number::text=issue->>'number'
            AND pr.status='completed' AND pr.published_at IS NOT NULL AND pr.report_json IS NOT NULL
          )))
        FROM jsonb_array_elements(r.snapshot->'cards') card
        CROSS JOIN LATERAL jsonb_array_elements(card->'issues') issue
        WHERE card->'isPublic'='true'::jsonb AND r.snapshot->'issuesIndexed'='true'::jsonb
          AND coalesce(card->>'world','games')=($1::jsonb->>(r.world_id::text))
          AND NOT EXISTS (SELECT 1 FROM task_availability a
            WHERE a.snapshot_id=r.id AND a.repo_id=card->>'id' AND a.number::text=issue->>'number'
              AND NOT a.available)
          AND card->>'id' <> ALL(r.blocked)
      ),'[]'::jsonb) AS rows
    FROM published r ORDER BY r.world_id
  `,
    [JSON.stringify(byWorldId)],
  );
  const rows = result.rows.flatMap(({ world_id, generatedAt, rows }) =>
    rows.map((row) => ({ ...row, generatedAt, world: byWorldId[world_id] })),
  );
  const tasks = rankTasks(rows, now);
  if (tasks.length)
    return { source: "daily", updatedAt: Math.min(...tasks.map((t) => t.checkedAt!)), tasks };
  // Bootstrap a fresh database only. A published empty, expired or revoked selection wins.
  if (!result.rows.length && fresh(handChecked, now)) {
    return {
      source: "selection",
      updatedAt: handChecked,
      tasks: startingTasks.map((t) => ({ ...t, checkedAt: handChecked })),
    };
  }
  return { source: "empty", updatedAt: null, tasks: [] };
}

const byWorldId = Object.fromEntries(
  Object.entries(DISCOVERY_WORLD_IDS).map(([world, id]) => [id, world as DiscoveryWorld]),
);
const pending = singleFlight<TaskFeed>();
export function loadTaskFeed() {
  return pending("public", async () => {
    try {
      const { getPool } = await import("../db/postgres.ts");
      return await readTaskFeed(getPool());
    } catch {
      return { source: "unavailable", updatedAt: null, tasks: [] };
    }
  });
}
