import type { Database } from "./db/postgres.ts";

const WEEK_MS = 7 * 24 * 60 * 60 * 1000;

export function parseBetaWeek(monday: string) {
  const start = new Date(`${monday}T00:00:00.000Z`);
  if (
    !/^\d{4}-\d{2}-\d{2}$/.test(monday) ||
    start.getUTCDay() !== 1 ||
    start.toISOString().split("T")[0] !== monday
  ) {
    throw new Error("Укажи понедельник в формате YYYY-MM-DD через --week.");
  }
  const end = new Date(start.getTime() + WEEK_MS);
  return {
    startAt: start.getTime(),
    endAt: end.getTime(),
    startDay: monday,
    endDay: end.toISOString().split("T")[0],
  };
}

export async function insertMissionChoice(db: Database, id: string, signedIn: boolean, at: number) {
  await db.query(
    `INSERT INTO beta_mission_choices (id, selected_at, signed_in)
     VALUES ($1, $2, $3)
     ON CONFLICT (id) DO NOTHING`,
    [id, at, signedIn],
  );
}

export async function readBetaReport(db: Database, week: ReturnType<typeof parseBetaWeek>) {
  const {
    rows: [counts],
  } = await db.query<{
    signedIn: number;
    anonymous: number;
    started: number;
    firstPublished: number;
    startedAnotherTask: number;
  }>(
    `WITH first_publications AS (
       SELECT user_id, min(first_published_at) AS published_at
       FROM research_runs
       WHERE first_published_at < $2
       GROUP BY user_id
     ),
     first_task_starts AS (
       SELECT user_id, min(created_at) AS started_at
       FROM research_runs
       WHERE created_at < $2
       GROUP BY user_id, lower(owner), lower(repo), number
     ),
     ordered_task_starts AS (
       SELECT user_id, started_at,
         row_number() OVER (PARTITION BY user_id ORDER BY started_at) AS task_number
       FROM first_task_starts
     )
     SELECT
       count(*) FILTER (WHERE signed_in) AS "signedIn",
       count(*) FILTER (WHERE NOT signed_in) AS anonymous,
       (SELECT count(DISTINCT user_id) FROM research_runs
         WHERE created_at >= $1 AND created_at < $2) AS started,
       (SELECT count(*) FROM first_publications WHERE published_at >= $1) AS "firstPublished",
       (SELECT count(DISTINCT user_id) FROM ordered_task_starts
         WHERE started_at >= $1 AND task_number > 1) AS "startedAnotherTask"
     FROM beta_mission_choices
     WHERE selected_at >= $1 AND selected_at < $2`,
    [week.startAt, week.endAt],
  );
  const { signedIn, anonymous, started, firstPublished, startedAnotherTask } = counts;
  return {
    weekStarting: week.startDay,
    weekEndingExclusive: week.endDay,
    timezone: "UTC",
    choices: { total: signedIn + anonymous, signedIn, anonymous },
    authors: { started, firstPublished, startedAnotherTask },
  };
}
