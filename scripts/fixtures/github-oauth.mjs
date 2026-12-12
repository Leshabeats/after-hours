// Preloaded only in the isolated two-account test server.
import { randomUUID } from "node:crypto";
import "./offline-fetch.mjs";

const offline = globalThis.fetch;
const codes = new Map(JSON.parse(process.env.TEST_GITHUB_CODES));
const profiles = new Map();
let claudeChecks = 0;
let restoreChecks = 0;

globalThis.fetch = async (input, init) => {
  const request = new Request(input, init);
  if (request.url === "https://github.com/login/oauth/access_token") {
    const data = await request.json();
    const user = codes.get(data.code);
    if (
      !user ||
      request.method !== "POST" ||
      data.client_id !== process.env.GITHUB_CLIENT_ID ||
      data.client_secret !== process.env.GITHUB_CLIENT_SECRET ||
      data.redirect_uri !== process.env.APP_ORIGIN + "/api/auth/callback"
    )
      return Response.json({ error: "bad_verification_code" }, { status: 400 });

    codes.delete(data.code);
    const token = randomUUID();
    profiles.set("Bearer " + token, user);
    return Response.json({ access_token: token });
  }
  if (request.url === "https://api.github.com/user") {
    const user = profiles.get(request.headers.get("authorization"));
    return user ? Response.json(user) : new Response(null, { status: 401 });
  }
  const url = new URL(request.url);
  if (url.origin === "https://api.github.com") {
    if (url.pathname === "/repos/smoke/gone/issues/91") return Response.json({}, { status: 404 });
    for (const [project, id, number, title] of [
      ["smoke/restore", 222, 94, "Fix a broken link in docs/example.md"],
      ["smoke/fresh", 221, 11, "Fix a broken link in docs/guide.md"],
      ["website-local/mdn-local", 2, 449, "Search test fails in docs/search.md"],
    ]) {
      const path = "/repos/" + project;
      if (url.pathname === path)
        return Response.json({
          id,
          private: false,
          visibility: "public",
          archived: false,
          license: { spdx_id: "MIT" },
        });
      if (url.pathname === path + "/issues/" + number)
        return Response.json({
          number,
          title,
          updated_at: new Date().toISOString(),
          state: project === "smoke/restore" && ++restoreChecks > 1 ? "closed" : "open",
          repository_url: url.origin + path,
          html_url: "https://github.com/" + project + "/issues/" + number,
          body: "Documentation test fails in docs/guide.md on a simplified local installation.",
          labels: [],
        });
    }
    if (
      url.pathname === "/search/issues" &&
      url.searchParams.get("q")?.includes("smoke/web-discovery-fixture")
    ) {
      const item = await (
        await offline("https://api.github.com/repos/smoke/web-discovery-fixture/issues/23")
      ).json();
      const pull = {
        ...item,
        pull_request: {},
        number: 24,
        title: "Add coverage for frame permissions",
        html_url: "https://github.com/smoke/web-discovery-fixture/pull/24",
      };
      // Search pages can contain duplicates or a stale closed result. Do not show either.
      return Response.json({
        total_count: 1,
        items: url.searchParams.get("q").includes("is:pr")
          ? [pull, pull]
          : [item, item, { ...item, number: 26, state: "closed" }],
      });
    }
    if (url.pathname.endsWith("/timeline")) return Response.json([]);
    if (url.pathname === "/repos/smoke/claude/issues/9" && ++claudeChecks > 1) {
      const item = await (await offline(request)).json();
      return Response.json({ ...item, state: "closed" });
    }
  }
  return offline(request);
};
