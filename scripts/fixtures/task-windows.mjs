import assert from "node:assert/strict";
import { writeFile } from "node:fs/promises";
import { createPostgresDiscovery } from "../../src/lib/discovery/store.ts";
import { startingTasks } from "../../src/lib/starting-tasks.ts";
import { createPostgresJournal } from "../../src/lib/journal/store.ts";

const task = "smoke/web-discovery-fixture#23";
const path = "/m/smoke/web-discovery-fixture/23";
const secondPath = "/m/smoke/claude/9";
const logId = "after-hours-log";
const title = "Permission test fails for cross-origin frames";

async function visit(page, url) {
  const res = await page.goto(url);
  assert.equal(res.status(), 200, url);
  assert.match(res.headers()["cache-control"] ?? "", /no-store/);
  await page.locator('main[data-ready="true"]').waitFor();
  assert.equal(await page.locator("vite-error-overlay").count(), 0);
}
const button = (page, name) => page.getByRole("button", { name, exact: true });
const status = (page, id = task) => page.getByRole("combobox", { name: "Мой статус для " + id });
// Hold cross-tab notifications until both requests have been dispatched, to
// exercise contention even when a fast notification would replace the button.
async function simultaneousTake(a, b) {
  const pages = [a, b];
  await Promise.all(
    pages.map((p) =>
      p.evaluate(() => {
        window.holdInvalidation = (e) => e.stopImmediatePropagation();
        window.addEventListener("storage", window.holdInvalidation, true);
      }),
    ),
  );
  try {
    // Dispatch in the same JS turn in each document. Both controls are actionable before releasing the barrier.
    await Promise.all(
      pages.map((page) => button(page, "Сохранить в журнал").click({ trial: true })),
    );
    await Promise.all(
      pages.map((page) => button(page, "Сохранить в журнал").evaluate((el) => el.click())),
    );
    await Promise.all(pages.map((page) => expectStatus(page, "taken")));
  } finally {
    await Promise.all(
      pages.map((page) =>
        page.evaluate(() => {
          window.removeEventListener("storage", window.holdInvalidation, true);
          delete window.holdInvalidation;
        }),
      ),
    );
  }
}
async function expectStatus(page, value, id = task) {
  await page.waitForFunction(
    ({ id, value }) =>
      Array.from(document.querySelectorAll("main select")).some(
        (el) =>
          el.getAttribute("aria-label") === "Мой статус для " + id &&
          el.value === value &&
          !el.disabled,
      ),
    { id, value },
  );
}
async function layout(page, capture, name, widths = [1440, 820, 390, 320]) {
  await page.evaluate(() => document.fonts.ready);
  for (const width of widths) {
    await page.setViewportSize({ width, height: width > 820 ? 960 : 844 });
    const box = await page.evaluate(() => ({
      width: document.documentElement.scrollWidth,
      inner: innerWidth,
    }));
    assert.ok(box.width <= box.inner, name + " overflow " + JSON.stringify(box));
    if (width !== 820) await capture(page, name + "-" + width);
  }
  await page.setViewportSize({ width: 1152, height: 880 });
}

async function publish(db, world, additional = false, includeClosing = false) {
  const store = createPostgresDiscovery(db, world);
  const now = Date.now();
  const lease = await store.acquire(now, 60000);
  assert.ok(lease);
  function card(id, owner, repo, number, name, language, evidence = "file") {
    return {
      id: String(id),
      owner,
      repo,
      world,
      description: "Test project",
      blurb: "",
      logoUrl: "",
      url: "https://github.com/" + owner + "/" + repo,
      language,
      stars: 25,
      live: false,
      isPublic: true,
      license: "MIT",
      issues: [
        { number, title: name, excerpt: "Offline test only", checkedAt: now - 10, evidence },
      ],
      badges: [],
      tags: [],
      reasons: [],
      createdAt: 1,
      observedAt: now,
      firstSeenAt: now,
      growth: null,
    };
  }
  const cards = startingTasks.slice(0, 6).flatMap((t, i) => {
    if (t.world !== { web: "Web", games: "GameDev", linux: "Linux" }[world]) return [];
    return [
      card(
        i + 1,
        t.owner,
        t.repo,
        t.number,
        t.title,
        ["Rust", "JavaScript", "Rust", "TypeScript", "C", "C++"][i],
      ),
    ];
  });
  if (world === "web") {
    cards.push(card(109, "smoke", "web-discovery-fixture", 23, title, "HTML", "reproduction"));
    if (includeClosing)
      cards.push(card(605, "smoke", "claude", 9, "Claude Code smoke issue", "TypeScript"));
    if (additional)
      cards.push(card(221, "smoke", "fresh", 11, "Fix a broken link in docs/guide.md", "HTML"));
    cards.push({
      ...card(222, "smoke", "private", 44, "Legacy entry should stay hidden", "HTML"),
      isPublic: undefined,
    });
    cards.push(card(223, "smoke", "noise", 21, "[tracking] Release roadmap for next year", "HTML"));
  }
  await store.publish(lease, now, { version: 1, issuesIndexed: true, generatedAt: now, cards });
}

async function guestJourney(page, db, capture) {
  for (const world of ["web", "linux", "games"]) await publish(db, world);
  await visit(page, "/");
  await page.getByRole("heading", { name: "Задачи на вечер" }).waitFor();
  assert.equal(await page.locator(".task-row").count(), 6);
  assert.equal(await button(page, "Все 7").count(), 1);
  if (process.env.MEASURE_HOME) {
    await page.evaluate(() => document.fonts.ready);
    const metrics = await page.evaluate(() => {
      const assets = [
        ...performance.getEntriesByType("navigation"),
        ...performance.getEntriesByType("resource"),
      ];
      const groups = {};
      for (const asset of assets) {
        const url = new URL(asset.name);
        if (url.origin !== location.origin) continue;
        const type = url.pathname === "/" ? "html" : url.pathname.split(".").at(-1);
        const row = (groups[type] ??= { count: 0, encoded: 0, decoded: 0 });
        row.count++;
        row.encoded += asset.encodedBodySize;
        row.decoded += asset.decodedBodySize;
      }
      return groups;
    });
    await writeFile(process.env.MEASURE_HOME, JSON.stringify(metrics, null, 2) + "\n");
  }
  await layout(page, capture, "home");
  await page.getByRole("link", { name: "Выбрать задачу" }).click();
  await button(page, "Показать ещё 1").click();
  assert.equal(await page.locator(".task-row").count(), 7);
  await button(page, "Web").click();
  const search = page.getByRole("searchbox", { name: "Найти задачу" });
  await search.fill("smoke/fresh");
  await button(page, "Сбросить фильтры").waitFor();
  const auto = await page.context().newPage();
  await auto.clock.install();
  await visit(auto, "/");
  await button(auto, "Все 7").waitFor();
  await publish(db, "web", true);
  await auto.clock.fastForward(301000);
  await button(auto, "Все 8").waitFor();
  await auto.close();
  await button(page, "Обновить подборку").click();
  await page.getByText("Fix a broken link in docs/guide.md").waitFor();
  assert.equal(await search.inputValue(), "smoke/fresh");
  await search.fill("permission");
  await page.locator(".task-row").click();
  await page.getByRole("heading", { name: title }).waitFor();
  await page.getByText(/Проверь шаги из issue/).waitFor();
  await layout(page, capture, "mission");
  await page.getByRole("link", { name: "К задачам", exact: true }).click();
  await page.locator(".task-row").waitFor();
  assert.equal(await search.inputValue(), "permission");
  assert.equal(await button(page, "Web").getAttribute("aria-pressed"), "true");
  await page.setViewportSize({ width: 390, height: 844 });
  await page.locator(".task-row").click();
  await page.getByRole("heading", { name: title }).waitFor();
  await page.goBack();
  await search.waitFor();
  assert.equal(await search.inputValue(), "permission");
  assert.equal(await button(page, "Web").getAttribute("aria-pressed"), "true");
  assert.equal(await page.locator(".task-row").count(), 1);
  await visit(page, "/list?cat=web");
  await page.getByRole("searchbox", { name: "Найти проект" }).fill("web-discovery-fixture");
  await button(page, "Обновить проекты").click();
  await page.getByRole("button", { name: "Обновить проекты", disabled: false }).waitFor();
  const direct = page.locator('a[href="' + path + '"]');
  await direct.click();
  await page.getByRole("link", { name: "К проектам", exact: true }).click();
  await direct.waitFor();
  assert.equal(
    await page.getByRole("searchbox", { name: "Найти проект" }).inputValue(),
    "web-discovery-fixture",
  );
  await page.locator('a[href="/r/smoke/web-discovery-fixture"]').click();
  await page.getByRole("heading", { name: "Задачи проекта" }).waitFor();
  assert.equal(await page.locator('a[href="' + path + '"]').count(), 1);
  assert.equal(await page.locator('a[href="/m/smoke/web-discovery-fixture/24"]').count(), 1);
  assert.equal(await page.locator('a[href="/m/smoke/web-discovery-fixture/26"]').count(), 0);
  await layout(page, capture, "project", [1440, 390, 320]);
  const issueSearch = page.getByRole("searchbox", { name: "Название, номер или метка" });
  await issueSearch.fill("#23");
  await page.locator('a[href="' + path + '"]').click();
  await page.getByRole("link", { name: "К задачам проекта" }).click();
  await issueSearch.waitFor();
  assert.equal(await issueSearch.inputValue(), "#23");
  await page.getByRole("link", { name: "К проектам" }).click();
  const repoSearch = page.getByRole("searchbox", { name: "Найти проект" });
  await repoSearch.waitFor();
  assert.equal(await repoSearch.inputValue(), "web-discovery-fixture");
  assert.equal(new URL(page.url()).searchParams.get("cat"), "web");
  await visit(page, "/fate?cat=web");
  const chosen = page.getByRole("link", { name: "Открыть задачу" });
  const round = [];
  for (let i = 0; i < 3; i++) {
    round.push(await chosen.getAttribute("href"));
    await button(page, "Ещё раз").click();
  }
  assert.equal(new Set(round).size, 3);
  assert.equal(await chosen.getAttribute("href"), round[0]);
  await chosen.click();
  await page.getByRole("link", { name: "К случайному выбору" }).click();
  await chosen.waitFor();
  assert.equal(await chosen.getAttribute("href"), round[0]);
  assert.equal(new URL(page.url()).searchParams.get("cat"), "web");
  await visit(page, "/");
  await button(page, "Свой issue").click();
  const input = page.getByLabel("Ссылка на issue", { exact: true });
  await input.fill("someone/project#0");
  await button(page, "Открыть").click();
  await page.getByText(/Нужен URL GitHub/).waitFor();
  await input.fill("smoke/gone#91");
  await button(page, "Открыть").click();
  await page.getByRole("heading", { name: "Задача недоступна" }).waitFor();
  assert.equal(await button(page, "Скопировать задание").count(), 0);
  assert.equal(await button(page, "Сохранить в журнал").count(), 0);
  assert.equal(await page.getByRole("heading", { name: "Что проверить" }).count(), 0);
  await visit(page, path);
  console.log(
    "PASS direct catalog link, random choice without early repeats, own URL validation and missing GitHub issue",
  );
  console.log(
    "PASS scheduled refresh, browser Back, all in-app return paths retain filters and query",
  );
  console.log(
    "PASS fresh snapshots, manual refresh retains filters, home → issue and catalog → project → issue, responsive widths",
  );
}

export async function checkGuestWindows(page, db, capture) {
  await guestJourney(page, db, capture);
  await publish(db, "web", true, true);
  const sibling = await page.context().newPage();
  await visit(sibling, secondPath);
  const take = (p) => button(p, "Сохранить в журнал").click();
  await Promise.all([take(page), take(sibling)]);
  await expectStatus(page, "taken");
  await expectStatus(sibling, "taken", "smoke/claude#9");
  const entries = () =>
    page.evaluate((key) => JSON.parse(localStorage.getItem(key)).state.entries, logId);
  assert.equal((await entries()).length, 2);
  await button(sibling, "Обновить задачу").click();
  await sibling.getByRole("heading", { name: "Задача закрыта" }).waitFor();
  assert.equal(await button(sibling, "Скопировать задание").count(), 0);
  assert.equal(await sibling.getByRole("heading", { name: "Что проверить" }).count(), 0);
  await expectStatus(sibling, "taken", "smoke/claude#9");
  await visit(sibling, "/");
  const search = sibling.getByRole("searchbox", { name: "Найти задачу" });
  await search.fill("smoke/claude");
  await button(sibling, "Сбросить фильтры").waitFor();
  await search.fill("smoke/web");
  assert.equal(await sibling.locator(".task-row").count(), 1);
  await sibling.getByRole("checkbox", { name: "Не в журнале" }).check();
  await button(sibling, "Сбросить фильтры").waitFor();
  await visit(sibling, "/log");
  await status(page).selectOption("shipping");
  await expectStatus(sibling, "shipping");
  await button(sibling, "В работе 1").click();
  await sibling.getByRole("searchbox", { name: "Найти в журнале" }).fill("#23");
  const rows = sibling.getByRole("list", { name: "Мои задачи" }).getByRole("listitem");
  assert.equal(await rows.count(), 1);
  await sibling.getByText(title, { exact: true }).click();
  await sibling.getByRole("link", { name: "К журналу" }).waitFor();
  assert.equal(await sibling.evaluate(() => JSON.stringify(history.state).includes("#23")), false);
  await sibling.getByRole("link", { name: "К журналу" }).click();
  await rows.waitFor();
  assert.equal(
    await sibling.getByRole("searchbox", { name: "Найти в журнале" }).inputValue(),
    "#23",
  );
  await sibling.getByText(title, { exact: true }).click();
  await sibling.getByRole("link", { name: "К журналу" }).waitFor();
  await sibling.goBack();
  await rows.waitFor();
  assert.equal(
    await sibling.getByRole("searchbox", { name: "Найти в журнале" }).inputValue(),
    "#23",
  );
  await button(sibling, "Убрать " + task).click();
  await button(sibling, "Убрать из журнала").click();
  await button(page, "Сохранить в журнал").waitFor();
  assert.equal((await entries()).length, 1);
  await visit(sibling, path);
  for (const p of [page, sibling])
    await p.evaluate(() => Object.defineProperty(navigator, "locks", { value: undefined }));
  await simultaneousTake(page, sibling);
  assert.equal((await entries()).filter((e) => e.id === task).length, 1);
  await sibling.close();
  const legacy = { id: "partially-written record", futureField: "keep me" };
  await page.evaluate(
    ({ key, legacy }) =>
      localStorage.setItem(key, JSON.stringify({ version: 0, state: { entries: [legacy] } })),
    { key: logId, legacy },
  );
  await visit(page, path);
  const copy = button(page, "Скопировать задание");
  await page.evaluate(() =>
    Object.defineProperty(navigator, "clipboard", {
      configurable: true,
      value: {
        writeText: async () => {
          throw Error("Denied");
        },
      },
    }),
  );
  await copy.click();
  const manual = await page
    .getByRole("textbox", { name: "Задание для ручного копирования" })
    .inputValue();
  assert.ok(manual.includes(task) && manual.includes("шаги из issue"));
  assert.deepEqual(await entries(), [legacy]);
  await page.evaluate(() =>
    Object.defineProperty(navigator, "clipboard", {
      configurable: true,
      value: {
        writeText: async (text) => {
          window.copied = text;
        },
      },
    }),
  );
  await copy.click();
  await expectStatus(page, "taken");
  assert.equal(await page.evaluate(() => window.copied), manual);
  await copy.click();
  assert.equal((await entries()).filter((e) => e.id === task).length, 1);
  assert.deepEqual((await entries())[1], legacy);
  await page.getByRole("link", { name: "Настроить MCP" }).click();
  await page.getByText(manual, { exact: true }).waitFor();
  await page.evaluate((key) => localStorage.removeItem(key), logId);
  await visit(page, "/log");
  assert.equal(await page.locator("main select").count(), 0);
  console.log(
    "PASS identical MCP assignment, clipboard denial fallback, save on success only, unknown rows preserved",
  );
  console.log(
    "PASS anonymous concurrent edits and deduplication across two tabs, IndexedDB fallback, closed issue no longer starts",
  );
}

export async function checkAccountWindows(author, db, missionPath, mission, capture) {
  const journal = await author.context().newPage();
  await journal.clock.install();
  await Promise.all([author, journal].map((page) => visit(page, missionPath)));
  await simultaneousTake(author, journal);
  const repo = createPostgresJournal(db);
  const persisted = async () => (await repo.list("101")).filter((entry) => entry.id === mission);
  assert.equal((await persisted()).length, 1);
  await visit(journal, "/log");
  await status(author).selectOption("shipping");
  await expectStatus(journal, "shipping");
  await status(journal).selectOption("taken");
  await expectStatus(author, "taken");
  // Change the row on the server, as if a second client just wrote. The stale
  // page must see the new value and must not replace it with its proposed edit.
  const [entry] = await persisted();
  assert.ok(await repo.setStatus("101", mission, "shipped", entry.revision));
  await status(author).selectOption("shipping");
  await author.getByText(/Задача изменилась в другом окне/).waitFor();
  await expectStatus(author, "shipped");
  assert.equal((await persisted())[0].status, "shipped");
  await status(author).selectOption("taken");
  await expectStatus(journal, "taken");
  await layout(journal, capture, "journal", [1440, 820, 390, 320]);
  assert.equal((await persisted()).length, 1);
  console.log(
    "PASS one account in two tabs, status changes in both directions, stale updates rejected",
  );
  return journal;
}
