import { repoSearchQualifier } from "@/lib/github-slug";
import { createFileRoute, Link, notFound } from "@tanstack/react-router";
import { usePageFilters, useNavigationState } from "@/lib/use-filters";
import { useMemo } from "react";
import { ArrowLeft, ExternalLink, Star } from "lucide-react";
import { NightShell } from "@/components/night-shell";
import { ProjectIcon } from "@/components/task-icon";
import { SearchField } from "@/components/search-field";
import { RefreshButton } from "@/components/refresh-button";
import { useRefresh } from "@/lib/use-refresh";
import { MissionCard } from "@/components/mission-card";
import { FilterChip } from "@/components/filter-chip";
import { findStartingTask } from "@/lib/starting-tasks";
import { getRepoMissions } from "@/lib/api";
import { emptySliceMessage, freshSliceCaption } from "@/lib/issue-slice";
import { KIND_META, KINDS, type Kind, type Mission } from "@/lib/kinds";

export const Route = createFileRoute("/r/$owner/$repo")({
  loader: ({ params }) => {
    if (!repoSearchQualifier(params.owner, params.repo)) throw notFound();
    return getRepoMissions({ data: params });
  },
  pendingComponent: function RepoPending() {
    return (
      <NightShell>
        <p className="font-mono text-xs uppercase tracking-caps text-muted">
          Загружаем задачи проекта
        </p>
      </NightShell>
    );
  },
  component: RepoPage,
});

function RepoPage() {
  const { owner, repo } = Route.useParams();
  const { catalog, catalogQuery } = useNavigationState();
  const { value, pending, refresh } = useRefresh(
    Route.useLoaderData(),
    (manual) => getRepoMissions({ data: { owner, repo, refresh: manual } }),
    5 * 60_000,
  );
  const { issues, pullRequests, issueTotal, prTotal, filterSkipped, live, profile } = value;
  const [{ kind, query }, update] = usePageFilters("project", { kind: "all", query: "" });
  const why = profile.blurb && profile.blurb !== profile.description ? profile.blurb : "";

  return (
    <NightShell>
      <Link to="/list" search={catalog} state={{ catalogQuery }} className="night-link">
        <ArrowLeft size={17} />К проектам
      </Link>
      <div className="mission-head mb-5">
        <ProjectIcon repo={repo} />
        <div className="min-w-0">
          <p className="font-mono text-sm text-muted wrap-anywhere">{owner}</p>
          <h1 className="project-title">{repo}</h1>
        </div>
      </div>
      <div className="max-w-3xl leading-relaxed wrap-anywhere">
        {profile.description && <p>{profile.description}</p>}
        {why && <p className="mt-1 text-sm text-muted">{why}</p>}
        <div className="mt-4 flex flex-wrap items-center gap-5 text-sm">
          <a href={profile.url} target="_blank" rel="noreferrer" className="night-link">
            <ExternalLink size={16} />
            GitHub
          </a>
          {profile.stars != null && (
            <span className="inline-flex items-center gap-2">
              <Star size={16} />
              {profile.stars.toLocaleString("ru-RU")}
            </span>
          )}
        </div>
        {live && (issueTotal === null || prTotal === null) && (
          <p className="mt-4 text-sm text-muted">
            Часть данных GitHub недоступна. Обнови список позже.
          </p>
        )}
        {(!live || filterSkipped) && (
          <p className="mt-4 text-sm text-muted">
            {!live && "GitHub не ответил. Сохранённые примеры могут быть устаревшими."}
            {filterSkipped && " Не удалось проверить, какие задачи уже исправлены в принятых PR."}
          </p>
        )}
      </div>
      <div className="mt-7 flex flex-wrap gap-4 items-center justify-between">
        <div className="flex items-center flex-wrap gap-x-5">
          <h2 className="section-title">Задачи проекта</h2>
          <RefreshButton label="Обновить задачи проекта" pending={pending} refresh={refresh} />
        </div>
        <SearchField
          label="Название, номер или метка"
          value={query}
          onChange={(query) => update({ query })}
        />
      </div>
      <div className="mt-4 flex flex-wrap gap-1 border-y border-border py-3">
        <FilterChip type="button" active={kind === "all"} onClick={() => update({ kind: "all" })}>
          Все
        </FilterChip>
        {KINDS.filter((id) => [...issues, ...pullRequests].some((m) => m.kind === id)).map((id) => (
          <FilterChip
            key={id}
            type="button"
            active={kind === id}
            onClick={() => update({ kind: id })}
            title={KIND_META[id].track}
          >
            {KIND_META[id].label}
          </FilterChip>
        ))}
      </div>
      <WorkSection
        title="Ишью"
        missions={issues}
        total={issueTotal}
        kind={kind}
        query={query}
        noOpenMessage="Открытых ишью нет."
      />
      <WorkSection
        title="Pull request"
        missions={pullRequests}
        total={prTotal}
        kind={kind}
        query={query}
        noOpenMessage="Открытых pull request нет."
      />
    </NightShell>
  );
}

function WorkSection({
  title,
  missions,
  total,
  kind,
  query,
  noOpenMessage,
}: {
  title: string;
  missions: Mission[];
  total: number | null;
  kind: Kind | "all";
  query: string;
  noOpenMessage: string;
}) {
  const shown = useMemo(
    () =>
      missions.filter(
        (m) =>
          (kind === "all" || m.kind === kind) &&
          [m.title, "#" + m.number, ...m.labels, findStartingTask(m.id)?.title]
            .join(" ")
            .toLowerCase()
            .includes(query.trim().toLowerCase()),
      ),
    [missions, kind, query],
  );
  const caption = freshSliceCaption(missions.length, total);

  return (
    <section className="mt-10">
      <h2 className="font-mono text-xs uppercase tracking-caps text-muted">{title}</h2>
      {caption ? <p className="mt-2 text-sm text-muted">{caption}</p> : null}
      {shown.length === 0 ? (
        <p className="mt-4 text-sm text-muted">
          {query.trim() && missions.length
            ? "Совпадений в этой подборке нет."
            : emptySliceMessage(missions.length, total, kind !== "all", noOpenMessage)}
        </p>
      ) : (
        <div className="mt-4">
          {shown.map((mission) => (
            <MissionCard key={mission.id} mission={mission} project={{ kind, query }} />
          ))}
        </div>
      )}
    </section>
  );
}
