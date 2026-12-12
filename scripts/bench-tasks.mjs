// Offline benchmark. Latency is synthetic. Stable budgets below count requests and transfer bytes.
import assert from "node:assert/strict";
import { setTimeout as delay } from "node:timers/promises";
import { loadMission, loadRepoMissions, loadProjects } from "../src/lib/github-live.ts";
const original = globalThis.fetch;
const savedToken = process.env.GITHUB_TOKEN;
delete process.env.GITHUB_TOKEN;
const calls = [];
const latency = 20;
const owner = "fixture",
  repo = "project";
const issue = (number, pr = false) => ({
  title: "Investigate parsing of paths in src/paths.ts " + number,
  number,
  body: "Steps to reproduce the path failure.\n" + "fixture ".repeat(950),
  user: { login: "someone" },
  state: "open",
  labels: [],
  comments: 0,
  repository_url: "https://api.github.com/repos/fixture/project",
  html_url: "https://github.com/fixture/project/" + (pr ? "pull" : "issues") + "/" + number,
  ...(pr ? { pull_request: {} } : {}),
});
globalThis.fetch = async (input, init) => {
  const url = new URL(input instanceof Request ? input.url : input);
  assert.equal(url.origin, "https://api.github.com");
  calls.push(url.href);
  await delay(latency, undefined, { signal: init?.signal });
  let data;
  if (url.pathname === "/search/issues") {
    const pr = url.searchParams.get("q")?.includes("is:pr");
    data = {
      items: Array.from({ length: 40 }, (_, i) => issue(i + 1 + (pr ? 100 : 0), pr)),
      total_count: 40,
    };
  } else if (url.pathname.endsWith("/timeline")) data = [];
  else if (url.pathname.endsWith("/issues/500")) data = issue(500);
  else if (url.pathname === "/search/repositories") data = { items: [] };
  else
    data = {
      private: false,
      visibility: "public",
      language: "TypeScript",
      stargazers_count: 12,
      description: "Public fixture for release benchmark.",
    };
  return Response.json(data);
};
const results = [];
async function measure(name, task, check, windows = 6) {
  calls.length = 0;
  const start = performance.now();
  const found = await Promise.all(Array.from({ length: windows }, (_, i) => task(i)));
  const time = Math.round(performance.now() - start);
  for (const value of found) check(value);
  const result = {
    name,
    windows,
    ms: time,
    requests: calls.length,
    unique: new Set(calls).size,
    bytes: Buffer.byteLength(JSON.stringify(found[0])),
  };
  results.push(result);
}
try {
  await measure(
    "project",
    () => loadRepoMissions(owner, repo),
    (value) => {
      assert.equal(value.issues.length, 40);
      assert.equal(value.pullRequests.length, 40);
    },
  );
  await measure(
    "project-warm",
    () => loadRepoMissions(owner, repo),
    (v) => assert.equal(v.live, true),
  );
  await measure(
    "issue",
    () => loadMission(owner, repo, 500),
    (v) => assert.equal(v.number, 500),
  );
  await measure(
    "catalog",
    () => loadProjects({ category: "web", language: "TypeScript" }),
    (v) => assert.ok(v.direction.length),
  );
  console.log(JSON.stringify({ latency, results }, null, 2));
  if (process.argv.includes("--check")) {
    for (const row of results)
      assert.equal(row.requests, row.unique, row.name + " duplicated concurrent calls");
    const budgets = { project: 43, "project-warm": 0, issue: 1, catalog: 11 };
    for (const row of results)
      assert.ok(row.requests <= budgets[row.name], row.name + " exceeded the request budget");
    assert.equal(results[2].requests, 1);
    assert.ok(results[0].bytes < 100000);
  }
} finally {
  globalThis.fetch = original;
  if (savedToken !== undefined) process.env.GITHUB_TOKEN = savedToken;
}
