import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { createHash, randomUUID, randomBytes } from "node:crypto";
import { once } from "node:events";
import { existsSync } from "node:fs";
import { createServer } from "node:net";
import { join } from "node:path";
import { setTimeout as delay } from "node:timers/promises";
import { chromium } from "playwright-core";
import { checkGuestWindows, checkAccountWindows } from "./fixtures/task-windows.mjs";
import { isolatedDatabase } from "../src/lib/db/testing.ts";
import { createPostgresResearch } from "../src/lib/research/store.ts";

const mission = "smoke/web-discovery-fixture#23";
const missionPath = "/m/smoke/web-discovery-fixture/23";
const owner = { id: 101, login: "test-author" };
const reader = { id: 202, login: "test-reader" };
const codes = new Map([owner, reader].map((user) => [user, randomUUID()]));
const report = {
  schemaVersion: 1,
  findings: "Тест двух аккаунтов. Публичный отчёт автора.",
  work: "Имитация исследования на локальной сборке.",
  evidence: [],
  unknowns: [],
  nextSteps: [],
  links: [],
};

async function runServer(db) {
  const socket = createServer().listen(0, "127.0.0.1");
  await once(socket, "listening");
  const port = socket.address().port;
  await new Promise((resolve) => socket.close(resolve));
  const origin = "http://127.0.0.1:" + port;
  const child = spawn(
    process.execPath,
    ["--import", "./scripts/fixtures/github-oauth.mjs", ".output/server/index.mjs"],
    {
      stdio: ["ignore", "ignore", "inherit"],
      env: {
        NODE_ENV: "production",
        DATABASE_URL: db.connectionString,
        AUTH_SECRET: randomBytes(32).toString("hex"),
        APP_ORIGIN: origin,
        NITRO_HOST: "127.0.0.1",
        NITRO_PORT: String(port),
        GITHUB_CLIENT_ID: "test-only",
        GITHUB_CLIENT_SECRET: randomUUID(),
        TEST_GITHUB_CODES: JSON.stringify(Array.from(codes, ([user, code]) => [code, user])),
      },
    },
  );
  return { origin, child };
}

async function login(page, user) {
  // Seed the device journal before login, then require the actual callback to import it.
  await page.goto("/log");
  const entry = {
    id: "smoke/private#" + user.id,
    owner: "smoke",
    repo: "private",
    number: user.id,
    title: "Личная запись " + user.login,
    kind: "blinding",
    isPr: false,
    url: "https://github.com/smoke/private/issues/" + user.id,
    status: "taken",
    takenAt: Date.now(),
  };
  await page.evaluate(
    (item) =>
      localStorage.setItem(
        "after-hours-log",
        JSON.stringify({ version: 0, state: { entries: [item] } }),
      ),
    entry,
  );
  const href = await page.getByRole("link", { name: "Войти", exact: true }).getAttribute("href");
  assert.equal(href, "/api/auth/github");
  const redirect = await page.request.get(href, { maxRedirects: 0 });
  assert.equal(redirect.status(), 302);
  const target = new URL(redirect.headers().location);
  assert.equal(target.origin + target.pathname, "https://github.com/login/oauth/authorize");
  const q = target.searchParams;
  assert.equal(q.get("client_id"), "test-only");
  assert.equal(q.get("scope"), "read:user");
  assert.equal(q.get("redirect_uri"), new URL("/api/auth/callback", page.url()).href);
  assert.ok(q.get("state"));
  // Stand in for the provider. The app still handles the callback, exchange and session.
  const params = new URLSearchParams({ code: codes.get(user), state: randomUUID() });
  const wrongState = await page.request.get("/api/auth/callback?" + params, { maxRedirects: 0 });
  assert.equal(wrongState.status(), 302);
  assert.equal(wrongState.headers().location, new URL("/log?auth=error", page.url()).href);
  assert.ok(!wrongState.headers()["set-cookie"]);
  params.set("state", q.get("state"));
  await page.goto("/api/auth/callback?" + params);
  await page.getByText("Ночи аккаунта " + user.login).waitFor();
  await page.getByText(entry.title, { exact: true }).waitFor();
  await page.evaluate(() => localStorage.removeItem("after-hours-log"));
  await page.reload();
  await page.getByText(entry.title, { exact: true }).waitFor();
}

async function connect(page, user, origin) {
  const resource = origin + "/mcp";
  const redirect_uri = "http://127.0.0.1:9999/callback";
  const registered = await page.request.post("/mcp/register", {
    data: { client_name: "After Hours test", redirect_uris: [redirect_uri] },
  });
  assert.equal(registered.status(), 201);
  const { client_id } = await registered.json();
  const code_verifier = randomBytes(32).toString("base64url");
  const state = randomUUID();
  const q = new URLSearchParams({
    client_id,
    resource,
    redirect_uri,
    state,
    response_type: "code",
    code_challenge_method: "S256",
    code_challenge: createHash("sha256").update(code_verifier).digest("base64url"),
  });
  await page.goto("/mcp/authorize?" + q);
  await page.getByText("Аккаунт: " + user.login).waitFor();
  const consent = await page.locator("input[name=consent]").inputValue();
  const approved = await page.request.post("/mcp/authorize", {
    maxRedirects: 0,
    headers: { Origin: origin },
    form: { consent, decision: "allow" },
  });
  assert.equal(approved.status(), 303);
  const url = new URL(approved.headers().location);
  assert.equal(url.origin + url.pathname, redirect_uri);
  assert.equal(url.searchParams.get("state"), state);
  const form = {
    client_id,
    resource,
    redirect_uri,
    code_verifier,
    code: url.searchParams.get("code"),
    grant_type: "authorization_code",
  };
  const token = await page.request.post("/mcp/token", { form });
  assert.equal(token.status(), 200);
  assert.equal((await page.request.post("/mcp/token", { form })).status(), 400);
  const { access_token } = await token.json();
  assert.ok(access_token);
  return async (name, args, expected = "ok") => {
    const response = await page.request.post("/mcp", {
      headers: {
        Authorization: "Bearer " + access_token,
        Accept: "application/json, text/event-stream",
        "MCP-Protocol-Version": "2025-11-25",
      },
      data: { jsonrpc: "2.0", id: 1, method: "tools/call", params: { name, arguments: args } },
    });
    if (expected === "revoked") return assert.equal(response.status(), 401);
    assert.equal(response.status(), 200);
    const { result } = await response.json();
    if (expected === "conflict") {
      assert.ok(result.isError);
      assert.match(result.content[0].text, /conflict|interrupted/);
      return;
    }
    if (expected === "denied") {
      assert.equal(result.isError, true, name);
      assert.match(result.content[0].text, /Research not found/);
      return;
    }
    assert.ok(result.structuredContent && !result.isError, name);
    return result.structuredContent;
  };
}

async function run(browser, origin, db) {
  const pages = [];
  const errors = [];
  for (const account of [owner, reader, null]) {
    const context = await browser.newContext({
      baseURL: origin,
      locale: "ru-RU",
      viewport: { width: 1152, height: 880 },
    });
    const page = await context.newPage();
    const track = (p) => {
      p.setDefaultTimeout(8000);
      p.on("pageerror", (error) =>
        errors.push(
          new URL(p.url()).pathname + " " + error.name + ": " + error.message.slice(0, 180),
        ),
      );
      p.on("console", (msg) => {
        if (msg.type() === "error" && !msg.text().startsWith("Failed to load resource"))
          errors.push(new URL(p.url()).pathname + " " + msg.text().slice(0, 180));
      });
    };
    track(page);
    page.context().on("page", track);
    await page
      .context()
      .route("**/*", (route) =>
        new URL(route.request().url()).origin === origin ? route.continue() : route.abort(),
      );
    if (account) await login(page, account);
    pages.push(page);
  }
  const [author, second, guest] = pages;
  assert.equal((await db.query("SELECT count(*) AS n FROM users")).rows[0].n, 2);
  assert.equal((await db.query("SELECT count(*) AS n FROM journal")).rows[0].n, 2);
  console.log("PASS two simulated GitHub logins, separate browser sessions and device imports");
  const asAuthor = await connect(author, owner, origin);
  const asReader = await connect(second, reader, origin);
  console.log("PASS independent MCP consent, S256 and single-use codes");
  await checkGuestWindows(guest, db, capture);
  // A session can change in another tab before its storage event arrives.
  // Only the synthetic cookies in this local test are transferred between contexts.
  const stale = await browser.newContext({ baseURL: origin, locale: "ru-RU" });
  try {
    await stale.route("**/*", (route) =>
      new URL(route.request().url()).origin === origin ? route.continue() : route.abort(),
    );
    await stale.addCookies(await author.context().cookies(origin));
    const old = await stale.newPage();
    old.setDefaultTimeout(8000);
    await old.goto("/log");
    await old.locator('main[data-ready="true"]').waitFor();
    await stale.addCookies(await second.context().cookies(origin));
    await old
      .getByRole("combobox", { name: "Мой статус для smoke/private#101" })
      .selectOption("shipped");
    await old.getByText("Личная запись " + reader.login, { exact: true }).waitFor();
    assert.ok(!(await old.locator("main").innerText()).includes("Личная запись " + owner.login));
    assert.equal(
      (await db.query("SELECT count(*) FROM journal WHERE status='shipped'")).rows[0].count,
      0,
    );
    const grantCount = async () =>
      (await db.query("SELECT count(*) FROM connector_grants")).rows[0].count;
    const before = await grantCount();
    for (const [target, name, label] of [
      [author, owner.login, "Выдать доступ"],
      [second, reader.login, "Выдать доступ для Claude Code"],
    ]) {
      await old.locator('main[data-ready="true"]').waitFor();
      await stale.addCookies(await target.context().cookies(origin));
      await old.getByRole("button", { name: label, exact: true }).click();
      await old.getByText("Личная запись " + name, { exact: true }).waitFor();
      assert.equal(await grantCount(), before);
      assert.equal(await old.locator("main pre").count(), 0);
    }
  } finally {
    await stale.close();
  }
  console.log(
    "PASS a stale tab cannot save an edit or issue connector access after a session change",
  );
  await checkAccounts({ author, second, guest, asAuthor, asReader, db });
  assert.deepEqual(errors, []);
}

async function capture(page, name) {
  if (process.env.ACCOUNT_SCREENSHOTS) {
    await page.screenshot({
      path: join(process.env.ACCOUNT_SCREENSHOTS, name + ".png"),
      fullPage: true,
      animations: "disabled",
      mask: [page.locator("li p.truncate")],
      maskColor: "#422824",
    });
  }
}

async function checkJournals(repo, author, second, guest) {
  const authorId = String(owner.id);
  const readerId = String(reader.id);
  // Only the owner has a private subscription snapshot. A pending run must not be public.
  const at = Date.now();
  const pending = await repo.ingest(authorId, {
    threadId: "fixture_waiting",
    missionId: mission,
    owner: "smoke",
    repo: "web-discovery-fixture",
    number: 23,
    isPr: false,
    status: "waiting",
    turns: [],
    at,
    limit: {
      readAt: at,
      primary: { usedPercent: 37, windowDurationMins: 300, resetsAt: null },
      secondary: null,
      spendControlReached: false,
      individualRemainingPercent: 63,
    },
  });
  assert.ok(pending.ok && pending.run.publishedAt === null);
  const [grant] = await repo.listGrants(authorId);
  const [otherGrant] = await repo.listGrants(readerId);
  assert.notEqual(grant.id, otherGrant.id);
  assert.equal(await repo.revokeGrant(readerId, grant.id, Date.now()), null);
  for (const [page, user, ownGrant, foreignGrant] of [
    [author, owner, grant, otherGrant],
    [second, reader, otherGrant, grant],
    [guest, null, null, grant],
  ]) {
    const res = await page.goto("/log");
    assert.equal(res.status(), 200);
    const html = await res.text();
    const text = await page.locator("main").innerText();
    for (const account of [owner, reader]) {
      const title = "Личная запись " + account.login;
      assert.equal(text.includes(title), user === account);
      assert.equal(html.includes(title), user === account);
    }
    if (user) assert.ok(text.includes(ownGrant.id));
    assert.ok(!html.includes(foreignGrant.id));
    if (!user) assert.ok(!html.includes(otherGrant.id));
    assert.equal(text.includes("Остаток личного лимита: 63%"), user === owner);
    assert.equal(html.includes("individualRemainingPercent"), user === owner);
    if (user) await capture(page, user.login + "-log");
  }
  console.log(
    "PASS private journals, limit snapshot and grants isolated from the other session and guest",
  );
}

async function checkVisibility(page, published, runId) {
  for (const path of [missionPath, "/u/" + owner.login]) {
    const response = await page.goto(path);
    assert.equal(response.status(), 200);
    const html = await response.text();
    assert.ok(!html.includes(runId) && !html.includes("individualRemainingPercent"));
    assert.equal(html.includes(report.findings), published, path);
    assert.equal(
      await page.getByText(report.findings, { exact: true }).count(),
      published ? 1 : 0,
      path,
    );
    assert.equal(
      await page.getByRole("button", { name: /Снять с публикации|Опубликовать снова/ }).count(),
      0,
    );
    if (!published)
      await page.getByText(/Пока нет опубликованных отчётов|Отчётов пока нет/).waitFor();
  }
}

async function checkAccounts({ author, second, guest, asAuthor, asReader, db }) {
  const repo = createPostgresResearch(db);
  await checkJournals(repo, author, second, guest);
  const journal = await checkAccountWindows(author, db, missionPath, mission, capture);
  await author.getByRole("link", { name: "Настроить MCP" }).click();
  await author.getByText(mission, { exact: true }).waitFor();
  assert.equal(new URL(author.url()).searchParams.get("mission"), mission);
  const request_id = randomUUID();
  const { run_id } = await asAuthor("start_research", { mission, request_id });
  assert.equal((await asAuthor("start_research", { mission, request_id })).run_id, run_id);
  const collision = await asAuthor("start_research", { mission, request_id: randomUUID() });
  assert.equal(collision.run_id, run_id);
  assert.equal(collision.already_active, true);
  const sync = async (text) => {
    await journal.getByRole("button", { name: "Обновить журнал" }).click();
    await journal.getByText(text, { exact: true }).waitFor();
  };
  await journal.clock.fastForward(41000);
  await journal.getByText("Исследование идёт", { exact: true }).waitFor();
  await asAuthor("update_research", { run_id, status: "waiting" });
  await journal.evaluate(() => window.dispatchEvent(new Event("focus")));
  await journal.getByText("Агент ждёт ответа", { exact: true }).waitFor();
  await capture(journal, "journal-waiting");
  await asReader("get_research", { run_id }, "denied");
  await asReader("update_research", { run_id, status: "interrupted" }, "denied");
  await asReader("submit_report", { run_id, report }, "denied");
  assert.equal((await asAuthor("get_research", { run_id })).status, "waiting");
  await asAuthor("update_research", { run_id, status: "in_progress" });
  await checkVisibility(guest, false, run_id);
  console.log("PASS non-owner denied reading, updating and publishing the owner's private run");

  const result = await asAuthor("submit_report", { run_id, report });
  assert.ok(result.published && !result.replay);
  await sync("Отчёт опубликован");
  assert.equal(
    await journal.getByRole("combobox", { name: "Мой статус для " + mission }).inputValue(),
    "shipped",
  );
  await capture(journal, "journal-completed");
  const repeated = await asAuthor("submit_report", { run_id, report });
  assert.ok(repeated.published && repeated.replay);
  const saved = await repo.readRun(String(owner.id), run_id);
  assert.equal(saved?.status, "completed");
  assert.equal(await repo.setPublished(String(reader.id), saved.id, false, Date.now()), "missing");
  await checkVisibility(second, true, run_id);
  await capture(second, "reader-public");
  await checkVisibility(guest, true, run_id);
  await asReader("get_research", { run_id }, "denied");
  await author.goto(missionPath);
  await author.getByRole("button", { name: "Снять с публикации" }).waitFor();
  await capture(author, "author-public");
  console.log(
    "PASS one public report after retry, visible on mission and profile, only the owner controls publication",
  );

  await author.getByRole("button", { name: "Снять с публикации" }).click();
  await author.getByRole("button", { name: "Опубликовать снова" }).waitFor();
  await journal.getByText("Отчёт скрыт", { exact: true }).waitFor();
  const replay = await asAuthor("submit_report", { run_id, report });
  assert.ok(replay.replay && !replay.published);
  assert.equal(await repo.setPublished(String(reader.id), saved.id, true, Date.now()), "missing");
  await checkVisibility(second, false, run_id);
  await capture(second, "reader-hidden");
  await checkVisibility(guest, false, run_id);
  assert.equal(
    (await db.query("SELECT count(*) AS n FROM research_runs WHERE first_published_at IS NOT NULL"))
      .rows[0].n,
    1,
  );
  console.log("PASS unpublish via UI, replay cannot republish, both public views cleared");

  // A different tab replaced the cookie. No broadcast reached this document yet.
  const origin = new URL(author.url()).origin;
  const stale = await author.context().browser().newContext({ baseURL: origin, locale: "ru-RU" });
  try {
    await stale.route("**/*", (route) =>
      new URL(route.request().url()).origin === origin ? route.continue() : route.abort(),
    );
    await stale.addCookies(await second.context().cookies(origin));
    const old = await stale.newPage();
    old.setDefaultTimeout(8000);
    await old.goto(missionPath);
    await old.locator('main[data-ready="true"]').waitFor();
    await old.locator("header").getByText(reader.login, { exact: true }).waitFor();
    await old.evaluate((findings) => {
      const check = () => {
        if (document.querySelector("main")?.textContent.includes(findings))
          sessionStorage.setItem("stale-report-visible", "yes");
      };
      new MutationObserver(check).observe(document.body, {
        subtree: true,
        childList: true,
        characterData: true,
      });
      check();
    }, report.findings);
    await stale.addCookies(await author.context().cookies(origin));
    await old.getByRole("button", { name: "Обновить задачу" }).click();
    await old.locator("header").getByText(owner.login, { exact: true }).waitFor();
    await old.getByRole("button", { name: "Опубликовать снова" }).waitFor();
    assert.equal(await old.evaluate(() => sessionStorage.getItem("stale-report-visible")), null);
  } finally {
    await stale.close();
  }
  console.log(
    "PASS a report refresh across sessions cannot show the new owner's hidden report under the old login",
  );

  await author.goto("/log");
  await author.getByRole("button", { name: "Отозвать", exact: true }).click();
  await author.getByText("Отозван", { exact: false }).waitFor();
  await asAuthor("get_research", { run_id }, "revoked");
  await journal.getByText("Отозван", { exact: false }).waitFor();
  await author.getByRole("button", { name: "Выдать доступ", exact: true }).click();
  await author.locator("main pre").waitFor();
  assert.equal(await journal.locator("main pre").count(), 0);
  await journal.getByRole("button", { name: "Отозвать", exact: true }).click();
  await author.locator("main pre").waitFor({ state: "hidden" });
  assert.equal(await author.getByRole("button", { name: "Отозвать", exact: true }).count(), 0);
  console.log(
    "PASS access changes reach the second tab without exposing tokens, revocation hides a displayed token",
  );
  await author.getByRole("button", { name: "Выйти", exact: true }).click();
  await author.getByRole("link", { name: "Войти", exact: true }).waitFor();
  await author.reload();
  await journal.getByRole("link", { name: "Войти", exact: true }).waitFor();
  assert.ok(!(await journal.locator("main").innerText()).includes("Личная запись"));
  assert.ok(!(await author.locator("main").innerText()).includes("Личная запись"));
  await journal.close();
  console.log(
    "PASS a second tab follows MCP status, publication and logout without a manual reload",
  );
  const independent = await asReader("start_research", { mission, request_id });
  assert.notEqual(independent.run_id, run_id);
  assert.equal(
    (await asReader("get_research", { run_id: independent.run_id })).status,
    "in_progress",
  );
  console.log(
    "PASS owner token revoked (401), signed out, second client can still start a separate run",
  );
  await second.goto(missionPath);
  await second.getByText("Агент потерял связь?", { exact: true }).click();
  await second.getByRole("button", { name: "Отметить прерванным" }).click();
  await second.getByText("Исследование прервано", { exact: true }).waitFor();
  await asReader("submit_report", { run_id: independent.run_id, report }, "conflict");
  const renewed = await asReader("start_research", { mission, request_id: randomUUID() });
  assert.notEqual(renewed.run_id, independent.run_id);
  assert.equal(renewed.status, "in_progress");
  console.log("PASS manual interruption rejects late publication and allows a fresh launch");
  // First request opens the run. GitHub closes the issue after the owner drops it.
  const removed = "smoke/restore#94";
  const removedPath = "/m/smoke/restore/94";
  const active = await asReader("start_research", { mission: removed, request_id: randomUUID() });
  await second.goto("/log");
  await second.getByRole("button", { name: "Убрать " + removed, exact: true }).click();
  await second.getByRole("button", { name: "Убрать из журнала", exact: true }).click();
  await second.locator('a[href="' + removedPath + '"]').waitFor({ state: "detached" });
  await second.goto(removedPath);
  await second.getByRole("heading", { name: "Задача закрыта", exact: true }).waitFor();
  const restore = (p) =>
    p.getByRole("button", { name: "Вернуть исследование в журнал", exact: true });
  await restore(second).waitFor();
  await guest.goto(removedPath);
  await guest.locator('main[data-ready="true"]').waitFor();
  // The guest clock is five minutes ahead from the scheduled-refresh test.
  // Relative timestamps must still agree with the server on hydration.
  await guest.getByText(/Обновлено только что/).waitFor();
  assert.equal(await restore(guest).count(), 0);
  assert.equal(await guest.getByRole("button", { name: "Сохранить в журнал" }).count(), 0);
  await guest.goto("/connect?mission=" + encodeURIComponent(removed));
  await guest.getByRole("link", { name: "Проверить статус" }).waitFor();
  assert.equal(await guest.getByRole("button", { name: "Скопировать задание" }).count(), 0);
  await restore(second).click();
  await second.getByText("Агент потерял связь?", { exact: true }).click();
  await second.getByRole("button", { name: "Отметить прерванным" }).click();
  await second.getByText("Исследование прервано", { exact: true }).waitFor();
  assert.equal((await asReader("get_research", { run_id: active.run_id })).status, "interrupted");
  console.log(
    "PASS the owner restores a removed run after GitHub closure and interrupts it without starting a new one",
  );
}

assert.ok(existsSync(".output/server/index.mjs"), "Run npm run build first.");
const isolated = await isolatedDatabase();
let server;
let browser;
try {
  server = await runServer(isolated);
  const { child, origin } = server;
  for (let i = 0; i < 100; i++) {
    assert.equal(child.exitCode, null, "Local production server exited");
    const response = await fetch(origin, { signal: AbortSignal.timeout(2000) }).catch(() => null);
    if (response?.ok) {
      await response.body?.cancel();
      break;
    }
    assert.ok(i < 99, "Local server did not start");
    await delay(100);
  }
  browser = await chromium.launch({
    executablePath: process.env.CHROMIUM_PATH || "/usr/bin/chromium",
  });
  await run(browser, origin, isolated.pool);
} finally {
  await browser?.close();
  if (server && server.child.exitCode === null && server.child.signalCode === null) {
    const exited = once(server.child, "exit");
    server.child.kill("SIGTERM");
    const timeout = setTimeout(() => server.child.kill("SIGKILL"), 5000);
    await exited;
    clearTimeout(timeout);
  }
  await isolated.close();
}
