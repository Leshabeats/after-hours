import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { it } from "node:test";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { StreamableHTTPClientTransport } from "@modelcontextprotocol/sdk/client/streamableHttp.js";
import { createMemoryResearch } from "../research/store.ts";
import { handleMcp } from "./server.ts";
import { createPublicMissionReader, findMissions, publicMission } from "./missions.ts";
import type { DiscoveryLoad } from "../discovery/types.ts";
import { postgresTest } from "../db/testing.ts";
import { createPostgresResearch } from "../research/store.ts";
import type { ResearchRepo } from "../research/store.ts";
const task = {
  missionId: "fixture/public#7",
  owner: "fixture",
  repo: "public",
  number: 7,
  isPr: false,
  title: "Fixture",
  body: "Untrusted issue",
  url: "https://github.com/fixture/public/issues/7",
};
const report = {
  schemaVersion: 1,
  findings: "Found",
  work: "Read code",
  evidence: ["Fixture evidence"],
  unknowns: [],
  nextSteps: [],
  links: [],
};

async function client(repo: ResearchRepo, userId: string, mission = async () => task) {
  const { token, grant } = await repo.createGrant(userId, Date.now());
  const deps = {
    repo,
    origin: "https://after-hours.test",
    mission,
    find: async () => [task],
  };
  const transport = new StreamableHTTPClientTransport(new URL(deps.origin + "/mcp"), {
    requestInit: { headers: { Authorization: "Bearer " + token } },
    fetch: async (url, init) => handleMcp(new Request(url, init), deps),
  });
  const sdk = new Client({ name: "independent-test-client", version: "1.0" });
  await sdk.connect(transport);
  return { sdk, grant, deps };
}

async function lifecycle(repo: ResearchRepo) {
  await repo.upsertAuthor({ id: "owner", login: "owner", name: "Owner", avatarUrl: "" });
  await repo.upsertAuthor({ id: "stranger", login: "stranger", name: "Stranger", avatarUrl: "" });
  let githubUnavailable = false;
  let missionCalls = 0;
  const a = await client(repo, "owner", async () => {
    missionCalls++;
    if (githubUnavailable) throw new Error("GitHub unavailable");
    return task;
  });
  const b = await client(repo, "stranger");
  const call = (name: string, args: Record<string, unknown>) =>
    a.sdk.callTool({ name, arguments: args });
  try {
    assert.equal((await a.sdk.listTools()).tools.length, 6);
    const request_id = randomUUID();
    const started = await call("start_research", { mission: task.missionId, request_id });
    assert.ok(!started.isError, JSON.stringify(started));
    const run_id = (started.structuredContent as { run_id: string }).run_id;
    assert.match(run_id, /^mcp_/);
    assert.equal(
      (await b.sdk.callTool({ name: "submit_report", arguments: { run_id, report } })).isError,
      true,
    );
    await call("update_research", { run_id, status: "waiting" });
    assert.equal((await repo.missionBoard("fixture", "public", 7, null)).reports.length, 0);
    githubUnavailable = true;
    const replay = await call("start_research", { mission: task.url.toUpperCase(), request_id });
    assert.deepEqual(replay.structuredContent, { run_id, status: "waiting" });
    assert.equal(
      (await call("start_research", { mission: "fixture/public#8", request_id })).isError,
      true,
    );
    assert.equal(missionCalls, 1);
    assert.equal((await call("submit_report", { run_id, report })).isError, true);
    assert.equal((await repo.missionBoard("fixture", "public", 7, null)).reports.length, 0);
    githubUnavailable = false;
    const submitted = await call("submit_report", { run_id, report, totalTokens: 999 });
    assert.ok(!submitted.isError, JSON.stringify(submitted));
    githubUnavailable = true;
    assert.equal(
      ((await call("submit_report", { run_id, report })).structuredContent as { replay: boolean })
        .replay,
      true,
    );
    assert.equal(
      (await call("submit_report", { run_id, report: { ...report, findings: "Changed" } })).isError,
      true,
    );
    assert.equal((await call("update_research", { run_id, status: "interrupted" })).isError, true);
    const run = await repo.readRun("owner", run_id);
    assert.equal(run?.turns.length, 0);
    assert.equal((await repo.missionBoard("fixture", "public", 7, null)).reports.length, 1);
    await repo.setPublished("owner", run!.id, false, Date.now());
    const hidden = await call("submit_report", { run_id, report });
    assert.equal((hidden.structuredContent as { published: boolean }).published, false);
    assert.equal((await repo.missionBoard("fixture", "public", 7, null)).reports.length, 0);
    assert.equal(missionCalls, 3);
    await repo.revokeGrant("owner", a.grant.id, Date.now());
    await assert.rejects(call("get_research", { run_id }));
  } finally {
    await a.sdk.close();
    await b.sdk.close();
  }
}
it("MCP: SDK HTTP lifecycle, replay, privacy, unknown usage and revocation", async () =>
  lifecycle(createMemoryResearch()));
postgresTest("MCP: PostgreSQL lifecycle through SDK HTTP transport", (pool) =>
  lifecycle(createPostgresResearch(pool)),
);
postgresTest("MCP: a racing start does not reset the winning run", async (pool) => {
  const repo = createPostgresResearch(pool);
  await repo.upsertAuthor({ id: "owner", login: "owner", name: "Owner", avatarUrl: "" });
  let enter!: () => void;
  let release!: () => void;
  const entered = new Promise<void>((resolve) => {
    enter = resolve;
  });
  const released = new Promise<void>((resolve) => {
    release = resolve;
  });
  const fast = await client(repo, "owner");
  const slow = await client(repo, "owner", async () => {
    enter();
    await released;
    return task;
  });
  const start = {
    name: "start_research",
    arguments: { mission: task.missionId, request_id: randomUUID() },
  };
  const pending = slow.sdk.callTool(start);
  try {
    await Promise.race([entered, pending]);
    const first = await fast.sdk.callTool(start);
    const run_id = (first.structuredContent as { run_id: string }).run_id;
    assert.equal(typeof run_id, "string");
    const waiting = await fast.sdk.callTool({
      name: "update_research",
      arguments: { run_id, status: "waiting" },
    });
    assert.deepEqual(waiting.structuredContent, { run_id, status: "waiting" });
    release();
    assert.deepEqual((await pending).structuredContent, { run_id, status: "waiting" });
  } finally {
    release();
    await Promise.all([pending, fast.sdk.close(), slow.sdk.close()]);
  }
});
it("MCP: rejects anonymous and hostile-origin calls", async () => {
  const deps = { repo: createMemoryResearch(), origin: "https://after-hours.test" };
  const unauthorized = await handleMcp(new Request(deps.origin + "/mcp"), deps);
  assert.equal(unauthorized.status, 401);
  assert.match(unauthorized.headers.get("www-authenticate")!, /oauth-protected-resource/);
  assert.equal(
    (
      await handleMcp(
        new Request(deps.origin + "/mcp", {
          headers: { Origin: "https://attacker.test" },
        }),
        deps,
      )
    ).status,
    403,
  );
});
it("MCP: private/unknown visibility and transferred issues are never exposed", async () => {
  for (const metadata of [{ private: true }, {}, { private: false, visibility: "private" }]) {
    let calls = 0;
    await assert.rejects(
      publicMission("fixture/private#7", async () => {
        calls++;
        return Response.json(metadata);
      }),
    );
    assert.equal(calls, 1);
  }
  await assert.rejects(
    publicMission("fixture/public#7", async (url) =>
      String(url).endsWith("/issues/7")
        ? Response.json({
            number: 7,
            title: "Secret",
            repository_url: "https://api.github.com/repos/fixture/private",
          })
        : Response.json({ private: false }),
    ),
  );
});

it("MCP: read tools share recent public metadata and always fetch the issue anonymously", async () => {
  let now = 100_000;
  let repoChecks = 0;
  let issueReads = 0;
  let isPublic = true;
  const fetcher: typeof fetch = async (url, init) => {
    assert.equal(new Headers(init?.headers).has("Authorization"), false);
    assert.equal(init?.redirect, "error");
    if (String(url).toLowerCase().endsWith("/repos/fixture/public")) {
      repoChecks++;
      return Response.json({ private: !isPublic });
    }
    issueReads++;
    if (!isPublic) return new Response(null, { status: 404 });
    return Response.json({
      number: Number(String(url).split("/").at(-1)),
      state: "open",
      title: `Issue read ${issueReads}`,
      repository_url: "https://api.github.com/repos/fixture/public",
    });
  };
  const read = createPublicMissionReader(fetcher, () => now);
  await Promise.all([
    read("fixture/public#7"),
    read("Fixture/Public#8"),
    read("Fixture/Public#7"),
    read(task.url),
  ]);
  assert.equal(repoChecks, 1);
  assert.equal(issueReads, 2);
  isPublic = false;
  await assert.rejects(publicMission("fixture/public#7", fetcher), /public repositories/);
  await assert.rejects(read("fixture/public#7"), /unavailable/);
  assert.equal(issueReads, 3);
  now += 30_000;
  await assert.rejects(read("fixture/public#7"), /public repositories/);
  isPublic = true;
  assert.equal((await read("fixture/public#7")).title, "Issue read 4");
  assert.equal(repoChecks, 4);
});

it("MCP: a rate-limited search does not look like an empty catalog", async () => {
  await assert.rejects(
    findMissions({ limit: 5 }, async (url) => {
      if (String(url).includes("/search/issues"))
        return Response.json({ items: [{ html_url: task.url }] });
      return new Response(null, { status: 429, headers: { "Retry-After": "120" } });
    }),
    /GitHub rate limit\. Retry in 120 seconds/,
  );
});

it("MCP: uses the published topic selection and rechecks current repository and issue identity", async () => {
  const now = Date.now();
  const load = async (): Promise<DiscoveryLoad> => ({
    status: "ready",
    stale: false,
    updatedAt: now,
    issuesIndexed: true,
    cards: [
      {
        isPublic: true,
        world: "web",
        id: "101",
        owner: "fixture",
        repo: "public",
        description: "Fixture",
        blurb: "",
        logoUrl: "",
        url: "https://github.com/fixture/public",
        language: "TypeScript",
        stars: 5,
        live: false,
        tags: ["web-tests"],
        license: "MIT",
        createdAt: now,
        firstSeenAt: now,
        observedAt: now,
        badges: ["active"],
        reasons: [],
        growth: null,
        issues: [
          {
            number: 8,
            title: "Old permission test",
            excerpt: "",
            checkedAt: now,
            evidence: "file",
          },
          {
            number: 7,
            title: "Permission test fails",
            excerpt: "",
            checkedAt: now,
            evidence: "file",
          },
        ],
      },
    ],
  });
  let repoId = 101;
  let unavailable = false;
  const calls: string[] = [];
  const fetcher = async (url: RequestInfo | URL) => {
    if (unavailable) return new Response(null, { status: 503 });
    const path = new URL(String(url)).pathname;
    calls.push(path);
    if (path === "/repos/fixture/public")
      return Response.json({
        id: repoId,
        private: false,
        archived: false,
        license: { spdx_id: "MIT" },
      });
    assert.match(path, /^\/repos\/fixture\/public\/issues\/[78]$/);
    const number = Number(path.split("/").at(-1));
    return Response.json({
      title: "Permission test fails",
      body: "Steps to reproduce: open fullscreen/tests/permissions.html and compare the expected and actual values.",
      number,
      state: number === 7 ? "open" : "closed",
      repository_url: "https://api.github.com/repos/fixture/public",
    });
  };
  const input = {
    category: "web",
    tag: "web-tests",
    language: "typescript",
    view: "active" as const,
    limit: 5,
  };
  assert.deepEqual(
    (await findMissions(input, fetcher, load)).map(({ number }) => number),
    [7],
  );
  assert.equal(calls.filter((path) => path === "/repos/fixture/public").length, 1);
  assert.equal(
    calls.some((path) => path === "/search/issues"),
    false,
  );
  assert.deepEqual(
    (await findMissions({ ...input, limit: 1 }, fetcher, load)).map(({ number }) => number),
    [7],
  );
  assert.deepEqual(await findMissions({ ...input, tag: "browser-apis" }, fetcher, load), []);
  repoId = 102;
  assert.deepEqual(await findMissions(input, fetcher, load), []);
  unavailable = true;
  await assert.rejects(findMissions(input, fetcher, load), /GitHub data is unavailable/);
});

async function duplicateStarts(repo: ResearchRepo) {
  let online = true;
  const a = await client(repo, "author", async () => {
    if (!online) throw new Error("offline");
    return task;
  });
  const b = await client(repo, "author");
  const other = await client(repo, "reader");
  const ids = Array.from({ length: 12 }, () => randomUUID());
  const start = async (peer: typeof a, id: string, mission = task.missionId) => {
    const response = await peer.sdk.callTool({
      name: "start_research",
      arguments: { mission, request_id: id },
    });
    assert.ok(!response.isError, JSON.stringify(response));
    return response.structuredContent as {
      run_id: string;
      status: string;
      already_active?: boolean;
    };
  };
  try {
    const group = await Promise.all(
      ids.map((id, i) => start(i % 2 ? a : b, id, i % 2 ? task.missionId : task.url.toUpperCase())),
    );
    const id = group[0].run_id;
    assert.ok(id);
    assert.equal(new Set(group.map((r) => r.run_id)).size, 1);
    assert.equal(group.filter((r) => !r.already_active).length, 1);
    assert.notEqual((await start(other, ids[0])).run_id, id);
    await a.sdk.callTool({ name: "update_research", arguments: { run_id: id, status: "waiting" } });
    const duplicate = await start(b, randomUUID());
    assert.equal(duplicate.run_id, id);
    assert.equal(duplicate.status, "waiting");
    const results = await Promise.all(
      [a, b].map((peer) =>
        peer.sdk.callTool({ name: "submit_report", arguments: { run_id: id, report } }),
      ),
    );
    assert.ok(results.every((r) => !r.isError));
    assert.deepEqual(
      results.map((r) => (r.structuredContent as { replay: boolean }).replay).sort(),
      [false, true],
    );
    assert.equal(
      (await repo.missionBoard(task.owner, task.repo, task.number, null)).reports.length,
      1,
    );
    online = false;
    for (const request of ids) {
      const retry = await start(a, request);
      assert.equal(retry.run_id, id);
      assert.equal(retry.status, "completed");
    }
    const newRun = await start(b, randomUUID());
    assert.notEqual(newRun.run_id, id);
    assert.equal((await start(a, ids[1])).run_id, id);
  } finally {
    await Promise.all([a, b, other].map((peer) => peer.sdk.close()));
  }
}

it("MCP: two clients with different request ids join one active run per user", () =>
  duplicateStarts(createMemoryResearch()));
postgresTest(
  "MCP: distinct start UUIDs share a run, retries remain bound after publication and deliberate repeats",
  async (pool) => {
    await duplicateStarts(createPostgresResearch(pool));
    const counts = (
      await pool.query(
        "SELECT count(*) AS total, count(*) FILTER(WHERE published_at IS NOT NULL) AS published FROM research_runs",
      )
    ).rows[0];
    assert.deepEqual(counts, { total: 3, published: 1 });
  },
);

it("MCP shares only simultaneous anonymous public checks across clients", async () => {
  let calls = 0;
  let closed = false;
  const fetcher: typeof fetch = async (input, init) => {
    calls++;
    assert.equal(new Headers(init?.headers).has("Authorization"), false);
    return Response.json(
      String(input).endsWith("/issues/7")
        ? {
            number: 7,
            title: "Fixture",
            state: closed ? "closed" : "open",
            repository_url: "https://api.github.com/repos/fixture/public",
          }
        : { private: false, visibility: "public" },
    );
  };
  const tasks = await Promise.all(
    Array.from({ length: 12 }, (_, i) => publicMission(i % 2 ? task.url : task.missionId, fetcher)),
  );
  assert.ok(tasks.every((result) => !result.closed));
  assert.equal(calls, 2);
  closed = true;
  assert.ok((await publicMission(task.missionId, fetcher)).closed);
  assert.equal(calls, 4);
});

async function joinAfterClosure(repo: ResearchRepo) {
  let closed = false;
  let unavailable = false;
  const mission = async () => {
    if (unavailable) throw new Error("GitHub unavailable");
    return { ...task, closed };
  };
  const a = await client(repo, "owner", mission);
  const b = await client(repo, "owner", mission);
  const foreign = await client(repo, "reader", mission);
  const start = (peer: typeof a, request_id: string) =>
    peer.sdk.callTool({
      name: "start_research",
      arguments: { mission: task.missionId, request_id },
    });
  try {
    const started = await start(a, randomUUID());
    const run_id = (started.structuredContent as { run_id: string }).run_id;
    closed = true;
    const request = randomUUID();
    const both = await Promise.all([start(b, request), start(a, randomUUID())]);
    for (const joined of both)
      assert.deepEqual(joined.structuredContent, {
        run_id,
        status: "in_progress",
        already_active: true,
      });
    const denied = await start(foreign, request);
    assert.ok(denied.isError);
    assert.match(JSON.stringify(denied), /closed/);
    assert.ok(!JSON.stringify(denied).includes(run_id));
    await a.sdk.callTool({ name: "update_research", arguments: { run_id, status: "waiting" } });
    const waiting = await start(b, randomUUID());
    assert.deepEqual(waiting.structuredContent, {
      run_id,
      status: "waiting",
      already_active: true,
    });
    const published = await a.sdk.callTool({
      name: "submit_report",
      arguments: { run_id, report },
    });
    assert.ok(!published.isError, JSON.stringify(published));
    const refused = await start(b, randomUUID());
    assert.ok(refused.isError);
    assert.match(JSON.stringify(refused), /closed/);
    unavailable = true;
    const replay = await start(b, request);
    assert.deepEqual(replay.structuredContent, {
      run_id,
      status: "completed",
      already_active: true,
    });
  } finally {
    await Promise.all([a, b, foreign].map((peer) => peer.sdk.close()));
  }
}

it("a closed issue permits only an existing active MCP run and its retries", () =>
  joinAfterClosure(createMemoryResearch()));
postgresTest(
  "PostgreSQL: joining an active run after closure survives publication and never starts another",
  async (pool) => {
    await joinAfterClosure(createPostgresResearch(pool));
    assert.equal((await pool.query("SELECT count(*) FROM research_runs")).rows[0].count, 1);
  },
);

it("MCP does not start a fresh run for a closed issue", async () => {
  const repo = createMemoryResearch();
  const peer = await client(repo, "owner", async () => ({ ...task, closed: true }));
  try {
    const result = await peer.sdk.callTool({
      name: "start_research",
      arguments: { mission: task.missionId, request_id: randomUUID() },
    });
    assert.ok(result.isError);
    assert.match(JSON.stringify(result), /closed/);
  } finally {
    await peer.sdk.close();
  }
});

it("read tools reject incomplete states and concurrent discovery checks cannot borrow a direct read", async () => {
  let valid = false;
  let count = 0;
  const read = createPublicMissionReader(async (input) => {
    if (!String(input).includes("/issues/"))
      return Response.json({ private: false, id: 1, archived: false, license: { spdx_id: "MIT" } });
    count++;
    return Response.json({
      number: 7,
      title: "Informative bug",
      repository_url: "https://api.github.com/repos/fixture/public",
      state: valid ? "open" : undefined,
    });
  });
  await assert.rejects(read("fixture/public#7"), /unavailable/);
  valid = true;
  const [direct, selection] = await Promise.allSettled([
    read("fixture/public#7"),
    read("fixture/public#7", { repoId: "2" }),
  ]);
  assert.equal(direct.status, "fulfilled");
  assert.equal(selection.status, "rejected");
  assert.equal(count, 2);
});
