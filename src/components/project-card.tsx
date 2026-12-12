import { ArrowRight, Star } from "lucide-react";
import { JournalMark } from "./journal-controls";
import { ProjectIcon } from "./task-icon";
import { findStartingTask, taskId } from "@/lib/starting-tasks";
import { keepCatalogSearch } from "@/lib/catalog";
import { Link, useLocation } from "@tanstack/react-router";
import { WORLD_TAGS, type DiscoveryCard, type DiscoveryLoad } from "@/lib/discovery/types";
import {
  DISCOVERY_BADGES,
  discoveryDate,
  discoveryFreshness,
  growthLabel,
} from "@/lib/discovery/presentation";
import type { ProjectCard as Project } from "@/lib/github-live";

const ISSUE_EVIDENCE = {
  reproduction: "Есть шаги воспроизведения",
  file: "Указан файл",
  behavior: "Описаны ожидаемый и фактический результаты",
};

export function ProjectCard({
  project,
  query,
}: {
  project: Project | DiscoveryCard;
  query: string;
}) {
  const search = useLocation({ select: (location) => location.search });
  const catalog = keepCatalogSearch(search);
  const catalogQuery = { query };
  const issues = "issues" in project ? (project.issues ?? []) : [];
  return (
    <article className="min-w-0 wrap-anywhere border-b border-border">
      <Link
        to="/r/$owner/$repo"
        state={{ catalog, catalogQuery }}
        params={{ owner: project.owner, repo: project.repo }}
        className="night-row project-row"
      >
        <ProjectIcon repo={project.repo} />
        <span className="min-w-0">
          <span className="row-title">
            {project.owner}/{project.repo}
          </span>
          <span className="mt-1 block text-sm leading-relaxed text-muted">
            {project.description || project.blurb}
          </span>
          {"firstSeenAt" in project ? <DiscoveryDetails project={project} /> : null}
        </span>
        <span className="project-stars" title="Звёзды на GitHub">
          {project.stars != null && (
            <>
              <Star size={17} aria-hidden="true" />
              {project.stars.toLocaleString("ru-RU")}
            </>
          )}
        </span>
        <ArrowRight className="row-arrow" aria-hidden="true" />
      </Link>
      {issues.length ? (
        <section className="pb-5 sm:pl-20">
          <h3 className="text-xs font-medium text-muted">Открытые задачи для исследования</h3>
          <ul className="mt-2 space-y-2 text-sm">
            {issues.map((issue) => (
              <li key={issue.number}>
                <Link
                  to="/m/$owner/$repo/$number"
                  state={{ catalog, catalogQuery, fromList: true, plan: issue.evidence }}
                  params={{
                    owner: project.owner,
                    repo: project.repo,
                    number: String(issue.number),
                  }}
                  className="text-fg underline decoration-faint underline-offset-4 hover:text-accent"
                >
                  #{issue.number}{" "}
                  {findStartingTask(
                    taskId({ owner: project.owner, repo: project.repo, number: issue.number }),
                  )?.title ?? issue.title}
                  <JournalMark id={project.owner + "/" + project.repo + "#" + issue.number} />
                </Link>
                <p className="mt-1 text-xs text-faint">{ISSUE_EVIDENCE[issue.evidence]}</p>
              </li>
            ))}
          </ul>
        </section>
      ) : null}
    </article>
  );
}

export function DiscoveryStatus({ discovery }: { discovery?: DiscoveryLoad }) {
  return (
    <p className="mt-3 text-sm leading-relaxed text-muted" role="status">
      {discoveryFreshness(discovery)}
    </p>
  );
}

export function DiscoveryDetails({ project }: { project: DiscoveryCard }) {
  const growth = growthLabel(project.growth);
  return (
    <span className="mt-3 block space-y-2">
      <span className="flex flex-wrap gap-2">
        {project.tags.map((tag) => (
          <span key={tag} className="rounded bg-bg px-2 py-1 font-mono text-xs text-muted">
            {WORLD_TAGS[project.world ?? "games"].find((item) => item.id === tag)?.label ?? tag}
          </span>
        ))}
        {project.badges.map((badge) => (
          <span
            key={badge}
            className="rounded bg-accent/10 px-2 py-1 font-mono text-xs text-accent"
          >
            {DISCOVERY_BADGES[badge]}
          </span>
        ))}
      </span>
      {project.reasons.map((reason, index) => (
        <span key={index} className="block text-xs leading-relaxed text-muted">
          {reason}
        </span>
      ))}
      {growth ? <span className="block font-mono text-xs text-accent">{growth}</span> : null}
      <span className="block font-mono text-xs leading-relaxed text-faint">
        Создан {discoveryDate(project.createdAt)} · Найден {discoveryDate(project.firstSeenAt)}
      </span>
      <span className="block font-mono text-xs text-faint">
        Данные GitHub на {discoveryDate(project.observedAt)} (UTC)
        {project.language ? ` · ${project.language}` : ""}
        {project.license ? ` · ${project.license}` : ""}
      </span>
    </span>
  );
}
