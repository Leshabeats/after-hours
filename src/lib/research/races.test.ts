import assert from "node:assert/strict";
import { it } from "node:test";
import { migrate } from "../db/migrate.ts";
import { postgresTest } from "../db/testing.ts";
import { createPostgresJournal } from "../journal/store.ts";
import { interruptFromJournal } from "../journal/progress.ts";
import { createMemoryResearch, createPostgresResearch, type ResearchRepo } from "./store.ts";
import type { ResearchDelivery } from "./types.ts";

const user = "author";
const task: ResearchDelivery = {
  owner: "example",
  repo: "project",
  number: 21,
  missionId: "example/project#21",
  isPr: false,
  title: "A reproducible error on slow CI runners",
  threadId: "mcp_" + "a".repeat(48),
  status: "in_progress",
  turns: [],
  limit: null,
  at: 100,
};
const next = "mcp_" + "b".repeat(48);
const report = {
  schemaVersion: 1 as const,
  findings: "Reproduced",
  work: "Read the tests",
  evidence: ["test.ts"],
  unknowns: [],
  nextSteps: [],
  links: [],
};
async function checkOrdering(repo: ResearchRepo) {
  const start = await repo.ingest(user, task, "start");
  assert.ok(start.ok);
  const progress = await repo.ingest(user, {
    ...task,
    status: "waiting",
    at: 100,
    expectedRevision: 100,
  });
  assert.ok(progress.ok && progress.run.updatedAt > start.run.updatedAt);
  assert.deepEqual(
    await repo.ingest(user, { ...task, status: "failed", at: 102, expectedRevision: 100 }),
    { ok: false, error: "conflict" },
  );
  const submitted = await repo.ingest(user, { ...task, status: "completed", report, at: 110 });
  assert.ok(submitted.ok && !submitted.replay);
  // A closed-task lookup can return after completion. It may not create a run or bind the UUID.
  const closed = { ...task, joinOnly: true, threadId: next, requestStartedAt: 104, at: 113 };
  assert.deepEqual(await repo.ingest(user, closed, "start"), { ok: false, error: "conflict" });
  assert.equal(await repo.readRun(user, next, "start"), null);
  // A fresh UUID already in flight when publication won the race joins the first run.
  const late = await repo.ingest(
    user,
    { ...task, threadId: next, requestStartedAt: 104, at: 113 },
    "start",
  );
  assert.ok(late.ok && late.replay && late.run.id === submitted.run.id);
  const id = submitted.run.id;
  assert.equal(
    (await repo.missionBoard(task.owner, task.repo, task.number, null)).reports[0].revision,
    undefined,
  );
  const board = () => repo.missionBoard(task.owner, task.repo, task.number, user);
  const revision = (await board()).reports[0].revision!;
  assert.equal(revision, 110);
  assert.equal(await repo.setPublished(user, id, false, 115, revision), "updated");
  const hidden = (await board()).hidden[0].revision!;
  assert.equal(await repo.setPublished(user, id, true, 115, hidden), "updated");
  assert.equal(await repo.setPublished(user, id, false, 120, revision), "conflict");
  assert.equal((await board()).reports.length, 1);
  const deliberate = await repo.ingest(
    user,
    { ...task, threadId: "mcp_" + "c".repeat(48), requestStartedAt: 130, at: 135 },
    "start",
  );
  assert.ok(deliberate.ok && !deliberate.replay && deliberate.run.id !== id);
  assert.equal((await repo.readRun(user, next, "start"))?.id, id);
  assert.equal(await repo.readRun(user, next), null);
}
it("memory: status, delayed starts and stale publication controls respect revisions", () =>
  checkOrdering(createMemoryResearch()));
postgresTest("PostgreSQL: even same-millisecond writes reject obsolete versions", (db) =>
  checkOrdering(createPostgresResearch(db)),
);

postgresTest(
  "an interrupted run cannot update or publish, and a delayed event cannot restore a removed task",
  async (db) => {
    const repo = createPostgresResearch(db);
    const journal = createPostgresJournal(db);
    const saved = async () => (await journal.list(user))[0];
    await repo.ingest(user, task, "start");
    const entry = await saved();
    assert.ok(entry.canInterrupt);
    assert.equal(entry.title, task.title);
    assert.equal(entry.status, "shipping");
    assert.ok(!JSON.stringify(entry).includes(task.threadId));
    assert.equal(await interruptFromJournal(db, repo, "someone", entry.id, entry.revision!), false);
    await repo.ingest(user, { ...task, status: "waiting", at: 101 });
    assert.equal(await interruptFromJournal(db, repo, user, entry.id, entry.revision!), false);
    const waiting = await saved();
    assert.equal(waiting.researchStatus, "waiting");
    const attempts = await Promise.all(
      [1, 2].map(() => interruptFromJournal(db, repo, user, waiting.id, waiting.revision!)),
    );
    assert.equal(attempts.filter(Boolean).length, 1);
    const interrupted = await saved();
    assert.equal(interrupted.status, "taken");
    assert.equal(interrupted.researchStatus, "interrupted");
    assert.ok(!interrupted.canInterrupt);
    assert.equal((await repo.ingest(user, { ...task, at: Date.now() })).ok, false);
    const submit = { ...task, status: "completed" as const, report, at: Date.now() };
    assert.deepEqual(await repo.ingest(user, submit), { ok: false, error: "conflict" });
    assert.equal(
      (await repo.missionBoard(task.owner, task.repo, task.number, null)).reports.length,
      0,
    );
    const second = await repo.ingest(user, { ...task, threadId: next, at: Date.now() }, "start");
    assert.ok(second.ok && !second.replay);
    assert.equal((await saved()).researchStatus, "in_progress");
    assert.equal(await journal.drop(user, entry.id, interrupted.revision), null);
    assert.deepEqual(await journal.drop(user, entry.id, (await saved()).revision), []);
    assert.ok((await repo.ingest(user, { ...submit, threadId: next, at: Date.now() })).ok);
    assert.deepEqual(await journal.list(user), []);
  },
);

postgresTest(
  "a failed transcript sync rolls back its research and report in the same transaction",
  async (db) => {
    const repo = createPostgresResearch(db);
    await db.query(
      "ALTER TABLE journal ADD CONSTRAINT fail_progress_test CHECK (status <> 'shipped')",
    );
    const opened = await repo.ingest(user, task, "start");
    assert.ok(opened.ok);
    await assert.rejects(
      repo.ingest(user, { ...task, status: "completed", at: 110, report }),
      /fail_progress_test/,
    );
    assert.equal((await repo.readRun(user, task.threadId))?.status, "in_progress");
    assert.equal((await repo.authorBoard(user, null)).reports.length, 0);
    assert.equal(
      (await db.query("SELECT count(*) FROM research_runs WHERE report_json IS NOT NULL")).rows[0]
        .count,
      0,
    );
  },
);

postgresTest(
  "explicitly saving a removed task reattaches only the owner's currently running MCP research",
  async (db) => {
    const repo = createPostgresResearch(db);
    const journal = createPostgresJournal(db);
    await repo.ingest(user, task, "start");
    const [first] = await journal.list(user);
    assert.deepEqual(await journal.drop(user, first.id, first.revision), []);
    await repo.ingest(user, { ...task, status: "waiting", at: 105 });
    assert.deepEqual(await journal.list(user), []);
    const entry = { ...first, id: first.id.toUpperCase(), status: "taken" as const, takenAt: 110 };
    const [foreign] = await journal.take("different", entry);
    assert.equal(foreign.status, "taken");
    assert.equal(foreign.researchStatus, undefined);
    const [restored] = await journal.take(user, entry);
    assert.equal(restored.researchStatus, "waiting");
    assert.ok(restored.canInterrupt);
    assert.equal(restored.status, "shipping");
    assert.equal(await interruptFromJournal(db, repo, user, restored.id, restored.revision!), true);
    const [ended] = await journal.list(user);
    assert.deepEqual(await journal.drop(user, ended.id, ended.revision), []);
    const [again] = await journal.take(user, entry);
    assert.equal(again.researchStatus, undefined);
    assert.equal(again.status, "taken");
  },
);

postgresTest(
  "one-time device import reconnects only this user's active runs and preserves other device entries",
  async (db) => {
    const repo = createPostgresResearch(db);
    const journal = createPostgresJournal(db);
    await repo.ingest(user, task, "start");
    const [first] = await journal.list(user);
    assert.deepEqual(await journal.drop(user, first.id, first.revision), []);
    await repo.ingest(user, { ...task, status: "waiting", at: 105 });
    const other = { ...task, missionId: "example/project#22", number: 22, threadId: next };
    await repo.ingest("reader", other, "start");
    const entry = { ...first, id: first.id.toUpperCase(), status: "taken" as const, takenAt: 110 };
    const second = {
      ...entry,
      id: other.missionId,
      number: other.number,
      url: "https://github.com/example/project/issues/22",
      status: "shipped" as const,
      takenAt: 109,
    };
    const historical = {
      ...task,
      missionId: "example/project#23",
      number: 23,
      threadId: "mcp_" + "e".repeat(48),
    };
    await repo.ingest(user, historical, "start");
    await repo.ingest(user, { ...historical, status: "completed", report, at: 107 });
    const [completed] = await journal.list(user);
    await journal.drop(user, completed.id, completed.revision);
    const local = [entry, first, second, { ...completed, status: "taken" as const }];
    const results = await Promise.all([
      journal.importIfEmpty(user, local),
      journal.importIfEmpty(user, local),
    ]);
    assert.equal(results.filter((r) => r.imported).length, 1);
    assert.deepEqual(results[0].entries, results[1].entries);
    const rows = await journal.list(user);
    assert.equal(rows.length, 3);
    const restored = rows.find((r) => r.number === task.number)!;
    assert.equal(restored.researchStatus, "waiting");
    assert.equal(restored.status, "shipping");
    assert.ok(restored.canInterrupt);
    assert.notEqual(restored.revision, first.revision);
    for (const row of rows.filter((r) => r.number !== task.number)) {
      assert.equal(row.researchStatus, undefined);
      assert.equal(row.canInterrupt, undefined);
      assert.equal(row.status, row.number === other.number ? "shipped" : "taken");
    }
    assert.equal(await interruptFromJournal(db, repo, user, restored.id, restored.revision!), true);
    assert.equal((await repo.readRun(user, task.threadId))?.status, "interrupted");
    assert.equal((await repo.readRun("reader", other.threadId))?.status, "in_progress");
  },
);

postgresTest(
  "restoring a removed run is owner-only and cannot resurrect a completed or superseded run",
  async (db) => {
    const repo = createPostgresResearch(db);
    const journal = createPostgresJournal(db);
    const view = (id: string | null) => repo.missionBoard(task.owner, task.repo, task.number, id);
    await repo.ingest(user, task, "start");
    const [entry] = await journal.list(user);
    await journal.drop(user, entry.id, entry.revision);
    const own = await view(user);
    assert.equal(own.resumeAt, task.at);
    assert.ok(!JSON.stringify(own).includes(task.threadId));
    assert.equal((await view(null)).resumeAt, undefined);
    assert.equal((await view("reader")).resumeAt, undefined);
    assert.deepEqual(await journal.take("reader", entry, own.resumeAt), []);
    assert.deepEqual(await journal.take(user, entry, task.at + 1), []);
    const both = await Promise.all([0, 1].map(() => journal.take(user, entry, own.resumeAt)));
    assert.ok(both.every((rows) => rows.length === 1 && rows[0].canInterrupt));
    assert.equal(both[0][0].revision, both[1][0].revision);
    await journal.drop(user, entry.id, both[0][0].revision);
    await repo.ingest(user, { ...task, status: "completed", at: 105, report });
    assert.equal((await view(user)).resumeAt, undefined);
    assert.deepEqual(await journal.take(user, entry, own.resumeAt), []);
    await repo.ingest(user, { ...task, threadId: next, at: 110 }, "start");
    const [other] = await journal.list(user);
    await journal.drop(user, entry.id, other.revision);
    assert.deepEqual(await journal.take(user, entry, own.resumeAt), []);
    assert.equal((await view(user)).resumeAt, 110);
  },
);

postgresTest(
  "007 duplicate active runs retain their history but cannot block, supersede or publish over the newest one",
  async (db) => {
    for (const [id, thread] of [
      ["prior-a", task.threadId],
      ["prior-b", next],
    ]) {
      await db.query(
        `INSERT INTO research_runs
      (id,user_id,mission_id,owner,repo,number,is_pr,thread_id,status,delivery_hash,created_at,updated_at)
      VALUES ($1,$2,$3,'example','project',21,false,$4,'waiting','legacy',100,100)`,
        [id, user, task.missionId, thread],
      );
    }
    await db.query(
      `INSERT INTO journal (user_id,mission_id,owner,repo,number,title,kind,url,is_pr,status,taken_at)
    VALUES ($1,upper($2),'example','project',21,'Existing','blinding','https://github.com/example/project/issues/21',false,'taken',100)`,
      [user, task.missionId],
    );
    await migrate(db);
    const journal = createPostgresJournal(db);
    const repo = createPostgresResearch(db);
    const [saved] = await journal.list(user);
    assert.equal(saved.status, "taken");
    assert.equal(saved.researchStatus, "waiting");
    assert.ok(saved.canInterrupt);
    const join = await repo.ingest(user, { ...task, threadId: "mcp_" + "d".repeat(48) }, "start");
    assert.ok(join.ok && join.replay && join.run.threadId === next);
    assert.equal(await interruptFromJournal(db, repo, user, saved.id, saved.revision!), true);
    assert.equal((await repo.readRun(user, next))?.status, "interrupted");
    assert.equal((await repo.readRun(user, task.threadId))?.status, "waiting");
    assert.equal(
      (await repo.missionBoard(task.owner, task.repo, task.number, user)).resumeAt,
      undefined,
    );
    const restart = await repo.ingest(
      user,
      { ...task, threadId: "mcp_" + "e".repeat(48) },
      "start",
    );
    assert.ok(restart.ok && !restart.replay && restart.run.createdAt > 100);
    assert.deepEqual(await repo.ingest(user, { ...task, status: "completed", report, at: 110 }), {
      ok: false,
      error: "conflict",
    });
    assert.equal((await journal.list(user))[0].researchStatus, "in_progress");
  },
  "007_beta_report.sql",
);
