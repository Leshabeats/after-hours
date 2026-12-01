import { createFileRoute, Link } from "@tanstack/react-router";
import { useEffect, useState } from "react";
import { toast } from "sonner";
import { NightShell } from "@/components/night-shell";
import { Button } from "@/components/ui/button";
import { FeedbackLink } from "@/components/feedback-link";
import { mcpResearchPrompt } from "@/lib/agent-prompt";
import { MISSION_REPORTS_ANCHOR, missionId, parseGithubRef } from "@/lib/kinds";
import { recordMissionChoice } from "@/lib/mission-choice";

export const Route = createFileRoute("/connect")({
  validateSearch: (search: Record<string, unknown>) => {
    const ref =
      typeof search.mission === "string" && search.mission.length <= 160
        ? parseGithubRef(search.mission)
        : null;
    return {
      mission:
        ref && Number.isSafeInteger(ref.number) && ref.number > 0
          ? missionId(ref.owner, ref.repo, ref.number)
          : undefined,
    };
  },
  component: ConnectPage,
});
function ConnectPage() {
  const { mission } = Route.useSearch();
  const ref = mission ? parseGithubRef(mission) : null;
  const [endpoint, setEndpoint] = useState("");
  useEffect(() => {
    setEndpoint(window.location.origin + "/mcp");
  }, []);
  const prompt = mcpResearchPrompt(mission);
  async function copy(value: string, selectedMission?: string) {
    try {
      await navigator.clipboard.writeText(value);
      void recordMissionChoice(selectedMission);
      toast("Скопировано");
    } catch {
      toast("Выдели и скопируй текст вручную");
    }
  }
  const clients = [
    {
      name: "Codex CLI",
      command: `codex mcp add after-hours --url '${endpoint}'`,
      next: (
        <>
          Если браузер не открылся, выполни <code>codex mcp login after-hours</code>.
        </>
      ),
    },
    {
      name: "Claude Code",
      command: `claude mcp add --transport http --scope user after-hours '${endpoint}'`,
      next: (
        <>
          Затем выполни <code>claude mcp login after-hours</code>.
        </>
      ),
    },
  ];
  const task = (
    <>
      <p className="mt-3 rounded-lg bg-surface p-4 wrap-anywhere">{prompt}</p>
      <Button className="mt-3" size="sm" onClick={() => void copy(prompt, mission)}>
        Скопировать задание
      </Button>
      <p className="mt-3 text-muted">
        После публикации отчёт увидят все. Он появится{" "}
        {ref ? (
          <Link
            to="/m/$owner/$repo/$number"
            params={{ owner: ref.owner, repo: ref.repo, number: String(ref.number) }}
            hash={MISSION_REPORTS_ANCHOR}
            className="underline"
          >
            в отчётах задачи
          </Link>
        ) : (
          "на странице задачи"
        )}{" "}
        и в твоём профиле.
      </p>
    </>
  );
  return (
    <NightShell>
      <h1 className="font-display text-4xl italic sm:text-5xl">Подключить своего агента</h1>
      <p className="mt-4 max-w-xl text-sm leading-relaxed text-muted">
        Выбирай привычный харнесс с поддержкой удалённого MCP. Агент работает у тебя, а After Hours
        помогает найти задачу и сохранить публичный отчёт.
      </p>
      <FeedbackLink screen="connect" mission={mission} />
      {mission ? (
        <section className="mt-8 max-w-2xl text-sm leading-relaxed">
          <h2 className="font-display text-2xl">Задание для агента</h2>
          <p className="mt-2 font-mono text-accent wrap-anywhere">{mission}</p>
          {task}
          <a href="#mcp-setup" className="mt-3 inline-block text-accent underline">
            Подключить впервые
          </a>
        </section>
      ) : null}
      <section id="mcp-setup" className="mt-8 max-w-3xl scroll-mt-32 text-sm leading-relaxed">
        <h2 className="font-display text-2xl">Первое подключение</h2>
        <div className="mt-4 grid gap-4 sm:grid-cols-2">
          {clients.map(({ name, command, next }) => (
            <div key={name} className="min-w-0 rounded-lg bg-surface p-4 shadow-border">
              <h3 className="font-mono text-accent">{name}</h3>
              <code className="mt-3 block wrap-anywhere">
                {endpoint ? command : "Адрес загружается…"}
              </code>
              <Button
                className="mt-3"
                size="sm"
                variant="ghost"
                disabled={!endpoint}
                aria-label={`Скопировать команду ${name}`}
                onClick={() => void copy(command)}
              >
                Скопировать команду
              </Button>
              <p className="mt-3 text-muted">{next}</p>
            </div>
          ))}
        </div>
        <p className="mt-4 max-w-2xl text-muted">
          В открывшемся окне войди через GitHub и подтверди доступ After Hours к публикации отчётов.
          Вернись в агент и вставь задание. Отозвать доступ можно в{" "}
          <Link to="/log" search={{ auth: undefined }} className="underline">
            журнале
          </Link>
          .
        </p>
        <details className="mt-4 max-w-2xl">
          <summary className="cursor-pointer text-accent">Другой клиент</summary>
          <p className="mt-2 text-muted">Добавь удалённый MCP (Streamable HTTP) по этому адресу.</p>
          <code className="mt-3 block break-all rounded-lg bg-surface p-4">
            {endpoint || "Адрес загружается…"}
          </code>
          <Button
            className="mt-3"
            size="sm"
            disabled={!endpoint}
            onClick={() => void copy(endpoint)}
          >
            Скопировать адрес
          </Button>
          <p className="mt-2 text-muted">
            Если клиент принимает только Bearer-токен, выдай доступ в журнале и сохрани токен в
            настройках клиента.
          </p>
        </details>
      </section>
      {mission ? null : (
        <section className="mt-8 max-w-2xl text-sm leading-relaxed">
          <h2 className="font-display text-2xl">Задание для агента</h2>
          {task}
        </section>
      )}
    </NightShell>
  );
}
