import assert from "node:assert/strict";
import { it } from "node:test";
import { postgresTest } from "../db/testing.ts";
import { readTaskFeed, rankTasks, type FeedRow } from "./evening.ts";
import { ISSUE_MAX_AGE_MS, type DiscoveryCard } from "./types.ts";
import { createPostgresDiscovery } from "./store.ts";
import { filterTasks, taskId } from "../starting-tasks.ts";
import { mcpResearchPrompt } from "../agent-prompt.ts";

const now = Date.UTC(2026, 11, 12, 18);
const sample: FeedRow = {
  owner: "fixture",
  repo: "docs",
  repoId: "102",
  language: "Rust",
  world: "web",
  generatedAt: now,
  issue: {
    number: 1,
    title: "Wrong link in docs/usage.md",
    excerpt: "Issue text is not prompt content",
    checkedAt: now - 50,
    evidence: "file",
  },
  published: false,
};
it("orders actionable work across directions, favors new coverage, and deduplicates slugs and identities", () => {
  const rows = [
    sample,
    { ...sample, owner: "FIXTURE", repo: "Docs", repoId: "103" },
    { ...sample, repo: "alias", world: "linux" as const },
    { ...sample, issue: { ...sample.issue, number: 2 } },
    { ...sample, repo: "published", repoId: "111", published: true },
    { ...sample, repo: "other", repoId: "112", world: "games" as const },
    {
      ...sample,
      repo: "repro",
      repoId: "110",
      issue: { ...sample.issue, evidence: "reproduction" as const },
    },
  ];
  const tasks = rankTasks(rows, now);
  assert.deepEqual(tasks.map(taskId), [
    "fixture/repro#1",
    "fixture/other#1",
    "fixture/docs#1",
    "fixture/published#1",
    "fixture/docs#2",
  ]);
  assert.equal(filterTasks("GameDev", "rust #1", tasks).length, 1);
  const text = mcpResearchPrompt(taskId(tasks[0]), tasks[0].reason);
  assert.match(text, /шаги из issue/);
  assert.ok(!text.includes(sample.issue.excerpt));
});
it("rejects future or expired checks, invalid slugs and noise even when a snapshot includes them", () => {
  for (const patch of [
    { generatedAt: now + 10 },
    { generatedAt: now - ISSUE_MAX_AGE_MS },
    { owner: ".." },
    { repoId: "oops" },
    ...[
      { checkedAt: now + 1 },
      { checkedAt: now - ISSUE_MAX_AGE_MS },
      { number: 0 },
      { title: "[tracking] umbrella plan" },
      { title: "Bump library from 2 to 3" },
    ].map((extra) => ({ issue: { ...sample.issue, ...extra } })),
  ])
    assert.equal(rankTasks([{ ...sample, ...patch }], now).length, 0, JSON.stringify(patch));
});
postgresTest(
  "home feed reads only committed public indexes, honors cross-world revocation, never resurrects expired results",
  async (db) => {
    const store = createPostgresDiscovery(db, "web");
    const card: DiscoveryCard = {
      id: "102",
      owner: "fixture",
      repo: "docs",
      world: "web",
      description: "",
      blurb: "",
      logoUrl: "",
      url: "",
      language: "Rust",
      stars: 25,
      live: false,
      isPublic: true,
      license: "MIT",
      issues: [sample.issue],
      badges: [],
      tags: [],
      reasons: [],
      createdAt: 1,
      observedAt: now,
      firstSeenAt: now,
      growth: null,
    };
    const lease = await store.acquire(now, 60000);
    assert.ok(lease);
    assert.equal((await readTaskFeed(db, now)).source, "selection");
    await store.publish(lease, now, {
      version: 1,
      issuesIndexed: true,
      generatedAt: now,
      cards: [card, { ...card, id: "108", isPublic: undefined, repo: "legacy" }],
    });
    const start = await readTaskFeed(db, now);
    assert.deepEqual(start.tasks.map(taskId), ["fixture/docs#1"]);
    assert.equal(start.source, "daily");
    const next = await store.acquire(now + 10, 60000);
    assert.ok(next);
    assert.deepEqual(await readTaskFeed(db, now + 20), start);
    assert.equal((await readTaskFeed(db, now + ISSUE_MAX_AGE_MS)).source, "empty");
    await db.query(
      "INSERT INTO discovery_repositories (id,world_id,first_seen_at,observed_at,observation) VALUES ('102',1,1,2,$1)",
      [{ isPublic: false }],
    );
    assert.deepEqual((await readTaskFeed(db, now + 30)).tasks, []);
    await store.publish(next, now + 40, {
      version: 1,
      issuesIndexed: true,
      generatedAt: now + 40,
      cards: [],
    });
    assert.deepEqual((await readTaskFeed(db, now + 45)).tasks, []);
  },
);

postgresTest(
  "task checks suppress only the published issue and cannot overwrite a newer observation or a new snapshot",
  async (db) => {
    const { recordTaskCheck } = await import("./task-check.ts");
    const store = createPostgresDiscovery(db, "web");
    const card: DiscoveryCard = {
      id: "102",
      owner: "fixture",
      repo: "docs",
      world: "web",
      description: "",
      blurb: "",
      logoUrl: "",
      url: "",
      language: "Rust",
      stars: 25,
      live: false,
      isPublic: true,
      license: "MIT",
      issues: [sample.issue, { ...sample.issue, number: 2 }],
      badges: [],
      tags: [],
      reasons: [],
      createdAt: 1,
      observedAt: now,
      firstSeenAt: now,
      growth: null,
    };
    async function publish(at: number) {
      const lease = await store.acquire(at, 60000);
      assert.ok(lease);
      await store.publish(lease, at, {
        version: 1,
        generatedAt: at,
        issuesIndexed: true,
        cards: [{ ...card, issues: card.issues!.map((i) => ({ ...i, checkedAt: at })) }],
      });
    }
    await publish(now);
    const observe = (available: boolean, ms: number, number = 1) =>
      recordTaskCheck(db, {
        owner: "FIXTURE",
        repo: "docs",
        number,
        available,
        checkedAt: now + ms,
      });
    const visible = async () => (await readTaskFeed(db, now + 100)).tasks.map((t) => t.number);
    await observe(false, 5, 700);
    assert.equal((await db.query("select count(*) from task_availability")).rows[0].count, 0);
    await observe(false, 15);
    await observe(true, 4);
    assert.deepEqual(await visible(), [2]);
    assert.deepEqual(
      (await store.snapshot())?.cards[0].issues?.map((i) => i.number),
      [2],
    );
    await Promise.all([observe(false, 19), observe(true, 20)]);
    assert.deepEqual(await visible(), [1, 2]);
    await observe(false, 30);
    await publish(now + 50);
    await observe(false, 45);
    assert.deepEqual(await visible(), [1, 2]);
  },
);
