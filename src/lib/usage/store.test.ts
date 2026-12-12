import assert from "node:assert/strict";
import { isolatedDatabase } from "../db/testing.ts";
import { describe, it } from "node:test";
import { usageInputSchema } from "./schema.ts";
import { summarizeUsage, USAGE_WEEK_MS } from "./stats.ts";
import { createMemoryUsage, createPostgresUsage, type UsageRepo } from "./store.ts";
import type { UsageEvent } from "./types.ts";

function spend(harness: string, inputTokens: number, outputTokens = 0, at = 1_000): UsageEvent {
  return {
    at,
    harness,
    model: "grok-4",
    inputTokens,
    outputTokens,
  };
}

async function assertIsolation(repo: UsageRepo) {
  await repo.record("a", spend("codex", 100, 20, 2_000));
  await repo.record("b", spend("claude", 9_000, 99, 3_000));

  const a = await repo.list("a");
  const b = await repo.list("b");
  assert.equal(a.length, 1);
  assert.equal(b.length, 1);
  assert.equal(a[0]?.harness, "codex");
  assert.equal(b[0]?.harness, "claude");
  assert.equal(summarizeUsage(a).allTimeTokens, 120);
  assert.equal(summarizeUsage(b).allTimeTokens, 9_099);
  assert.equal(summarizeUsage(a).lastHarness, "codex");
  assert.equal(summarizeUsage(b).lastHarness, "claude");
  assert.deepEqual(await repo.summary("none"), summarizeUsage([]));
  await repo.record("a", spend("other", 32, 42, USAGE_WEEK_MS + 2_000));
  await repo.record("a", spend("future", 1, 8, USAGE_WEEK_MS + 3_000));
  for (const at of [100, 2_000, USAGE_WEEK_MS + 2_000, USAGE_WEEK_MS + 2_001]) {
    assert.deepEqual(await repo.summary("a", at), summarizeUsage(await repo.list("a"), at));
    assert.deepEqual(await repo.summary("b", at), summarizeUsage(b, at));
  }
}

describe("usage isolation", () => {
  it("memory: user A cannot see B's usage", async () => {
    await assertIsolation(createMemoryUsage());
  });

  it(
    "postgres: user A cannot see B's usage",
    { skip: !process.env.TEST_DATABASE_URL },
    async () => {
      const isolated = await isolatedDatabase();
      const db = isolated.pool;
      try {
        await assertIsolation(createPostgresUsage(db));
      } finally {
        await isolated.close();
      }
    },
  );
});

describe("usageInputSchema", () => {
  it("drops a client-sent user id", () => {
    const parsed = usageInputSchema.parse({
      userId: "attacker",
      harness: "codex",
      model: "grok-4",
      inputTokens: 1,
      outputTokens: 2,
    });
    assert.equal("userId" in parsed, false);
    assert.equal(parsed.harness, "codex");
  });
});
