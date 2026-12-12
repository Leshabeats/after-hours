import { createFileRoute } from "@tanstack/react-router";
import { usePageFilters } from "@/lib/use-filters";
import { useRefresh } from "@/lib/use-refresh";
import { RefreshButton } from "@/components/refresh-button";
import { useMemo } from "react";
import { NightShell } from "@/components/night-shell";
import { ProjectCard, DiscoveryStatus } from "@/components/project-card";
import { SearchField } from "@/components/search-field";
import { UrlIntake } from "@/components/url-intake";
import { CatalogFilters } from "@/components/catalog-filters";
import { filterDiscovery } from "@/lib/discovery/presentation";
import type { ProjectCard as Project } from "@/lib/github-live";
import { isDiscoveryWorld, type DiscoveryCard } from "@/lib/discovery/types";
import { getProjects } from "@/lib/api";
import { LANGUAGES, getCategory, parseCatalogSearch, parseCategoryId } from "@/lib/catalog";

export const Route = createFileRoute("/list")({
  validateSearch: parseCatalogSearch,
  loaderDeps: ({ search }) => ({ cat: search.cat, lang: search.lang }),
  loader: ({ deps }) =>
    getProjects({
      data: {
        category: deps.cat,
        language: deps.lang,
      },
    }),
  pendingComponent: function ListPending() {
    return (
      <NightShell>
        <p className="font-mono text-xs uppercase tracking-caps text-muted">Загружаем проекты</p>
      </NightShell>
    );
  },
  component: ListPage,
});

function matches(
  project: { repo: string; owner: string; description: string; blurb: string },
  query: string,
) {
  return (
    (project.owner + "/" + project.repo).toLowerCase().includes(query) ||
    project.description.toLowerCase().includes(query) ||
    project.blurb.toLowerCase().includes(query)
  );
}

function ListPage() {
  const search = Route.useSearch();
  const {
    value: shelf,
    pending,
    refresh,
  } = useRefresh(
    Route.useLoaderData(),
    () =>
      getProjects({
        data: { category: search.cat, language: search.lang },
      }),
    5 * 60_000,
  );
  const cat = parseCategoryId(search.cat);
  const lang = search.lang;
  const category = getCategory(cat);
  const language = LANGUAGES.find((item) => item.id === lang);
  const [{ query: q }, update] = usePageFilters("catalogQuery", { query: "" });

  const filtered = useMemo(() => {
    const query = q.trim().toLowerCase();
    const apply = <T extends { repo: string; owner: string; description: string; blurb: string }>(
      items: T[],
    ) => (query ? items.filter((project) => matches(project, query)) : items);
    const seen = new Set<string>();
    function distinct<T extends { owner: string; repo: string }>(projects: T[]) {
      return projects.filter((item) => {
        const key = (item.owner + "/" + item.repo).toLowerCase();
        if (seen.has(key)) return false;
        seen.add(key);
        return true;
      });
    }
    return {
      discovery: distinct(apply(filterDiscovery(shelf.discovery?.cards, search))),
      direction: distinct(apply(shelf.direction)),
      ecosystem: distinct(apply(shelf.ecosystem)),
      libraries: distinct(apply(shelf.libraries)),
    };
  }, [shelf, q, search]);

  return (
    <NightShell>
      <div className="flex flex-wrap items-center justify-between gap-3">
        <h1 className="project-title">Проекты</h1>
        <RefreshButton pending={pending} refresh={refresh} label="Обновить проекты" />
      </div>
      <p className="mt-3 text-muted sm:text-lg">
        Выбери проект, чтобы посмотреть открытые задачи и запросы на слияние.
      </p>
      <CatalogFilters
        to="/list"
        cat={cat}
        lang={lang}
        tag={search.tag}
        view={search.view}
        searchField={
          <SearchField label="Найти проект" value={q} onChange={(query) => update({ query })} />
        }
      />
      {language && (
        <p className="mt-4 text-sm text-muted">
          В подборке {category.label} также показаны экосистема {language.label} и библиотеки.
        </p>
      )}
      {isDiscoveryWorld(cat) ? (
        <DiscoveryStatus discovery={shelf.discovery} />
      ) : (
        !shelf.live && (
          <p className="mt-4 text-sm text-faint">Показаны сохранённые описания проектов.</p>
        )
      )}

      {shelf.discovery?.updatedAt != null ? (
        <section className="mt-6" aria-label={`Ежедневные находки ${category.label}`}>
          <h2 className="section-title">Ежедневные находки {category.label}</h2>
          {filtered.discovery.length ? (
            <div className="mt-3">
              {filtered.discovery.map((project) => (
                <ProjectCard query={q} key={`github:${project.id}`} project={project} />
              ))}
            </div>
          ) : (
            <p className="mt-4 text-sm text-muted">
              {shelf.discovery.cards.length
                ? "По выбранным фильтрам находок пока нет."
                : "В опубликованной подборке пока нет находок."}
            </p>
          )}
        </section>
      ) : null}
      <ProjectSection query={q} title="Экосистема" projects={filtered.ecosystem} />
      <ProjectSection
        query={q}
        title={
          isDiscoveryWorld(cat)
            ? `Проекты ${category.label}`
            : language
              ? `В направлении ${category.label}`
              : category.label
        }
        projects={filtered.direction}
      />
      <ProjectSection query={q} title="Библиотеки" projects={filtered.libraries} />
      {filtered.discovery.length +
        filtered.ecosystem.length +
        filtered.direction.length +
        filtered.libraries.length ===
      0 ? (
        <p className="mt-12 text-sm text-muted">
          Проектов по этому запросу нет. Попробуй другой запрос или сбрось фильтры.
        </p>
      ) : null}
      <details className="mt-8 max-w-xl">
        <summary className="w-fit cursor-pointer rounded-sm py-2 text-sm text-fg">
          Открыть задачу по ссылке
        </summary>
        <div className="mt-3">
          <UrlIntake />
        </div>
      </details>
    </NightShell>
  );
}

function ProjectSection({
  query,
  title,
  projects,
}: {
  query: string;
  title: string;
  projects: (Project | DiscoveryCard)[];
}) {
  if (projects.length === 0) return null;
  return (
    <section className="mt-6">
      <h2 className="section-title">{title}</h2>
      <div className="mt-3">
        {projects.map((project) => (
          <ProjectCard
            query={query}
            key={"id" in project ? `github:${project.id}` : `${project.owner}/${project.repo}`}
            project={project}
          />
        ))}
      </div>
    </section>
  );
}
