import { parseArgs } from "node:util";
import { parseBetaWeek, readBetaReport } from "../src/lib/beta-report.ts";
import { createPool } from "../src/lib/db/postgres.ts";

async function main() {
  const { values } = parseArgs({
    options: { week: { type: "string" }, help: { type: "boolean", short: "h" } },
  });
  if (values.help) {
    console.log("npm run --silent report:beta -- --week YYYY-MM-DD  # понедельник, UTC");
    return;
  }
  const week = parseBetaWeek(values.week ?? "");
  const url = process.env.DATABASE_URL?.trim();
  if (!url) throw new Error("Для отчёта нужен DATABASE_URL.");
  const pool = createPool(url, 1);
  try {
    console.log(JSON.stringify(await readBetaReport(pool, week), null, 2));
  } catch {
    throw new Error("Не удалось прочитать отчёт. Проверь подключение и миграцию 007.");
  } finally {
    await pool.end();
  }
}

try {
  await main();
} catch (error) {
  console.error(error instanceof Error ? error.message : error);
  process.exitCode = 1;
}
