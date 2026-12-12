import { waitUntil } from "@vercel/functions";
import { singleFlight } from "../single-flight.ts";
import { FRESH_RETRY_MS, type GithubCard } from "./github-watch.ts";
import type { ResearchRepo } from "./store.ts";

type Check = Pick<GithubCard, "checkedAt">;
type Row = { id: string; github: { source: Check | null; links: Check[] } };
type RefreshRepo = Pick<ResearchRepo, "refreshGithub">;
const pending = new WeakMap<RefreshRepo, ReturnType<typeof singleFlight<boolean>>>();

// No board (especially hidden reports or spend) is shared between viewers.
// Only the work of checking the same GitHub references may overlap.
export async function refreshBoard<T extends { reports: Row[]; hidden: Row[] }>(
  repo: RefreshRepo,
  load: () => Promise<T>,
  deadlineMs = 900,
) {
  const first = await load();
  const now = Date.now();
  // Even the shortest retry interval has not expired. A completed report's
  // references are immutable, so we can skip binding and reading them again.
  const due = [...first.reports, ...first.hidden].filter(({ github }) =>
    [github.source, ...github.links].some(
      (card) => card?.checkedAt == null || now - card.checkedAt >= FRESH_RETRY_MS,
    ),
  );
  if (!due.length) return first;
  const ids = due.map((row) => row.id).sort();
  let run = pending.get(repo);
  if (!run) {
    run = singleFlight<boolean>();
    pending.set(repo, run);
  }
  const work = run(JSON.stringify(ids), async () => {
    try {
      await repo.refreshGithub(ids);
      return true;
    } catch {
      return false;
    }
  });
  let timer: ReturnType<typeof setTimeout> | undefined;
  try {
    const finished = await Promise.race([
      work,
      new Promise<null>((resolve) => {
        timer = setTimeout(() => resolve(null), deadlineMs);
      }),
    ]);
    if (finished === null) waitUntil(work);
    // Visibility or ownership may have changed while GitHub was responding.
    return await load();
  } finally {
    clearTimeout(timer);
  }
}
