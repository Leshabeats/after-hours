import { createFileRoute, Link } from "@tanstack/react-router";
import { usePageFilters } from "@/lib/use-filters";
import { useAccount } from "@/lib/use-account";
import { entryKey } from "@/lib/journal/types";
import { findStartingTask } from "@/lib/starting-tasks";
import { JournalMark } from "@/components/journal-controls";
import { CatalogFilters } from "@/components/catalog-filters";
import { NightShell } from "@/components/night-shell";
import { Button } from "@/components/ui/button";
import { getFateMissions } from "@/lib/api";
import { getCategory, parseCatalogSearch, parseCategoryId } from "@/lib/catalog";

export const Route = createFileRoute("/fate")({
  validateSearch: parseCatalogSearch,
  loaderDeps: ({ search }) => search,
  loader: ({ deps }) =>
    getFateMissions({
      data: {
        category: parseCategoryId(deps.cat),
        language: deps.lang,
        tag: deps.tag,
        view: deps.view,
      },
    }),
  pendingComponent: function FatePending() {
    return (
      <NightShell>
        <p className="font-mono text-xs uppercase tracking-caps text-muted">
          Проверяем открытые задачи
        </p>
      </NightShell>
    );
  },
  component: FatePage,
});

function FatePage() {
  const { issues, start, unavailable } = Route.useLoaderData();
  const search = Route.useSearch();
  const cat = parseCategoryId(search.cat);
  const category = getCategory(cat);

  return (
    <NightShell>
      <p className="font-mono text-xs uppercase tracking-caps text-accent">Как повезёт</p>
      <h1 className="mt-2 font-display text-5xl italic leading-none sm:text-6xl">Ночь решает</h1>
      <p className="mt-4 max-w-lg text-sm leading-relaxed text-muted">
        Открытая задача для исследования · {category.label}
        {search.lang ? ` · ${search.lang}` : ""}
      </p>
      <CatalogFilters to="/fate" cat={cat} lang={search.lang} tag={search.tag} view={search.view} />
      {issues.length ? (
        <FateChoice
          key={issues.map((issue) => issue.missionId).join("|")}
          issues={issues}
          start={start}
        />
      ) : (
        <div className="mt-8 space-y-4">
          <p role="status" className="text-sm text-muted">
            {unavailable
              ? "GitHub сейчас недоступен. В каталоге сохранена последняя подборка."
              : "Для этих фильтров пока нет подходящих открытых задач."}
          </p>
          <Button asChild variant="ghost">
            <Link to="/list" search={search}>
              Перейти в каталог
            </Link>
          </Button>
        </div>
      )}
    </NightShell>
  );
}

function FateChoice({
  issues,
  start,
}: Pick<Awaited<ReturnType<typeof getFateMissions>>, "issues" | "start">) {
  const search = Route.useSearch();
  const { byId } = useAccount();
  const [{ chosen }, update] = usePageFilters("fate", { chosen: "" });
  // Random start, then visit each eligible issue before repeating.
  const rotated = [...issues.slice(start), ...issues.slice(0, start)];
  const fresh = rotated.filter((i) => !byId.has(entryKey(i.missionId)));
  const candidates = fresh.length ? fresh : rotated;
  const issue = issues.find((i) => i.missionId === chosen) ?? candidates[0];
  const brief = findStartingTask(issue.missionId);
  const next = candidates[(candidates.indexOf(issue) + 1) % candidates.length];
  function reroll() {
    update({ chosen: next.missionId });
  }

  return (
    <section className="stagger-in mt-8 min-w-0 rounded-xl border-l-2 border-accent bg-surface p-5 wrap-anywhere shadow-border sm:p-8">
      <p className="font-mono text-xs text-muted">
        {issue.owner}/{issue.repo} · #{issue.number}
        <JournalMark id={issue.missionId} />
      </p>
      <h2 className="mt-2 text-xl font-medium leading-snug sm:text-2xl">
        {brief?.title ?? issue.title}
      </h2>
      <p className="mt-3 text-sm leading-relaxed text-muted">{brief?.focus ?? issue.excerpt}</p>
      <div className="mt-6 flex flex-col gap-3 sm:flex-row">
        <Button asChild size="lg">
          <Link
            to="/m/$owner/$repo/$number"
            state={{ catalog: search, fate: { chosen: issue.missionId } }}
            params={{ owner: issue.owner, repo: issue.repo, number: String(issue.number) }}
          >
            Открыть задачу
          </Link>
        </Button>
        {next !== issue ? (
          <Button type="button" variant="ghost" size="lg" onClick={reroll}>
            Ещё раз
          </Button>
        ) : null}
      </div>
    </section>
  );
}
