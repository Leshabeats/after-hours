import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { randomBytes } from "node:crypto";
import { once } from "node:events";
import {
  closeSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  openSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { createServer } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { isolatedDatabase } from "../src/lib/db/testing.ts";
import { setTimeout as delay } from "node:timers/promises";
import { fileURLToPath } from "node:url";
import { signPayload } from "../src/lib/auth/secret.ts";
import { createPostgresJournal, upsertUser } from "../src/lib/journal/store.ts";
import { createPostgresResearch } from "../src/lib/research/store.ts";
import { enqueue, emptyQueue, readQueue, writeQueue } from "../src/lib/research/queue.ts";
import { createPostgresUsage } from "../src/lib/usage/store.ts";
import { createPostgresDiscovery } from "../src/lib/discovery/store.ts";
import { claudeUsageSmoke } from "./fixtures/claude-usage-e2e.mjs";

const root = fileURLToPath(new URL("../", import.meta.url));
const entry = join(root, ".output/server/index.mjs");
assert.ok(existsSync(entry), "Run npm run build with the node-server preset first.");
const temp = mkdtempSync(join(tmpdir(), "after-hours-production-"));
const isolated = await isolatedDatabase();
const db = isolated.pool;
const user = { id: "smoke-owner", login: "after-hours-smoke", name: "Smoke", avatarUrl: "" };
const other = { ...user, id: "smoke-other", login: "after-hours-other" };
const secret = randomBytes(32).toString("hex");
const cookie = (account) =>
  `ah_session=${signPayload({ ...account, exp: Date.now() + 600_000 }, secret)}`;
const journal = createPostgresJournal(db);
await upsertUser(db, user);
await upsertUser(db, other);
await journal.take(user.id, {
  id: "vitejs/vite#23221",
  owner: "vitejs",
  repo: "vite",
  number: 23221,
  title: "Existing persistent journal",
  kind: "blinding",
  url: "https://github.com/vitejs/vite/issues/23221",
  isPr: false,
  status: "taken",
  takenAt: Date.now(),
});
await createPostgresUsage(db).record(user.id, {
  at: Date.now(),
  harness: "legacy-smoke",
  model: "fixture",
  inputTokens: 7,
  outputTokens: 3,
});

const reservation = createServer();
reservation.listen(0, "127.0.0.1");
await once(reservation, "listening");
const port = reservation.address().port;
await new Promise((resolve, reject) =>
  reservation.close((error) => (error ? reject(error) : resolve())),
);
const origin = `http://127.0.0.1:${port}`;
const env = {
  ...process.env,
  NODE_ENV: "production",
  DATABASE_URL: isolated.connectionString,
  AUTH_SECRET: secret,
  APP_ORIGIN: origin,
  GITHUB_CLIENT_ID: "",
  GITHUB_CLIENT_SECRET: "",
  GITHUB_TOKEN: "",
  NITRO_HOST: "127.0.0.1",
  NITRO_PORT: String(port),
};
let child;
let exited;
let starts = 0;

async function request(path, options = {}) {
  return fetch(`${origin}${path}`, {
    ...options,
    redirect: "manual",
    signal: AbortSignal.timeout(10_000),
  });
}

async function html(path, session) {
  const res = await request(path, session ? { headers: { cookie: cookie(session) } } : {});
  assert.equal(res.status, 200, path);
  const text = await res.text();
  assert.ok(text.includes("<html"), path);
  assert.ok(!text.includes("Ночь сломалась"), path);
  return text;
}

async function post(body, token) {
  const res = await request("/api/research", {
    method: "POST",
    headers: {
      "content-type": "application/json",
      ...(token ? { authorization: `Bearer ${token}` } : {}),
    },
    body: JSON.stringify(body),
  });
  return { status: res.status, body: await res.json() };
}

async function start() {
  const cwd = join(temp, `release-${++starts}`);
  mkdirSync(cwd);
  const log = openSync(join(temp, `server-${starts}.log`), "w", 0o600);
  child = spawn(
    process.execPath,
    ["--import", join(root, "scripts/fixtures/offline-fetch.mjs"), entry],
    {
      cwd,
      env,
      stdio: ["ignore", log, log],
    },
  );
  closeSync(log);
  exited = once(child, "exit");
  for (let attempt = 0; attempt < 100; attempt += 1) {
    assert.equal(child.exitCode, null, "Production server exited before readiness.");
    try {
      if ((await request("/")).status === 200) return;
    } catch {
      /* Wait for the listener. */
    }
    await delay(100);
  }
  throw new Error("Production server did not become ready.");
}

async function stop() {
  if (!child || child.exitCode != null || child.signalCode != null) return;
  child.kill("SIGTERM");
  const timer = setTimeout(() => child.kill("SIGKILL"), 5000);
  try {
    await exited;
  } finally {
    clearTimeout(timer);
  }
}

async function flush(tokenFile, queuePath, expectedCode) {
  const connector = spawn(
    process.execPath,
    [
      "--experimental-strip-types",
      join(root, "scripts/research-connector.mjs"),
      "--origin",
      origin,
      "--token-file",
      tokenFile,
      "--queue",
      queuePath,
      "--flush-only",
    ],
    { cwd: root, env, stdio: ["ignore", "pipe", "pipe"] },
  );
  let output = "";
  connector.stdout.on("data", (chunk) => {
    output += chunk;
  });
  connector.stderr.resume();
  const [code] = await once(connector, "exit");
  assert.equal(code, expectedCode, "Connector flush exit status");
  return output.trim();
}

let passed = false;
try {
  await start();
  const home = await html("/");
  for (const marker of ["After Hours", "Задачи на вечер", "Найти задачу"]) {
    assert.ok(home.includes(marker), marker);
  }
  for (const [path, marker] of [
    ["/list", "Найти проект"],
    ["/log", "Night log"],
  ]) {
    assert.ok((await html(path)).includes(marker), path);
  }
  for (const path of [
    "/m/dev/project/1e3",
    "/m/dev/project/0",
    "/r/@invalid/project",
    "/no-page-here",
  ]) {
    const response = await request(path);
    assert.equal(response.status, 404, path);
    assert.match(await response.text(), /Страница не найдена/);
  }
  const issueId = "smoke/web-discovery-fixture#23";
  const issueParam = encodeURIComponent(issueId);
  for (const [path, screen, label] of [
    ["/m/smoke/web-discovery-fixture/23", "mission", "Страница задачи"],
    [`/connect?mission=${issueParam}`, "connect", "Подключение агента"],
  ]) {
    const feedbackPath = `/api/feedback?screen=${screen}&mission=${issueParam}`;
    assert.ok((await html(path)).includes(feedbackPath.replace("&", "&amp;")), path);
    const feedback = await request(feedbackPath + "&private=omit-this");
    assert.equal(feedback.status, 303);
    assert.equal(feedback.headers.get("cache-control"), "no-store");
    assert.equal(feedback.headers.get("referrer-policy"), "no-referrer");
    const form = new URL(feedback.headers.get("location"));
    assert.equal(
      form.origin + form.pathname,
      "https://github.com/Leshabeats/after-hours/issues/new",
    );
    assert.equal(form.searchParams.get("title"), `[Бета] ${label}`);
    const body = form.searchParams.get("body");
    assert.ok(body.includes(`### Экран\n${label}`));
    assert.ok(body.includes(`### Задача\n${issueId}`));
    for (const heading of ["Шаг", "Ожидание", "Фактический результат"]) {
      assert.ok(body.includes(`### ${heading}\n`));
    }
    assert.ok(!form.href.includes("omit-this"));
  }
  assert.ok((await html("/connect")).includes('href="/api/feedback?screen=connect"'));
  for (const mission of ["smoke/private-feedback-fixture#1", "smoke/unknown#1", "secret?token=x"]) {
    const feedback = await request(
      `/api/feedback?screen=connect&mission=${encodeURIComponent(mission)}`,
    );
    assert.equal(feedback.status, 303);
    const form = new URL(feedback.headers.get("location"));
    const body = form.searchParams.get("body");
    assert.ok(body.includes("### Экран\nПодключение агента"));
    assert.ok(!body.includes("### Задача"));
    assert.ok(!body.includes(mission));
  }
  assert.equal((await request("/api/feedback?screen=unknown")).status, 400);
  console.log("PASS feedback from mission and connect, public context only");
  const signedChoice = "00000000-0000-4000-8000-000000000031";
  const anonymousChoice = "00000000-0000-4000-8000-000000000032";
  const sendChoice = (id, source, session) =>
    request("/api/mission-choice", {
      method: "POST",
      headers: {
        Origin: source,
        "Idempotency-Key": id,
        ...(session ? { Cookie: cookie(session) } : {}),
      },
    });
  assert.equal((await sendChoice(signedChoice, origin, user)).status, 204);
  assert.equal((await sendChoice(signedChoice, origin)).status, 204);
  assert.equal((await sendChoice(anonymousChoice, origin)).status, 204);
  assert.equal((await sendChoice("invalid", origin)).status, 400);
  assert.equal((await sendChoice(anonymousChoice, "https://wrong.example")).status, 403);
  assert.deepEqual(
    (await db.query("SELECT id, signed_in FROM beta_mission_choices ORDER BY id")).rows,
    [
      { id: signedChoice, signed_in: true },
      { id: anonymousChoice, signed_in: false },
    ],
  );
  console.log("PASS mission choices distinguish session presence and deduplicate delivery");
  assert.equal((await request("/api/auth/github")).status, 503);
  const callback = await request("/api/auth/callback?code=invalid&state=invalid");
  assert.equal(callback.status, 302);
  assert.equal(callback.headers.get("location"), `${origin}/log?auth=error`);
  assert.equal(callback.headers.get("set-cookie"), null);
  assert.equal((await post({})).status, 401);
  assert.ok(
    (await html("/list?cat=games")).includes("Первая ежедневная подборка ещё не опубликована"),
  );
  const discovery = createPostgresDiscovery(db);
  const discoveryAt = Date.now() - 3 * 86_400_000;
  const discoveryLease = await discovery.acquire(discoveryAt, 60_000);
  assert.ok(discoveryLease);
  await discovery.publish(discoveryLease, discoveryAt, {
    version: 1,
    generatedAt: discoveryAt,
    cards: [
      {
        isPublic: true,
        id: "smoke-game",
        owner: "smoke",
        repo: "deck-discovery-fixture",
        description: "Discovery persisted smoke fixture",
        blurb: "Fixture",
        logoUrl: "",
        url: "https://github.com/smoke/deck-discovery-fixture",
        language: "Rust",
        stars: 23,
        live: false,
        tags: ["steamos", "emulation"],
        createdAt: discoveryAt - 100 * 86_400_000,
        firstSeenAt: discoveryAt,
        observedAt: discoveryAt,
        badges: ["discovered"],
        reasons: ["Добавлен в каталог за последние 7 дней"],
        growth: null,
      },
    ],
  });
  const discoveryPage = await html("/list?cat=games&tag=steamos&view=discovered");
  const webDiscovery = createPostgresDiscovery(db, "web");
  const webAt = Date.now();
  const webLease = await webDiscovery.acquire(webAt, 60_000);
  assert.ok(webLease);
  const [gameFixture] = (await discovery.snapshot()).cards;
  await webDiscovery.publish(webLease, webAt, {
    version: 1,
    issuesIndexed: true,
    generatedAt: webAt,
    cards: [
      {
        ...gameFixture,
        id: "109",
        world: "web",
        repo: "web-discovery-fixture",
        url: "https://github.com/smoke/web-discovery-fixture",
        language: "TypeScript",
        license: "MIT",
        tags: ["web-tests"],
        observedAt: webAt,
        badges: ["active"],
        issues: [
          {
            number: 23,
            title: "Permission test fails for cross-origin frames",
            excerpt: "Fixture",
            checkedAt: webAt,
            evidence: "reproduction",
          },
        ],
      },
    ],
  });
  const feed = await html("/");
  assert.ok(feed.includes('href="/m/smoke/web-discovery-fixture/23"'));
  assert.ok(feed.includes("Permission test fails for cross-origin frames"));
  assert.ok(!feed.includes("eza-community/eza"));
  const webPage = await html("/list?cat=web&tag=web-tests&view=active&lang=TypeScript");
  assert.ok(webPage.includes('href="/r/smoke/web-discovery-fixture"'));
  const indexedMissionPath = "/m/smoke/web-discovery-fixture/23";
  assert.ok(webPage.includes(`href="${indexedMissionPath}"`));
  const fate = await html("/fate?cat=web&tag=web-tests&view=active&lang=TypeScript");
  assert.ok(fate.includes(`href="${indexedMissionPath}"`));
  assert.ok((await html("/fate?cat=web&tag=browser-apis")).includes("пока нет подходящих"));
  assert.ok((await html("/fate?cat=stars")).includes("GitHub сейчас недоступен"));
  assert.ok(!webPage.includes('href="/r/smoke/deck-discovery-fixture"'));
  assert.ok(!discoveryPage.includes('href="/r/smoke/web-discovery-fixture"'));
  assert.ok(
    !(await html("/list?cat=web&tag=browser-apis")).includes(
      'href="/r/smoke/web-discovery-fixture"',
    ),
  );
  console.log("PASS Web persisted snapshot, topic and activity filters, and world separation");
  assert.ok((await html("/connect?mission=smoke/public%237")).includes("Подключить своего агента"));
  const selectedConnect = await html(`/connect?mission=${issueParam}`);
  for (const marker of [
    "Codex CLI",
    "codex mcp login after-hours",
    "Claude Code",
    "claude mcp login after-hours",
    `Получи задачу ${issueId}`,
    "После публикации отчёт увидят все.",
    `href="${indexedMissionPath}#reports"`,
  ]) {
    assert.ok(selectedConnect.includes(marker), marker);
  }
  assert.ok((await html(indexedMissionPath)).includes(`href="/connect?mission=${issueParam}"`));
  assert.equal((await request("/mcp", { method: "POST" })).status, 401);
  const resourceMetadata = await request("/.well-known/oauth-protected-resource/mcp");
  assert.equal(resourceMetadata.status, 200);
  assert.equal((await resourceMetadata.json()).resource, origin + "/mcp");
  const authMetadata = await request("/.well-known/oauth-authorization-server");
  assert.equal(authMetadata.status, 200);
  assert.equal((await authMetadata.json()).registration_endpoint, origin + "/mcp/register");
  const mcpRegistration = await request("/mcp/register", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ redirect_uris: ["http://127.0.0.1:9999/callback"] }),
  });
  assert.equal(mcpRegistration.status, 201);
  const { token: mcpToken } = await createPostgresResearch(db).createGrant(user.id, Date.now(), {
    resource: origin + "/mcp",
    expiresAt: Date.now() + 60_000,
  });
  const mcpTools = await request("/mcp", {
    method: "POST",
    headers: {
      Authorization: "Bearer " + mcpToken,
      Accept: "application/json, text/event-stream",
      "Content-Type": "application/json",
      "MCP-Protocol-Version": "2025-11-25",
    },
    body: JSON.stringify({ jsonrpc: "2.0", id: 1, method: "tools/list", params: {} }),
  });
  assert.equal(mcpTools.status, 200);
  assert.equal((await mcpTools.json()).result.tools.length, 6);
  const catalogUser = {
    ...user,
    id: "smoke-catalog-researcher",
    login: "after-hours-catalog-smoke",
  };
  await upsertUser(db, catalogUser);
  const { token: catalogToken } = await createPostgresResearch(db).createGrant(
    catalogUser.id,
    Date.now(),
    { resource: origin + "/mcp", expiresAt: Date.now() + 60_000 },
  );
  async function callMcp(name, args) {
    const response = await request("/mcp", {
      method: "POST",
      headers: {
        Authorization: "Bearer " + catalogToken,
        Accept: "application/json, text/event-stream",
        "Content-Type": "application/json",
        "MCP-Protocol-Version": "2025-11-25",
      },
      body: JSON.stringify({
        jsonrpc: "2.0",
        id: 2,
        method: "tools/call",
        params: { name, arguments: args },
      }),
    });
    assert.equal(response.status, 200, name);
    const { result } = await response.json();
    assert.equal(result?.isError, undefined, name);
    return result.structuredContent;
  }
  const picked = await callMcp("find_missions", {
    category: "web",
    tag: "web-tests",
    language: "TypeScript",
    view: "active",
  });
  const [indexedMission] = picked.missions;
  assert.equal(indexedMission.missionId, "smoke/web-discovery-fixture#23");
  const run = await callMcp("start_research", {
    mission: indexedMission.missionId,
    request_id: "00000000-1000-4000-8000-000000000023",
  });
  const findings = "Offline published report for the selected discovery issue";
  const delivered = await callMcp("submit_report", {
    run_id: run.run_id,
    report: {
      schemaVersion: 1,
      findings,
      work: "Checked the fixture.",
      evidence: [],
      unknowns: [],
      nextSteps: [],
      links: [],
    },
  });
  assert.equal(delivered.published, true);
  assert.equal(delivered.url, origin + indexedMissionPath);
  const reportPage = await html(new URL(delivered.url).pathname);
  assert.ok(reportPage.includes('id="reports"'));
  assert.ok(reportPage.includes(findings));
  console.log("PASS catalog topic → direct Fate issue → MCP selection → anonymous public report");
  assert.equal(
    (
      await request("/api/research", {
        method: "POST",
        headers: { Authorization: "Bearer " + mcpToken },
      })
    ).status,
    401,
  );
  console.log(
    "PASS MCP onboarding, OAuth discovery/registration and authenticated tools over production HTTP",
  );
  assert.ok(discoveryPage.includes("deck-discovery-fixture"));
  assert.ok(discoveryPage.includes("Обновление задерживается"));
  assert.ok(
    !(await html("/list?cat=games&tag=engines")).includes('href="/r/smoke/deck-discovery-fixture"'),
  );
  assert.ok((await html("/fate?cat=games&tag=steamos")).includes("GameDev"));
  console.log("PASS GameDev empty bootstrap, persisted snapshot, delayed freshness and tag filter");
  assert.equal((await db.query("SELECT COUNT(*) AS n FROM schema_migrations")).rows[0].n, 8);
  assert.equal((await journal.list(user.id)).length, 1);
  assert.equal((await createPostgresUsage(db).list(user.id))[0].inputTokens, 7);
  const usageBody = {
    harness: "http-smoke",
    model: "fixture",
    inputTokens: 11,
    outputTokens: 4,
    userId: other.id,
  };
  assert.equal(
    (
      await request("/api/usage", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify(usageBody),
      })
    ).status,
    401,
  );
  const usageResponse = await request("/api/usage", {
    method: "POST",
    headers: { "content-type": "application/json", cookie: cookie(user) },
    body: JSON.stringify(usageBody),
  });
  assert.equal(usageResponse.status, 200);
  assert.equal((await usageResponse.json()).usage.allTimeTokens, 25);
  assert.deepEqual(await createPostgresUsage(db).list(other.id), []);
  console.log("PASS production HTTP, anonymous auth rejection, persistent PostgreSQL schema");

  const repo = createPostgresResearch(db);
  const ownerGrant = await repo.createGrant(user.id, Date.now());
  const otherGrant = await repo.createGrant(other.id, Date.now());
  const body = {
    threadId: "smoke_thread_0001",
    missionId: "vitejs/vite#23221",
    isPr: false,
    status: "completed",
    model: "smoke-fixture",
    userId: other.id,
    report: {
      schemaVersion: 1,
      findings: "Production smoke report marker",
      work: "Fixture, not a real Codex run.",
      evidence: [],
      unknowns: [],
      nextSteps: [],
      links: [],
    },
    turns: [
      {
        turnId: "smoke_turn_0001",
        status: "completed",
        usage: {
          inputTokens: 100,
          cachedInputTokens: 20,
          outputTokens: 25,
          reasoningOutputTokens: 0,
          totalTokens: 125,
        },
      },
    ],
    limit: {
      readAt: Date.now(),
      primary: { usedPercent: 37, windowDurationMins: 300, resetsAt: 1_900_000_000 },
      secondary: null,
      spendControlReached: false,
      individualRemainingPercent: 63,
    },
  };
  const first = await post(body, ownerGrant.token);
  assert.equal(first.status, 200);
  assert.equal(first.body.replay, false);
  assert.equal((await repo.readRun(user.id, body.threadId))?.userId, user.id);
  assert.equal((await post(body, ownerGrant.token)).body.replay, true);
  assert.equal((await post(body, otherGrant.token)).status, 403);
  assert.equal(await repo.readRun(other.id, body.threadId), null);
  assert.equal(await repo.readLimit(other.id), null);
  assert.equal(await repo.setPublished(other.id, first.body.run.id, false, Date.now()), "missing");
  assert.equal((await repo.authorBoard(user.login, null)).publicSpend.totalTokens, 125);

  for (const path of ["/m/vitejs/vite/23221", `/u/${user.login}`]) {
    const publicPage = await html(path);
    assert.ok(publicPage.includes(body.report.findings), path);
    assert.ok(!publicPage.includes(body.threadId), "No private thread id on public page");
    assert.ok(
      !publicPage.includes("individualRemainingPercent"),
      "No private limit on public page",
    );
  }
  assert.ok((await html("/log", user)).includes("Existing persistent journal"));
  assert.ok(!(await html("/log", other)).includes("Existing persistent journal"));
  console.log(
    "PASS authenticated delivery, public mission/profile, replay, token accounting, account isolation",
  );

  const tokenFile = join(temp, "connector-token");
  const queuePath = join(temp, "queue.json");
  writeFileSync(tokenFile, ownerGrant.token, { mode: 0o600 });
  // The server already accepted this body; simulate a lost acknowledgement.
  writeQueue(queuePath, enqueue(emptyQueue(), body.threadId, body));
  await stop();
  assert.equal(await flush(tokenFile, queuePath, 1), "network");
  assert.equal(Object.keys(readQueue(queuePath).pending).length, 1);
  await start();
  assert.equal(await flush(tokenFile, queuePath, 0), "flushed");
  assert.equal(Object.keys(readQueue(queuePath).pending).length, 0);
  assert.equal((await repo.authorBoard(user.login, null)).publicSpend.totalTokens, 125);
  assert.equal((await db.query("SELECT COUNT(*) AS n FROM research_turns")).rows[0].n, 1);
  assert.ok((await html(`/u/${user.login}`)).includes(body.report.findings));
  assert.ok((await html("/log", user)).includes("Existing persistent journal"));
  console.log("PASS production restart from a new cwd, disk queue recovery, no duplicate spend");

  for (const status of ["waiting", "interrupted"]) {
    const delivery = { ...body, threadId: `smoke_${status}_0001`, status };
    const result = await post(delivery, ownerGrant.token);
    assert.equal(result.status, 200);
    assert.equal(result.body.run.publishedAt, null);
    assert.equal(result.body.run.report, null);
  }
  assert.equal((await repo.authorBoard(user.login, null)).reports.length, 1);
  const second = await post(
    {
      ...body,
      threadId: "smoke_thread_0002",
      report: { ...body.report, findings: "Second production research marker" },
      turns: [{ ...body.turns[0], turnId: "smoke_turn_0002" }],
    },
    ownerGrant.token,
  );
  assert.equal(second.status, 200);
  assert.equal((await repo.authorBoard(user.login, null)).reports.length, 2);
  assert.equal((await repo.authorBoard(user.login, null)).publicSpend.totalTokens, 250);
  await repo.setPublished(user.id, first.body.run.id, false, Date.now());
  for (const path of ["/m/vitejs/vite/23221", `/u/${user.login}`]) {
    assert.ok(!(await html(path)).includes(body.report.findings), path);
  }
  assert.equal((await repo.authorBoard(user.login, null)).publicSpend.totalTokens, 125);
  assert.ok((await html(`/u/${user.login}`, user)).includes(body.report.findings));
  assert.equal(await repo.setPublished(user.id, first.body.run.id, true, Date.now()), "updated");
  assert.equal((await repo.authorBoard(user.login, null)).publicSpend.totalTokens, 250);
  assert.ok((await html(`/u/${user.login}`)).includes(body.report.findings));
  await repo.revokeGrant(user.id, ownerGrant.grant.id, Date.now());
  assert.equal((await post(body, ownerGrant.token)).status, 401);
  assert.equal((await db.query("SELECT COUNT(*) AS n FROM schema_migrations")).rows[0].n, 8);
  console.log(
    "PASS incomplete runs stay unpublished, unpublish in both views, grant revocation, PostgreSQL persistence",
  );
  const claudeAuthor = { ...user, id: "smoke-claude", login: "after-hours-claude-smoke" };
  await upsertUser(db, claudeAuthor);
  await claudeUsageSmoke({
    root,
    temp,
    origin,
    db,
    repo,
    request,
    html,
    cookie,
    author: claudeAuthor,
    other,
    stop,
    start,
  });
  passed = true;
} finally {
  await stop();
  await isolated.close();
  if (passed) rmSync(temp, { recursive: true, force: true });
  else
    console.error(
      `Smoke failed; server logs and queue retained in ${temp}; isolated DB schema removed.`,
    );
}
