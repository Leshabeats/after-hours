import { JournalMark } from "./journal-controls";
import { Link, type HistoryState } from "@tanstack/react-router";
import { ArrowRight, CircleDot, GitPullRequest } from "lucide-react";
import { KIND_META, relativeTime, type Mission } from "@/lib/kinds";
import { findStartingTask } from "@/lib/starting-tasks";
import { cn } from "@/lib/utils";

export function MissionCard({
  mission,
  className,
  project,
}: {
  mission: Mission;
  className?: string;
  project?: HistoryState["project"];
}) {
  const meta = KIND_META[mission.kind];
  const task = findStartingTask(mission.id);
  const updated = relativeTime(mission.updatedAt, mission.checkedAt);
  const Icon = mission.isPr ? GitPullRequest : CircleDot;
  return (
    <Link
      to="/m/$owner/$repo/$number"
      state={({ catalog, catalogQuery }) => ({ catalog, catalogQuery, project, fromProject: true })}
      params={{ owner: mission.owner, repo: mission.repo, number: String(mission.number) }}
      className={cn("night-row grid-cols-[auto_minmax(0,1fr)_auto]", className)}
    >
      <span className={cn("night-tile", mission.isPr ? "violet" : "cyan")}>
        <Icon aria-hidden="true" strokeWidth={1.6} />
      </span>
      <span className="min-w-0">
        <span className="row-title">{task?.title ?? mission.title}</span>
        <span className="row-caption">
          #{mission.number} · {meta.track}
          {updated && " · " + updated}
          {mission.assigned ? " · Есть исполнитель" : ""}
          <JournalMark id={mission.id} />
        </span>
        {mission.excerpt && (
          <span className="mt-1.5 line-clamp-2 text-sm leading-relaxed text-muted">
            {task?.focus ?? mission.excerpt}
          </span>
        )}
        {mission.labels.length > 0 && (
          <span className="block mt-1.5 text-xs text-faint">
            {mission.labels.slice(0, 3).join(" · ")}
          </span>
        )}
      </span>
      <ArrowRight aria-hidden="true" className="row-arrow" />
    </Link>
  );
}
