import {
  Cpu,
  FileCode2,
  FolderTree,
  Search,
  SquareTerminal,
  Monitor,
  type LucideIcon,
} from "lucide-react";
import type { StartingTask } from "@/lib/starting-tasks";

const icons: Record<StartingTask["icon"], [LucideIcon, string]> = {
  folders: [FolderTree, "amber"],
  search: [Search, "blue"],
  terminal: [SquareTerminal, "violet"],
  file: [FileCode2, "coral"],
  chip: [Cpu, "coral"],
  display: [Monitor, "cyan"],
};

export function TaskIcon({ task }: { task: StartingTask }) {
  const [Icon, tone] = icons[task.icon];
  return (
    <span className={"night-tile " + tone} aria-hidden="true">
      <Icon strokeWidth={1.75} />
    </span>
  );
}

const colors = ["coral", "violet", "cyan", "blue", "amber"];
export function ProjectIcon({ repo }: { repo: string }) {
  const color = colors[Array.from(repo).reduce((n, c) => n + c.charCodeAt(0), 0) % colors.length];
  const mark =
    repo === "csswg-drafts" ? "CSS" : repo.slice(0, repo.length > 4 ? 2 : 4).toUpperCase();
  return (
    <span aria-hidden="true" className={"night-tile monogram " + color}>
      {mark}
    </span>
  );
}
