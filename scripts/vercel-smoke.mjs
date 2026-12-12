import assert from "node:assert/strict";
import { randomBytes } from "node:crypto";
import { readFile } from "node:fs/promises";
import { resolve } from "node:path";
import { chromium } from "playwright-core";
import { isolatedDatabase } from "../src/lib/db/testing.ts";
import "./fixtures/offline-fetch.mjs";

// Exercise the actual Vercel build output in an isolated local process. The edge
// optimizer is intentionally absent here. Its failure must preserve the original photo.
const output = resolve(".vercel/output");
const config = JSON.parse(await readFile(output + "/config.json", "utf8"));
const lambda = JSON.parse(
  await readFile(output + "/functions/__server.func/.vc-config.json", "utf8"),
);
assert.equal(config.version, 3);
assert.deepEqual(config.images.domains, []);
assert.deepEqual(config.images.formats, ["image/webp"]);
assert.deepEqual(config.images.localPatterns, [{ pathname: "^/hero[.]jpg$", search: "" }]);
assert.equal(lambda.runtime, "nodejs22.x");
assert.deepEqual(lambda.regions, ["fra1"]);

const isolated = await isolatedDatabase();
let browser;
const origin = "http://127.0.0.1:4173";
try {
  Object.assign(process.env, {
    DATABASE_URL: isolated.connectionString,
    APP_ORIGIN: origin,
    NODE_ENV: "production",
    AUTH_SECRET: randomBytes(32).toString("hex"),
    VERCEL_ENV: "preview",
    GITHUB_CLIENT_ID: "fixture",
    GITHUB_CLIENT_SECRET: "fixture",
  });
  const { default: app } = await import("../.vercel/output/functions/__server.func/index.mjs");
  const home = await app.fetch(new Request(origin + "/"));
  assert.equal(home.status, 200);
  assert.match(home.headers.get("cache-control"), /no-store/);
  const html = await home.text();
  assert.ok(html.includes("Задачи на вечер") && html.includes("/_vercel/image?url=%2Fhero.jpg"));
  assert.ok(!html.includes('href="/api/auth/github"'));
  const log = await app.fetch(new Request(origin + "/log"));
  assert.equal(log.status, 200);
  assert.match(log.headers.get("cache-control"), /no-store/);
  assert.ok((await log.text()).includes("Журнал"));
  console.log(
    "PASS Vercel build output, runtime, region, server rendering, private responses and disabled Preview login",
  );
  browser = await chromium.launch({
    executablePath: process.env.CHROMIUM_PATH || "/usr/bin/chromium",
  });
  for (const width of [390, 1440]) {
    const page = await browser.newPage({ viewport: { width, height: 850 }, locale: "ru-RU" });
    const sizes = [];
    const errors = [];
    page.setDefaultTimeout(8000);
    page.on("pageerror", (err) => errors.push(err.message));
    await page.route("**/*", async (route) => {
      const url = new URL(route.request().url());
      if (url.origin !== origin) return route.abort();
      if (url.pathname === "/")
        return route.fulfill({ contentType: "text/html; charset=utf-8", body: html });
      if (url.pathname === "/_vercel/image") {
        sizes.push([
          url.searchParams.get("url"),
          Number(url.searchParams.get("w")),
          Number(url.searchParams.get("q")),
        ]);
        return route.fulfill({ status: 503, body: "No edge optimizer in this fixture." });
      }
      if (
        /^\/(?:assets\/[.\w+-]+|hero\.jpg|favicon\.svg|manifest\.webmanifest)$/.test(url.pathname)
      ) {
        return route.fulfill({ path: output + "/static" + url.pathname });
      }
      return route.abort();
    });
    await page.goto(origin + "/");
    await page.locator("main[data-ready=true]").waitFor();
    await page.waitForFunction(() => {
      const img = document.querySelector(".hero-shot");
      return img?.complete && img.naturalWidth > 0 && img.currentSrc.endsWith("/hero.jpg");
    });
    assert.deepEqual(errors, []);
    assert.ok(sizes.length > 0);
    for (const [url, w, q] of sizes) {
      assert.equal(url, "/hero.jpg");
      assert.ok(config.images.sizes.includes(w) && config.images.qualities.includes(q));
      assert.equal(w, width === 390 ? 720 : 1792);
    }
    await page.close();
  }
  console.log(
    "PASS desktop and mobile request configured image sizes and fall back to the local original on a 503",
  );
} finally {
  await browser?.close();
  await isolated.close();
}
