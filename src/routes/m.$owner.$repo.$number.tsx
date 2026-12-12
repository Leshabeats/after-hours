import { repoSearchQualifier } from "@/lib/github-slug";
import { useNavigationState } from "@/lib/use-filters";
import { createFileRoute, Link, notFound } from "@tanstack/react-router";
import { toast } from "sonner";
import { LocalTime } from "@/components/local-time";
import { JournalControls } from "@/components/journal-controls";
import { useAccount, useReportBoard } from "@/lib/use-account";
import { entryKey } from "@/lib/journal/types";
import { NightShell } from "@/components/night-shell";
import { Button } from "@/components/ui/button";
import { Badge } from "@/components/ui/badge";
import { getMission } from "@/lib/api";
import { defaultAgentPrompt, mcpResearchPrompt } from "@/lib/agent-prompt";
import { briefPrompt } from "@/lib/brief-prompt";
import { repoIssuesLink } from "@/lib/repo-issues";
import { recordMissionChoice } from "@/lib/mission-choice";
import {
  type Mission,
  validIssueNumber,
  excerptOf,
  KIND_META,
  MISSION_REPORTS_ANCHOR,
  relativeTime,
  blocksResearch,
} from "@/lib/kinds";
import { ResearchReportSection } from "@/components/research-reports";
import { FeedbackLink } from "@/components/feedback-link";
import { listMissionReports } from "@/lib/research/api";
import { RefreshButton } from "@/components/refresh-button";
import { useRefresh } from "@/lib/use-refresh";
import { researchPlan, findStartingTask, plans } from "@/lib/starting-tasks";
import { TaskIcon, ProjectIcon } from "@/components/task-icon";
import { useState } from "react";
import {
  ArrowLeft,
  CircleAlert,
  Clock3,
  Copy,
  ExternalLink,
  SlidersHorizontal,
  ChevronDown,
} from "lucide-react";

export const Route = createFileRoute("/m/$owner/$repo/$number")({
  loader: async ({ params }) => {
    const number = Number(params.number);
    if (
      !repoSearchQualifier(params.owner, params.repo) ||
      String(number) !== params.number ||
      !validIssueNumber(number)
    ) {
      throw notFound();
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
  remountDeps: ({ params }) => params,
  pendingComponent: MissionPending,
  component: MissionPage,
});

function MissionPending() {
  return (
    <NightShell>
      <p className="font-mono text-xs uppercase tracking-caps text-muted">Загружаем задачу</p>
    </NightShell>
  );
}

function githubStatus(mission: Mission) {
  if (mission.githubState === "missing") return "Задача недоступна";
  if (mission.githubState === "merged") return "PR принят";
  if (mission.githubState === "closed") return mission.isPr ? "PR закрыт" : "Задача закрыта";
  if (mission.locked) return "Обсуждение заблокировано";
  if (!mission.live) return "Статус GitHub недоступен";
  if (mission.assigned) return "Есть исполнитель";
  return mission.isPr ? "Открытый PR" : "Открыта на GitHub";
}

function MissionPage() {
  const initial = Route.useLoaderData();
  const { value, pending, refresh } = useRefresh(
    initial,
    async (manual) => {
      const { owner, repo, number } = initial.mission;
      const data = { owner, repo, number };
      const [mission, reports] = await Promise.all([
        getMission({ data: { ...data, refresh: manual } }),
        listMissionReports({ data }),
      ]);
      return { mission, reports };
    },
    2 * 60_000,
  );
  const { mission, reports } = value;
  const { catalog, catalogQuery, project, evening, fromProject, fromList, plan, journal, fate } =
    useNavigationState();
  const issuesLink = repoIssuesLink(mission.owner, mission.repo);
  const { byId, take } = useAccount();
  const board = useReportBoard(reports);
  const resumeAt = board?.resumeAt;
  const entry = byId.get(entryKey(mission.id));
  const meta = KIND_META[mission.kind];
  const task = findStartingTask(mission.id);
  const reason =
    mission.reason ?? (!mission.live && plan && Object.hasOwn(plans, plan) ? plan : undefined);
  const brief = researchPlan(mission.id, reason);
  const status = githubStatus(mission);
  const missing = mission.githubState === "missing";
  const closed = blocksResearch(mission);
  const updated = relativeTime(mission.updatedAt, mission.checkedAt);
  const canSave = !closed && mission.live;
  const [copying, setCopying] = useState(false);
  const [manual, setManual] = useState("");

  async function copyPrompt(text: string, label: string, selectedMission?: string) {
    if (copying) return;
    setCopying(true);
    try {
      await navigator.clipboard.writeText(text);
      void recordMissionChoice(selectedMission);
      setManual("");
      toast(label);
      if (selectedMission && !entry && canSave) await take(mission, resumeAt);
    } catch {
      setManual(text);
      toast("Выдели текст и скопируй вручную");
    } finally {
      setCopying(false);
    }
  }

  return (
    <NightShell>
      <div className="flex items-center justify-between gap-3 flex-wrap">
        {journal ? (
          <Link to="/log" search={{ auth: undefined }} state={{ journal }} className="night-link">
            <ArrowLeft size={18} />К журналу
          </Link>
        ) : fate ? (
          <Link to="/fate" search={catalog} state={{ fate }} className="night-link">
            <ArrowLeft size={18} />К случайному выбору
          </Link>
        ) : fromList ? (
          <Link to="/list" search={catalog} state={{ catalogQuery }} className="night-link">
            <ArrowLeft size={18} />К проектам
          </Link>
        ) : (evening || task) && !fromProject ? (
          <Link to="/" state={{ evening }} hash="tasks" className="night-link">
            <ArrowLeft size={18} />К задачам
          </Link>
        ) : (
          <Link {...issuesLink} className="night-link" state={{ catalog, catalogQuery, project }}>
            <ArrowLeft size={18} />К задачам проекта
          </Link>
        )}
        <RefreshButton label="Обновить задачу" pending={pending} refresh={refresh} />
      </div>
      <div className="mission-head">
        {task ? <TaskIcon task={task} /> : <ProjectIcon repo={mission.repo} />}
        <div className="min-w-0">
          <h1
            className={
              task
                ? "mission-title"
                : "text-2xl sm:text-4xl font-medium leading-tight wrap-anywhere"
            }
          >
            {task?.title ?? mission.title}
          </h1>
          <div className="flex flex-wrap items-center gap-x-6 gap-y-2 mt-3 text-sm text-muted">
            <Link
              {...issuesLink}
              state={{ catalog, catalogQuery, project }}
              className="font-mono hover:text-fg underline-offset-4 hover:underline wrap-anywhere"
            >
              {mission.owner}/{mission.repo} {mission.isPr ? "PR " : "#"}
              {mission.number}
            </Link>
            <span role="status" className={closed || !mission.live ? "text-accent" : "text-muted"}>
              {missing ? "Нет публичного доступа" : status}
            </span>
            {mission.language && <span>{mission.language}</span>}
            {!closed &&
              (brief ? (
                <span className="task-time">
                  <Clock3 size={17} />
                  Около {brief.minutes} мин
                </span>
              ) : (
                <span>
                  {meta.track} · {meta.label}
                </span>
              ))}
          </div>
        </div>
      </div>
      <div className="mission-layout" data-closed={closed}>
        {!closed && (
          <section className="mission-focus">
            <h2 className="section-title">Что проверить</h2>
            <p className="mt-3 leading-relaxed">
              {brief?.focus ??
                (mission.isPr
                  ? "Сверь изменения с описанием PR. Найди непроверенные случаи и предложи способ их проверить."
                  : "Сверь описание с текущим кодом и обсуждением. Проверь, воспроизводится ли проблема и какие изменения уже предложены.")}
            </p>
            {brief && (
              <>
                <p className="mt-3 leading-relaxed">{brief.evidence}</p>
                {task && <p className="mt-3 text-sm text-muted">{task.setup}</p>}
              </>
            )}
          </section>
        )}
        <aside className="action-panel">
          {closed ? (
            <>
              <h2 className="section-title">{status}</h2>
              <p className="my-4 text-muted">
                {missing
                  ? "GitHub не нашёл публичную задачу по этому адресу. Проверь ссылку или обнови статус."
                  : "Описание и опубликованные отчёты остаются доступны."}
              </p>
              <Link to="/" state={{ evening }} hash="tasks" className="night-link">
                Выбрать другую задачу
              </Link>
            </>
          ) : (
            <>
              <h2 className="section-title">Исследовать с агентом</h2>
              {(!mission.live || mission.assigned) && (
                <p className="mt-3 text-sm text-accent">
                  {mission.assigned
                    ? "У задачи уже есть исполнитель. Сверь ход работы в обсуждении."
                    : "Сначала проверь статус задачи на GitHub."}
                </p>
              )}
              <p className="my-4 text-[15px] leading-relaxed text-muted">
                {resumeAt != null ||
                entry?.researchStatus === "in_progress" ||
                entry?.researchStatus === "waiting"
                  ? "Исследование уже начато. Продолжи его в чате с агентом."
                  : "Отправь задание агенту и проверь черновик. После публикации отчёт увидят все."}
                {!entry && canSave && " При копировании задача сохранится в журнале."}
              </p>
              <Button
                type="button"
                disabled={copying}
                className="w-full text-white"
                size="lg"
                onClick={() =>
                  copyPrompt(
                    mcpResearchPrompt(mission.id, reason),
                    "Задание скопировано",
                    mission.id,
                  )
                }
              >
                <Copy size={18} />
                Скопировать задание
              </Button>
              {manual && (
                <textarea
                  className="mt-3 w-full rounded-sm border border-border p-3 text-sm"
                  aria-label="Задание для ручного копирования"
                  rows={7}
                  readOnly
                  onFocus={(e) => e.currentTarget.select()}
                  value={manual}
                />
              )}
              <Link
                to="/connect"
                state={{ plan: reason }}
                search={{ mission: mission.id }}
                className="night-link mt-5"
              >
                <SlidersHorizontal size={17} />
                Настроить MCP
              </Link>
            </>
          )}
          {(canSave || entry || resumeAt != null) && (
            <JournalControls mission={mission} entry={entry} resumeAt={resumeAt} />
          )}
          <div className="mt-3 flex items-center gap-3 [&>a]:mt-0">
            <CircleAlert size={17} />
            <FeedbackLink screen="mission" mission={mission.id} />
          </div>
        </aside>
        <div className="mission-content">
          <section className="issue-original">
            <div className="flex flex-wrap items-center gap-5 mb-3">
              <h2 className="font-semibold">
                {mission.isPr ? "Pull request" : "Оригинальный issue"}
              </h2>
              <a href={mission.url} target="_blank" rel="noreferrer" className="night-link">
                <ExternalLink size={16} />
                GitHub
              </a>
            </div>
            {task && <h3 className="mb-2 text-lg font-medium wrap-anywhere">{mission.title}</h3>}
            {mission.live && (
              <p className="text-sm text-muted mb-3 wrap-anywhere">
                {mission.author && "@" + mission.author + " · "}
                {updated && "Обновлено " + updated + " · "}Комментариев {mission.comments}
                {mission.checkedAt != null && (
                  <span className="mt-1 block">
                    Проверено на GitHub <LocalTime at={mission.checkedAt} />
                  </span>
                )}
              </p>
            )}
            {mission.labels.length > 0 && (
              <div className="mb-3 flex flex-wrap gap-2">
                {mission.labels.map((label) => (
                  <Badge key={label}>{label}</Badge>
                ))}
              </div>
            )}
            <IssueBody key={mission.id} body={mission.body || mission.excerpt} />
          </section>
          <div id={MISSION_REPORTS_ANCHOR} className="scroll-mt-32 sm:scroll-mt-20">
            {reports.ok === "error" ? (
              <p className="mt-12 text-sm text-muted">Не удалось прочитать отчёты.</p>
            ) : board ? (
              <ResearchReportSection
                title="Отчёты"
                empty="Пока нет опубликованных отчётов."
                reports={board.reports}
                publicSpend={board.publicSpend}
                viewerSpend={board.viewerSpend}
                hidden={board.hidden}
                showMission={false}
              />
            ) : (
              <p role="status">Обновляем отчёты…</p>
            )}
          </div>

          {!closed && (
            <details className="secondary-prompts mt-10 border-t border-border pt-5">
              <summary className="cursor-pointer text-sm text-muted">
                Другие способы исследования
              </summary>
              <p className="my-4 text-sm text-muted">
                Для разбора в чате без MCP скопируй короткое задание или протокол с форматом отчёта.
              </p>
              <div className="flex flex-wrap gap-3">
                <Button
                  variant="ghost"
                  onClick={() => copyPrompt(briefPrompt(mission), "Задание скопировано")}
                >
                  Скопировать разбор
                </Button>
                <Button
                  variant="ghost"
                  onClick={() =>
                    copyPrompt(defaultAgentPrompt(mission), "Протокол агента скопирован")
                  }
                >
                  Протокол агента
                </Button>
              </div>
            </details>
          )}
        </div>
      </div>
    </NightShell>
  );
}

function IssueBody({ body }: { body: string }) {
  const [expanded, setExpanded] = useState(false);
  const long = body.length > 300 || body.split("\n").length > 5;
  const preview = long && !expanded ? excerptOf(body, 300) || body.slice(0, 300) + "…" : body;
  return (
    <>
      <div
        id="issue-text"
        className="text-[15px] leading-relaxed text-muted whitespace-pre-wrap wrap-anywhere"
      >
        {preview}
      </div>
      {long && (
        <button
          className="mt-3 flex items-center gap-2 py-2 text-sm"
          aria-expanded={expanded}
          aria-controls="issue-text"
          onClick={() => setExpanded(!expanded)}
        >
          <ChevronDown size={17} className={expanded ? "rotate-180" : ""} />
          {expanded ? "Свернуть" : "Показать полностью"}
        </button>
      )}
    </>
  );
}
