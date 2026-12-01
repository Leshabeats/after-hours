import { createFileRoute, Link } from "@tanstack/react-router";
import { toast } from "sonner";
import { NightShell } from "@/components/night-shell";
import { Button } from "@/components/ui/button";
import { Badge } from "@/components/ui/badge";
import { getMission } from "@/lib/api";
import { defaultAgentPrompt, mcpResearchPrompt } from "@/lib/agent-prompt";
import { briefPrompt } from "@/lib/brief-prompt";
import { repoIssuesLink } from "@/lib/repo-issues";
import { recordMissionChoice } from "@/lib/mission-choice";
import { KIND_META, MISSION_REPORTS_ANCHOR, relativeTime } from "@/lib/kinds";
import { ResearchReportSection } from "@/components/research-reports";
import { FeedbackLink } from "@/components/feedback-link";
import { listMissionReports } from "@/lib/research/api";
import { ExternalLink } from "lucide-react";

export const Route = createFileRoute("/m/$owner/$repo/$number")({
  loader: async ({ params }) => {
    const number = Number(params.number);
    if (!Number.isFinite(number) || number <= 0) {
      throw new Error("Нет такого ишью");
    }
    const [mission, reports] = await Promise.all([
      getMission({
        data: {
          owner: params.owner,
          repo: params.repo,
          number,
        },
      }),
      listMissionReports({
        data: {
          owner: params.owner,
          repo: params.repo,
          number,
        },
      }),
    ]);
    return { mission, reports };
  },
  pendingComponent: MissionPending,
  component: MissionPage,
});

function MissionPending() {
  return (
    <NightShell>
      <p className="font-mono text-xs uppercase tracking-caps text-muted">Загрузка эфира</p>
    </NightShell>
  );
}

function MissionPage() {
  const { mission, reports } = Route.useLoaderData();
  const issuesLink = repoIssuesLink(mission.owner, mission.repo);
  const meta = KIND_META[mission.kind];

  async function copyPrompt(text: string, label: string, selectedMission?: string) {
    try {
      await navigator.clipboard.writeText(text);
      void recordMissionChoice(selectedMission);
      toast(label);
    } catch {
      toast("Не удалось скопировать");
    }
  }

  return (
    <NightShell>
      <div className="flex flex-wrap gap-x-4 gap-y-2">
        <Link to="/list" className="text-xs tracking-wide text-muted hover:text-fg">
          К списку
        </Link>
        <Link
          to={issuesLink.to}
          params={issuesLink.params}
          className="text-xs tracking-wide text-muted hover:text-fg"
        >
          К списку ишью
        </Link>
      </div>

      <p className="mt-6 font-mono text-xs uppercase tracking-caps text-accent">{meta.track}</p>
      <p className="mt-3 font-mono text-xs wrap-anywhere text-muted">
        {mission.owner}/{mission.repo}{" "}
        <span className="text-faint">
          {mission.isPr ? "PR" : "#"}
          {mission.number}
        </span>
        {mission.author ? <span className="text-faint"> · {mission.author}</span> : null}
        {mission.language ? <span className="text-faint"> · {mission.language}</span> : null}
        <span className="text-faint"> · {relativeTime(mission.updatedAt)}</span>
        {mission.comments > 0 ? (
          <span className="text-faint"> · {mission.comments} комм.</span>
        ) : null}
      </p>
      <h1 className="mt-3 max-w-3xl text-2xl font-medium leading-tight wrap-anywhere sm:text-4xl">
        {mission.title}
      </h1>
      <p className="mt-4 max-w-xl text-sm text-muted">{meta.duty}</p>

      <div className="mt-5 flex flex-wrap gap-1.5">
        <Badge>{meta.label}</Badge>
        {mission.labels.map((l) => (
          <Badge key={l}>{l}</Badge>
        ))}
      </div>

      <p className="mt-8 text-sm text-muted">
        Твой агент исследует задачу. Опубликованный отчёт появится на этой странице.
      </p>
      <div className="mt-3 flex flex-col gap-3 sm:flex-row sm:flex-wrap">
        <Button
          type="button"
          size="lg"
          onClick={() =>
            copyPrompt(mcpResearchPrompt(mission.id), "Задание скопировано", mission.id)
          }
        >
          Скопировать задание
        </Button>
        <Button asChild variant="ghost" size="lg">
          <Link to="/connect" search={{ mission: mission.id }}>
            Настроить MCP
          </Link>
        </Button>
        <Button asChild variant="ghost" size="lg">
          <a href={mission.url} target="_blank" rel="noreferrer">
            GitHub
            <ExternalLink className="size-3.5" />
          </a>
        </Button>
      </div>
      <FeedbackLink screen="mission" mission={mission.id} />

      {mission.body ? (
        <section className="mt-12">
          <h2 className="font-mono text-xs uppercase tracking-caps text-muted">Тело</h2>
          <pre className="body-scroll mt-4 overflow-auto whitespace-pre-wrap rounded-lg bg-surface p-5 font-sans text-sm leading-relaxed text-fg/90 shadow-border">
            {mission.body}
          </pre>
        </section>
      ) : (
        <p className="mt-10 text-sm text-muted">{mission.excerpt}</p>
      )}

      <div id={MISSION_REPORTS_ANCHOR} className="scroll-mt-32 sm:scroll-mt-20">
        {reports.ok === "error" ? (
          <p className="mt-12 text-sm text-muted">Не удалось прочитать отчёты.</p>
        ) : (
          <ResearchReportSection
            title="Отчёты"
            empty="Пока нет опубликованных отчётов."
            reports={reports.board.reports}
            publicSpend={reports.board.publicSpend}
            viewerSpend={reports.board.viewerSpend}
            hidden={reports.board.hidden}
            showMission={false}
          />
        )}
      </div>

      <section className="mt-12 rounded-xl bg-surface p-6 shadow-border sm:p-8">
        <h2 className="font-display text-3xl italic">Разбор ночи</h2>
        <p className="mt-2 max-w-xl text-sm leading-relaxed text-muted">
          Скопируй задание для своего агента: суть, шаги и риски. Для сохранения публичного отчёта
          подключи After Hours через MCP.
        </p>
        <div className="mt-6 flex flex-col gap-3 sm:flex-row sm:flex-wrap">
          <Button
            variant="paper"
            size="lg"
            onClick={() => void copyPrompt(briefPrompt(mission), "Задание скопировано")}
          >
            Скопировать разбор
          </Button>
          <Button
            variant="ghost"
            size="lg"
            onClick={() => copyPrompt(defaultAgentPrompt(mission), "Протокол агента скопирован")}
          >
            Протокол агента
          </Button>
        </div>
      </section>
    </NightShell>
  );
}
