import assert from "node:assert/strict";
import { it } from "node:test";
import { insertMissionChoice, parseBetaWeek, readBetaReport } from "../beta-report.ts";
import { createPostgresResearch } from "../research/store.ts";
import type { ResearchDelivery } from "../research/types.ts";
import { postgresTest } from "./testing.ts";

const week = parseBetaWeek("2026-11-30");

it("uses a real UTC Monday and an exclusive end for beta reporting", () => {
  assert.equal(week.startAt, Date.UTC(2026, 10, 30));
  assert.equal(week.endAt, Date.UTC(2026, 11, 7));
  assert.throws(() => parseBetaWeek("2026-12-01"), /понедельник/);
  assert.throws(() => parseBetaWeek("2026-02-30"), /понедельник/);
  assert.throws(() => parseBetaWeek(""), /понедельник/);
});

function delivery(
  threadId: string,
  number: number,
  at: number,
  owner = "fixture",
): ResearchDelivery {
  return {
    threadId,
    missionId: `${owner}/project#${number}`,
    owner,
    repo: "project",
    number,
    isPr: false,
    status: "in_progress",
    turns: [],
    limit: null,
    at,
  };
}

postgresTest(
  "beta report keeps first-publication history and counts distinct task starts",
  async (pool) => {
    const { startAt, endAt } = week;
    const signedChoice = "00000000-0000-4000-8000-000000000031";
    await Promise.all([
      insertMissionChoice(pool, signedChoice, true, startAt),
      insertMissionChoice(pool, signedChoice, true, startAt),
    ]);
    await insertMissionChoice(pool, signedChoice, false, endAt);
    await insertMissionChoice(pool, "00000000-0000-4000-8000-000000000032", false, startAt + 1);
    await insertMissionChoice(pool, "00000000-0000-4000-8000-000000000033", false, startAt - 1);
    await insertMissionChoice(pool, "00000000-0000-4000-8000-000000000034", true, endAt);

    const research = createPostgresResearch(pool);
    const report = {
      schemaVersion: 1 as const,
      findings: "A finding",
      work: "A check",
      evidence: [],
      unknowns: [],
      nextSteps: [],
      links: [],
    };
    await research.ingest("repeater", delivery("prior-repeat-task", 10, startAt - 30), "start");
    await research.ingest("repeater", delivery("prior-other-task", 11, startAt - 25), "start");
    await research.ingest("repeater", delivery("same-task", 10, startAt, "FIXTURE"), "start");
    await research.ingest("returning", {
      ...delivery("prior-publication", 12, startAt - 20),
      status: "completed",
      report,
    });
    await research.ingest("returning", delivery("new-task", 13, startAt + 2), "start");
    await research.ingest("returning", {
      ...delivery("another-new-task", 14, startAt + 3),
      status: "completed",
      report,
    });
    const first = delivery("first-run", 15, startAt + 4);
    await research.ingest("new", first, "start");
    const finished = { ...first, status: "completed" as const, report, at: startAt + 5 };
    const deliveries = await Promise.all([
      research.ingest("new", finished),
      research.ingest("new", finished),
    ]);
    assert.equal(deliveries.filter((result) => result.ok && result.replay).length, 1);
    const published = deliveries.find((result) => result.ok && !result.replay);
    assert.ok(published?.ok);
    const run = published.run;
    assert.equal(run.publishedAt, finished.at);
    assert.equal(await research.setPublished("new", run.id, false, endAt + 1), "updated");
    const delayed = await research.ingest("new", { ...finished, at: endAt + 1 });
    assert.ok(delayed.ok && delayed.replay);
    assert.equal(delayed.run.publishedAt, null);
  assert.equal((await readBetaReport(pool, week)).authors.firstPublished, 1);
    assert.equal(await research.setPublished("new", run.id, true, endAt + 2), "updated");
    const stored = await pool.query<{ first_published_at: number }>(
      "SELECT first_published_at FROM research_runs WHERE id = $1",
      [run.id],
    );
    assert.equal(stored.rows[0].first_published_at, run.publishedAt);

    await research.ingest("still-running", delivery("unfinished-run", 16, startAt + 6), "start");
    await research.ingest("outside-week", delivery("end-boundary", 17, endAt), "start");
    assert.deepEqual(await readBetaReport(pool, week), {
      weekStarting: "2026-11-30",
      weekEndingExclusive: "2026-12-07",
      timezone: "UTC",
      choices: { total: 2, signedIn: 1, anonymous: 1 },
      authors: {
        started: 4,
        firstPublished: 1,
        startedAnotherTask: 1,
      },
    });
    const nextWeek = await readBetaReport(pool, parseBetaWeek("2026-12-07"));
    assert.deepEqual(nextWeek.choices, { total: 1, signedIn: 1, anonymous: 0 });
    assert.deepEqual(nextWeek.authors, {
      started: 1,
      firstPublished: 0,
      startedAnotherTask: 0,
    });
  },
);
