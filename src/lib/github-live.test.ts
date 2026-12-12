import assert from "node:assert/strict";
import { afterEach, beforeEach, describe, it } from "node:test";
import { freshSliceCaption } from "./issue-slice.ts";
import { loadMission, loadProjects, loadRepoMissions } from "./github-live.ts";

const realFetch = globalThis.fetch;
const savedToken = process.env.GITHUB_TOKEN;
beforeEach(() => {
  delete process.env.GITHUB_TOKEN;
});

afterEach(() => {
  globalThis.fetch = realFetch;
  if (savedToken === undefined) delete process.env.GITHUB_TOKEN;
  else process.env.GITHUB_TOKEN = savedToken;
});

function json(body: unknown, status = 200) {
  return new Response(JSON.stringify(body), {
    status,
    headers: { "Content-Type": "application/json" },
  });
}

function issueItem(owner: string, repo: string, number: number, title: string) {
  return {
    title,
    state: "open",
    number,
    html_url: `https://github.com/${owner}/${repo}/issues/${number}`,
    body: `body ${number}`,
    comments: 1,
    created_at: "2024-01-02T00:00:00Z",
    updated_at: "2024-06-02T00:00:00Z",
    labels: ["bug"],
    user: { login: "someone" },
    repository_url: `https://api.github.com/repos/${owner}/${repo}`,
  };
}

function prItem(owner: string, repo: string, number: number) {
  return {
    ...issueItem(owner, repo, number, `pr ${number}`),
    html_url: `https://github.com/${owner}/${repo}/pull/${number}`,
    pull_request: {},
  };
}

function stubGithub(owner: string, repo: string) {
  const calls: string[] = [];
  globalThis.fetch = async (input) => {
    const url = typeof input === "string" ? input : input instanceof URL ? input.href : input.url;
    calls.push(url);
    if (url.includes("/search/issues")) {
      const query = new URL(url).searchParams.get("q") ?? "";
      if (query.includes("is:pr")) {
        return json({
          items: [prItem(owner, repo, 8)],
          total_count: 12,
        });
      }
      return json({
        items: [
          issueItem(owner, repo, 43911, "opened first"),
          issueItem(owner, repo, 100, "another open issue"),
        ],
        total_count: 90,
      });
    }
    if (url.includes(`/issues/43911`)) {
      return json(issueItem(owner, repo, 43911, "opened first"));
    }
    if (url.includes("/issues/100")) {
      return json(issueItem(owner, repo, 100, "another open issue"));
    }
    if (url.includes("/issues/777")) {
      return json(issueItem(owner, repo, 777, "opened after the slice"));
    }
    if (url.includes("api.github.com/graphql")) {
      return json({ message: "rate limit" }, 403);
    }
    if (url.includes(`/repos/${owner}/${repo}`)) {
      return json({
        description: "A live description that is not the shelf line",
        stargazers_count: 20,
        language: "C",
        owner: { avatar_url: "https://example.com/logo.png" },
        html_url: `https://github.com/${owner}/${repo}`,
      });
    }
    return json({ message: "unexpected" }, 404);
  };
  return calls;
}

describe("loadRepoMissions after loadMission", () => {
  it("does not treat one opened issue as the repository slice", async () => {
    const owner = "cache-order";
    const repo = "probe";
    const calls = stubGithub(owner, repo);

    const opened = await loadMission(owner, repo, 43911);
    assert.equal(opened.number, 43911);
    assert.equal(opened.title, "opened first");
    assert.equal(
      calls.some((url) => url.includes("/search/issues")),
      false,
    );

    const page = await loadRepoMissions(owner, repo);
    assert.equal(page.issueTotal, 90);
    assert.equal(page.prTotal, 12);
    assert.equal(page.filterSkipped, true);
    assert.deepEqual(
      page.issues.map((item) => item.number).sort((a, b) => a - b),
      [100, 43911],
    );
    assert.deepEqual(
      page.pullRequests.map((item) => item.number),
      [8],
    );
    assert.equal(freshSliceCaption(page.issues.length, page.issueTotal), "2 свежих из 90");
    assert.equal(calls.filter((url) => url.includes("/search/issues")).length, 2);
  });

  it("keeps the fresh slice when a later issue is opened", async () => {
    const owner = "cache-order";
    const repo = "later";
    stubGithub(owner, repo);

    const first = await loadRepoMissions(owner, repo);
    assert.equal(first.issueTotal, 90);
    assert.equal(first.filterSkipped, true);

    const opened = await loadMission(owner, repo, 777);
    assert.equal(opened.number, 777);
    assert.equal(opened.title, "opened after the slice");

    const again = await loadRepoMissions(owner, repo);
    assert.equal(again.issueTotal, 90);
    assert.equal(again.prTotal, 12);
    assert.equal(again.filterSkipped, true);
    assert.equal(again.issues.length, 2);
    assert.equal(freshSliceCaption(again.issues.length, again.issueTotal), "2 свежих из 90");
  });
});

function requestUrl(input: RequestInfo | URL) {
  if (typeof input === "string") return input;
  if (input instanceof URL) return input.href;
  return input.url;
}

describe("review fixes", () => {
  it("does not search when the repo name contains a qualifier", async () => {
    const calls: string[] = [];
    globalThis.fetch = async (input) => {
      calls.push(requestUrl(input));
      return json({ message: "no" }, 404);
    };
    const page = await loadRepoMissions("microsoft", "vscode -org:microsoft");
    assert.equal(calls.length, 0);
    assert.equal(page.live, false);
    assert.equal(page.issues.length, 0);
  });

  it("keeps a successful pull-request slice when the issue search fails", async () => {
    globalThis.fetch = async (input) => {
      const url = requestUrl(input);
      const query = url.includes("/search/issues")
        ? (new URL(url).searchParams.get("q") ?? "")
        : "";
      if (query.includes("is:issue")) return json({ message: "boom" }, 500);
      if (query.includes("is:pr")) {
        return json({
          items: [prItem("partial", "repo", 8)],
          total_count: 3,
        });
      }
      if (url.includes("/repos/partial/repo")) {
        return json({
          description: "Live partial",
          stargazers_count: 1,
          owner: { avatar_url: "https://example.com/a.png" },
        });
      }
      return json({ message: "no" }, 404);
    };
    const page = await loadRepoMissions("partial", "repo");
    assert.equal(page.live, true);
    assert.equal(page.issues.length, 0);
    assert.equal(page.issueTotal, null);
    assert.equal(page.prTotal, 3);
    assert.equal(page.pullRequests.length, 1);
    assert.equal(page.filterSkipped, false);
  });

  it("treats an empty successful search as live and does not restore seeds", async () => {
    globalThis.fetch = async (input) => {
      const url = requestUrl(input);
      if (url.includes("/search/issues")) return json({ items: [], total_count: 0 });
      if (url.includes("/repos/vitejs/vite")) {
        return json({ description: "Vite", stargazers_count: 1 });
      }
      return json({ message: "no" }, 404);
    };
    const page = await loadRepoMissions("vitejs", "vite");
    assert.equal(page.live, true);
    assert.equal(page.issues.length, 0);
    assert.equal(page.pullRequests.length, 0);
    assert.equal(page.filterSkipped, false);
  });

  it("keeps open issues when a merged PR merely mentions them and makes no per-issue requests", async () => {
    const calls: string[] = [];
    globalThis.fetch = async (input) => {
      const url = new URL(requestUrl(input));
      calls.push(url.pathname);
      if (url.pathname.endsWith("/timeline"))
        return json([
          {
            event: "cross-referenced",
            source: { issue: { pull_request: { merged_at: "2024-03-03T00:00:00Z" } } },
          },
        ]);
      if (url.pathname === "/search/issues")
        return json({
          items: url.searchParams.get("q")?.includes("is:pr")
            ? []
            : [issueItem("mention", "repo", 43911, "Still unresolved")],
        });
      return json({ private: false, visibility: "public" });
    };
    const page = await loadRepoMissions("mention", "repo");
    assert.deepEqual(
      page.issues.map((m) => m.number),
      [43911],
    );
    assert.equal(page.filterSkipped, true);
    assert.deepEqual(calls.sort(), ["/repos/mention/repo", "/search/issues", "/search/issues"]);
  });

  it("checks only closing PRs in one public GraphQL lookup and filters only merged fixes", async () => {
    process.env.GITHUB_TOKEN = "fixture";
    const queries: string[] = [];
    globalThis.fetch = async (input, init) => {
      const url = new URL(requestUrl(input));
      if (url.pathname === "/graphql") {
        queries.push(JSON.parse(String(init?.body)).query);
        const issue = (number: number, merged: boolean) => ({
          number,
          closedByPullRequestsReferences: {
            nodes: [{ merged }],
            pageInfo: { hasNextPage: false },
          },
        });
        return json({
          data: {
            repository: {
              nameWithOwner: "Closing/Repo",
              isPrivate: false,
              visibility: "PUBLIC",
              i0: issue(3, true),
              i1: issue(4, false),
            },
          },
        });
      }
      if (url.pathname === "/search/issues")
        return json({
          items: url.searchParams.get("q")?.includes("is:pr")
            ? [prItem("closing", "repo", 5)]
            : [3, 4].map((n) => issueItem("closing", "repo", n, "Issue " + n)),
        });
      return json({ private: false, visibility: "public" });
    };
    const page = await loadRepoMissions("closing", "repo");
    assert.equal(queries.length, 1);
    assert.equal(queries[0].match(/closedByPullRequestsReferences/g)?.length, 2);
    assert.equal(page.filterSkipped, false);
    assert.deepEqual(
      page.issues.map((m) => m.number),
      [4],
    );
    assert.deepEqual(
      page.pullRequests.map((m) => m.number),
      [5],
    );
  });

  it("refetches an opened issue after the cache window", async () => {
    const calls: string[] = [];
    const start = 1_700_000_000_000;
    const realNow = Date.now;
    Date.now = () => start;
    globalThis.fetch = async (input) => {
      const url = requestUrl(input);
      calls.push(url);
      if (url.includes("/issues/43911")) {
        return json(issueItem("ttl-order", "probe", 43911, "first title"));
      }
      return json({ message: "no" }, 404);
    };
    try {
      const first = await loadMission("ttl-order", "probe", 43911);
      assert.equal(first.title, "first title");
      const fetches = () => calls.filter((url) => url.includes("/issues/43911")).length;
      assert.equal(fetches(), 1);
      Date.now = () => start + 1000;
      await loadMission("ttl-order", "probe", 43911);
      assert.equal(fetches(), 1);
      Date.now = () => start + 12 * 60 * 1000 + 1;
      globalThis.fetch = async (input) => {
        const url = requestUrl(input);
        calls.push(url);
        if (url.includes("/issues/43911")) {
          return json(issueItem("ttl-order", "probe", 43911, "edited title"));
        }
        return json({ message: "no" }, 404);
      };
      const again = await loadMission("ttl-order", "probe", 43911);
      assert.equal(again.title, "edited title");
      assert.equal(fetches(), 2);
    } finally {
      Date.now = realNow;
    }
  });

  it("does not spend a repo request on every pinned library", async () => {
    const repoGets: string[] = [];
    globalThis.fetch = async (input) => {
      const url = requestUrl(input);
      if (url.includes("/search/repositories")) return json({ items: [] });
      if (url.includes("/repos/") && !url.includes("/contents/")) {
        repoGets.push(url);
        return json({
          description: "Live project",
          stargazers_count: 10,
          language: "TypeScript",
          owner: { avatar_url: "https://example.com/a.png" },
        });
      }
      return json({ message: "no" }, 404);
    };
    const shelf = await loadProjects({ category: "web", language: "TypeScript" });
    const zod = shelf.libraries.find((project) => project.repo === "zod");
    assert.ok(zod);
    assert.equal(zod?.live, false);
    assert.equal(
      repoGets.some((url) => url.includes("/zod")),
      false,
    );
    assert.ok(repoGets.length <= 15);
    assert.ok(repoGets.some((url) => url.includes("/TypeScript")));
  });
});

it("coalesces simultaneous reads, rechecks state and never sends credentials for public issues", async () => {
  process.env.GITHUB_TOKEN = "test-only";
  let calls = 0;
  globalThis.fetch = async (input, init) => {
    calls++;
    const req = new Request(input, init);
    assert.equal(req.headers.has("Authorization"), false);
    assert.equal(req.redirect, "error");
    assert.ok(init?.signal);
    return json({
      ...issueItem("One", "project", 502, "Original title"),
      state: calls === 1 ? "open" : "closed",
      assignees: [{}],
    });
  };
  const burst = await Promise.all(
    Array.from({ length: 25 }, (_, i) => loadMission(i % 2 ? "one" : "ONE", "project", 502)),
  );
  assert.ok(burst.every((v) => v.githubState === "open" && v.assigned));
  assert.equal(calls, 1);
  assert.equal((await loadMission("One", "project", 502, true)).githubState, "closed");
  assert.equal((await loadMission("one", "PROJECT", 502)).githubState, "closed");
  assert.equal(calls, 2);
});

it("does not cache failed reads, leak transfers, or use a stale body to reopen a closed issue", async () => {
  let calls = 0;
  globalThis.fetch = async () => {
    calls++;
    if (calls === 1) throw new Error("upstream failed");
    if (calls === 2) return json(issueItem("wrong", "target", 12, "unrelated"));
    return json({ ...issueItem("right", "target", 12, "Correct issue"), state: "open" });
  };
  assert.ok(
    (await Promise.all(Array.from({ length: 4 }, () => loadMission("right", "target", 12)))).every(
      (m) => !m.live,
    ),
  );
  assert.equal(calls, 1);
  assert.equal((await loadMission("right", "target", 12)).githubState, "unavailable");
  assert.equal((await loadMission("right", "target", 12)).title, "Correct issue");
  assert.equal(calls, 3);
});

it("keeps only open work from the requested repo, deduplicates and omits full bodies", async () => {
  const issue = (n: number) => issueItem("trim", "repo", n, "test issue");
  globalThis.fetch = async (input) => {
    const url = new URL(requestUrl(input));
    if (url.pathname === "/search/issues")
      return json({
        items: url.searchParams.get("q")?.includes("is:pr")
          ? []
          : [
              issue(1),
              issue(2),
              issue(2),
              issueItem("other", "project", 8, "private"),
              { ...issue(3), state: "closed" },
            ],
      });
    return json({ private: false });
  };
  const page = await loadRepoMissions("trim", "repo");
  assert.equal(page.filterSkipped, true);
  assert.deepEqual(
    page.issues.map((i) => [i.number, i.body]),
    [
      [1, ""],
      [2, ""],
    ],
  );
});

it("honors the anonymous core reserve without blocking a direct issue or sharing the search quota", async () => {
  const requests: string[] = [];
  const work = issueItem("reserve", "repo", 37, "Check the CSS test fixture");
  globalThis.fetch = async (input) => {
    const url = new URL(requestUrl(input));
    requests.push(url.pathname);
    if (url.pathname === "/search/issues")
      return json({
        items: url.searchParams.get("q")?.includes("is:pr") ? [] : [work],
        total_count: 1,
      });
    if (url.pathname.endsWith("/issues/37")) return json({ ...work, state: "open" });
    return Response.json(
      { private: false, visibility: "public" },
      {
        headers: {
          "x-ratelimit-remaining": "8",
          "x-ratelimit-reset": String(Math.floor(Date.now() / 1000) + 300),
        },
      },
    );
  };
  const result = await loadRepoMissions("reserve", "repo");
  assert.ok(result.live && result.filterSkipped);
  assert.equal(result.issues.length, 1);
  assert.ok((await loadMission("reserve", "repo", 37)).live);
  await loadRepoMissions("reserve", "other");
  assert.equal(requests.filter((x) => x.startsWith("/repos/")).length, 2);
  assert.equal(requests.includes("/repos/reserve/other"), false);
  assert.equal(requests.filter((x) => x === "/search/issues").length, 4);
});
it("backs off on a rate response, never treats a temporary outage as a closed issue", async () => {
  let n = 0;
  globalThis.fetch = async () => {
    n++;
    return new Response(null, { status: 429, headers: { "retry-after": "60" } });
  };
  const seen: unknown[] = [];
  for (const number of [7, 8, 9]) {
    const item = await loadMission("limited", "repo", number, true, async (c) => {
      seen.push(c);
    });
    assert.equal(item.githubState, "unavailable");
  }
  assert.equal(n, 1);
  assert.deepEqual(seen, []);
});
it("keeps only verified public merged fixes on a partial GraphQL failure", async () => {
  process.env.GITHUB_TOKEN = "fixture";
  for (const privateResult of [true, false]) {
    const project = privateResult ? "private-response" : "partial-public";
    let pages = 0;
    globalThis.fetch = async (input, init) => {
      const url = new URL(requestUrl(input));
      if (url.pathname === "/graphql") {
        pages++;
        const headers = new Headers(init?.headers);
        assert.equal(headers.get("authorization"), "Bearer fixture");
        if (pages > 1) return json({}, 502);
        return json({
          data: {
            repository: {
              nameWithOwner: "org/" + project,
              isPrivate: privateResult,
              visibility: privateResult ? "PRIVATE" : "PUBLIC",
              i0: {
                number: 1,
                closedByPullRequestsReferences: {
                  nodes: [{ merged: true }],
                  pageInfo: { hasNextPage: false },
                },
              },
              i1: {
                number: 2,
                closedByPullRequestsReferences: {
                  nodes: [],
                  pageInfo: { hasNextPage: true, endCursor: "more" },
                },
              },
            },
          },
        });
      }
      assert.equal(new Headers(init?.headers).has("authorization"), false);
      if (url.pathname === "/search/issues")
        return json({
          items: url.searchParams.get("q")?.includes("is:pr")
            ? []
            : [1, 2].map((n) => issueItem("org", project, n, "Title " + n)),
        });
      return json({ private: false, visibility: "public" });
    };
    const page = await loadRepoMissions("org", project);
    assert.equal(page.filterSkipped, true);
    assert.deepEqual(
      page.issues.map((i) => i.number),
      privateResult ? [1, 2] : [2],
    );
    assert.equal(pages, privateResult ? 1 : 2);
  }
});
it("a verified closure wins over a stale search result until a later explicit reopening", async () => {
  const fixture = issueItem("reopen", "repo", 9, "Investigate the intermittent failure");
  let state = "closed";
  globalThis.fetch = async (input) => {
    const url = new URL(requestUrl(input));
    if (url.pathname === "/search/issues")
      return json({
        items: url.searchParams.get("q")?.includes("is:pr") ? [] : [{ ...fixture, state: "open" }],
      });
    if (url.pathname.endsWith("/issues/9")) return json({ ...fixture, state });
    return json({ private: false });
  };
  await loadMission("reopen", "repo", 9);
  assert.equal((await loadRepoMissions("REOPEN", "repo")).issues.length, 0);
  state = "open";
  await loadMission("reopen", "repo", 9, true);
  assert.equal((await loadRepoMissions("reopen", "repo", true)).issues.length, 1);
});

it("a missing GitHub state is never presented as an open issue or cached as success", async () => {
  let calls = 0;
  const fixture = issueItem("uncertain", "state", 15, "Missing state");
  globalThis.fetch = async () => json(++calls === 1 ? { ...fixture, state: undefined } : fixture);
  assert.equal((await loadMission("uncertain", "state", 15)).githubState, "unavailable");
  assert.equal((await loadMission("uncertain", "state", 15)).githubState, "open");
  assert.equal(calls, 2);
});

it("distinguishes missing public issues from a transient outage and a fresh reopening", async () => {
  const fixture = issueItem("example", "availability", 7, "Flaky test in example.js");
  let call = 0;
  globalThis.fetch = async () => {
    switch (++call) {
      case 1:
        return json({}, 404);
      case 2:
        return json({}, 502);
      default:
        return json({
          ...fixture,
          body: "Steps to reproduce: run test/foo.js twice after restart.",
        });
    }
  };
  const checks: boolean[] = [];
  const load = () =>
    loadMission("example", "availability", 7, true, async (c) => {
      checks.push(c.available);
    });
  assert.equal((await load()).githubState, "missing");
  assert.equal((await load()).githubState, "unavailable");
  assert.equal((await load()).githubState, "open");
  assert.deepEqual(checks, [false, true]);
});

it("keeps the real state of a directly opened bot issue but removes its recommendation", async () => {
  const item = {
    ...issueItem("issue-state", "direct", 53, "Update docs/example.md after release"),
    user: { login: "release[bot]", type: "Bot" },
    body: "A concrete test example exists in docs/example.md and needs an update.",
  };
  let open = true;
  globalThis.fetch = async () => json({ ...item, state: open ? "open" : "closed" });
  const checks: boolean[] = [];
  const read = () =>
    loadMission("issue-state", "direct", 53, true, async (check) => {
      checks.push(check.available);
    });
  const first = await read();
  assert.equal(first.githubState, "open");
  assert.equal(first.reason, undefined);
  open = false;
  assert.equal((await read()).githubState, "closed");
  assert.deepEqual(checks, [false, false]);
});
