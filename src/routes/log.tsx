import { createFileRoute, Link } from "@tanstack/react-router";
import { NightShell } from "@/components/night-shell";
import { useState, useEffect } from "react";
import { ArrowRight, Trash2 } from "lucide-react";
import { StatusSelect } from "@/components/journal-controls";
import { LocalTime } from "@/components/local-time";
import { ProjectIcon, TaskIcon } from "@/components/task-icon";
import { SearchField } from "@/components/search-field";
import { RefreshButton } from "@/components/refresh-button";
import { findStartingTask } from "@/lib/starting-tasks";
import { usePageFilters } from "@/lib/use-filters";
import { useAccount } from "@/lib/use-account";
import { ConnectorAccess } from "@/components/connector-access";
import { KIND_META } from "@/lib/kinds";
import { summarizeJournal } from "@/lib/journal/stats";
import {
  LOG_STATUSES,
  entryKey,
  logLabels,
  researchLabel,
  type LogEntry,
} from "@/lib/journal/types";
import { LimitSnapshotPanel } from "@/components/limit-snapshot";
import { getJournalDetails } from "@/lib/journal/api";
import type { UsageLoad } from "@/lib/usage/api";

export const Route = createFileRoute("/log")({
  validateSearch: (search: Record<string, unknown>) => ({
    auth: search.auth === "error" ? ("error" as const) : undefined,
  }),
  loader: () => getJournalDetails(),
  component: LogPage,
});

function formatTokens(n: number) {
  return n.toLocaleString("ru-RU");
}

function UsagePanel({ user, load }: { user: boolean; load: UsageLoad }) {
  const usage = user && load.status === "ready" ? load.usage : null;
  return (
    <section className="mt-8 max-w-xl">
      <p className="font-mono text-xs uppercase tracking-caps text-accent">Расход токенов</p>
      {usage ? (
        <dl className="mt-3 grid grid-cols-2 sm:grid-cols-3 gap-3">
          <div className="rounded-lg bg-surface px-4 py-3 shadow-border">
            <dt className="font-mono text-xs uppercase tracking-caps text-muted">7 дней</dt>
            <dd className="mt-1 font-display text-3xl italic tabular-nums text-fg">
              {formatTokens(usage.weekTokens)}
            </dd>
          </div>
          <div className="rounded-lg bg-surface px-4 py-3 shadow-border">
            <dt className="font-mono text-xs uppercase tracking-caps text-muted">Всего</dt>
            <dd className="mt-1 font-display text-3xl italic tabular-nums text-fg">
              {formatTokens(usage.allTimeTokens)}
            </dd>
          </div>
          <div className="rounded-lg bg-surface px-4 py-3 shadow-border">
            <dt className="font-mono text-xs uppercase tracking-caps text-muted">Клиент</dt>
            <dd className="mt-1 truncate font-display text-2xl italic text-fg">
              {usage.lastHarness ?? "—"}
            </dd>
          </div>
        </dl>
      ) : user && load.status === "error" ? (
        <p className="mt-3 text-sm text-muted">Не удалось прочитать расход.</p>
      ) : (
        <p className="mt-3 text-sm text-muted">
          Войди через GitHub, чтобы локальный харнес писал расход токенов. After Hours агента не
          запускает.
        </p>
      )}
    </section>
  );
}

function JournalRow({ entry, journal }: { entry: LogEntry; journal: string }) {
  const { drop, busy, unavailable } = useAccount();
  const [removing, setRemoving] = useState(false);
  const task = findStartingTask(entry.id);
  const status = researchLabel(entry);
  const saving = busy.has(entryKey(entry.id));
  return (
    <li className="night-row log-row">
      <Link
        className="flex items-center gap-3 min-w-0 sm:gap-5"
        to="/m/$owner/$repo/$number"
        state={{ journal }}
        params={{ owner: entry.owner, repo: entry.repo, number: String(entry.number) }}
      >
        {task ? <TaskIcon task={task} /> : <ProjectIcon repo={entry.repo} />}
        <span className="min-w-0">
          <span className="row-title">{task?.title ?? entry.title}</span>
          <span className="row-caption">
            {entry.id} · <LocalTime at={entry.takenAt} />
          </span>
          {status && <span className="mt-1 block text-sm text-amber-200">{status}</span>}
        </span>
      </Link>
      <div className="flex items-center flex-wrap gap-3">
        {removing ? (
          <>
            {entry.canInterrupt && (
              <p className="max-w-56 text-sm text-muted">
                Агент продолжит работу. Вернуть исследование в журнал можно со страницы задачи.
              </p>
            )}
            <button
              type="button"
              className="text-sm min-h-11 text-accent disabled:opacity-60"
              disabled={saving || unavailable}
              onClick={async () => {
                await drop(entry);
                setRemoving(false);
              }}
            >
              Убрать из журнала
            </button>
            <button
              type="button"
              className="text-sm min-h-11 text-muted"
              onClick={() => setRemoving(false)}
            >
              Отмена
            </button>
          </>
        ) : (
          <>
            <StatusSelect entry={entry} />
            <button
              type="button"
              aria-label={"Убрать " + entry.id}
              title="Убрать из журнала"
              disabled={saving || unavailable}
              onClick={() => setRemoving(true)}
              className="inline-grid size-11 place-items-center text-muted hover:text-accent disabled:opacity-60"
            >
              <Trash2 size={17} aria-hidden="true" />
            </button>
          </>
        )}
      </div>
    </li>
  );
}

function LogPage() {
  const { entries, user, unavailable, refresh, sessionTag } = useAccount();
  const { usage, grants, limit, sessionTag: detailsTag } = Route.useLoaderData();
  const sameSession = sessionTag === detailsTag;
  useEffect(() => {
    if (!sameSession) void refresh({ scope: "details" });
  }, [sameSession, refresh]);
  const authError = Route.useSearch().auth === "error";
  const [{ filter, query }, update, journal] = usePageFilters("journal", { filter: "", query: "" });
  const [pending, setPending] = useState(false);
  const needle = query.trim().toLowerCase();
  const stats = summarizeJournal(entries);
  const shown = entries.filter(
    (entry) =>
      (!filter || filter === entry.status) &&
      (!needle ||
        [entry.id, entry.title, findStartingTask(entry.id)?.title, researchLabel(entry)].some((v) =>
          v?.toLowerCase().includes(needle),
        )),
  );
  return (
    <NightShell>
      <span className="sr-only">Night log</span>
      <div className="flex items-center justify-between flex-wrap gap-3">
        <h1 className="night-heading">Журнал</h1>
        <Link to="/" hash="tasks" className="night-link min-h-11">
          Выбрать задачу <ArrowRight size={17} />
        </Link>
      </div>
      <div className="mt-3 flex items-center flex-wrap gap-x-6 gap-y-2 text-sm text-muted">
        <p className="wrap-anywhere">
          {user
            ? "Ночи аккаунта " + user.login
            : "Задачи хранятся в этом браузере. Войди через GitHub, чтобы видеть их на других устройствах."}
        </p>
        {user && (
          <Link to="/u/$login" params={{ login: user.login }} className="night-link">
            Публичный профиль
          </Link>
        )}
        {user && (
          <RefreshButton
            label="Обновить журнал"
            pending={pending}
            refresh={async () => {
              setPending(true);
              try {
                await refresh({ broadcast: true, scope: "details" });
              } finally {
                setPending(false);
              }
            }}
          />
        )}
      </div>
      {authError && (
        <p className="mt-3 text-sm text-accent" role="alert">
          Не удалось войти через GitHub. Попробуй ещё раз.
        </p>
      )}
      {unavailable && (
        <p className="mt-4 text-accent" role="alert">
          {user
            ? "Не удалось обновить журнал. Попробуй ещё раз."
            : "Нет доступа к журналу в браузере. Проверь доступ к локальному хранилищу."}
        </p>
      )}
      {entries.length > 0 ? (
        <>
          <div className="night-toolbar log-controls">
            <div className="night-tabs" role="group" aria-label="Статус задачи">
              {(["", ...LOG_STATUSES] as const).map((id) => (
                <button
                  type="button"
                  key={id}
                  className="night-tab"
                  aria-pressed={filter === id}
                  data-selected={filter === id}
                  onClick={() => update({ filter: id })}
                >
                  {id ? logLabels[id] : "Все"}{" "}
                  <span className="tabular-nums text-sm text-muted">
                    {id ? stats[id] : stats.total}
                  </span>
                </button>
              ))}
            </div>
            <SearchField
              label="Найти в журнале"
              value={query}
              onChange={(query) => update({ query })}
            />
          </div>
          {shown.length ? (
            <ul aria-label="Мои задачи">
              {shown.map((entry) => (
                <JournalRow key={entryKey(entry.id)} entry={entry} journal={journal} />
              ))}
            </ul>
          ) : (
            <p className="py-8 text-muted" role="status">
              Таких задач нет.{" "}
              <button
                type="button"
                className="night-link"
                onClick={() => {
                  update({ filter: "", query: "" });
                }}
              >
                Сбросить фильтры
              </button>
            </p>
          )}
          {stats.topKind && (
            <p className="mt-4 text-sm text-muted">
              Чаще всего выбираешь {KIND_META[stats.topKind].track}.
            </p>
          )}
        </>
      ) : (
        !unavailable && (
          <div className="mt-9 max-w-lg">
            <h2 className="section-title">Здесь будут твои задачи</h2>
            <p className="mt-3 text-muted leading-relaxed">
              Открой задачу и нажми «Сохранить в журнал». Здесь можно менять статус и следить за
              ходом исследования.
            </p>
          </div>
        )
      )}
      {user && sameSession && (
        <div className="mt-10 grid items-start gap-x-12 border-t border-border lg:grid-cols-2">
          <div>
            <UsagePanel user load={usage} />
            <LimitSnapshotPanel signedIn load={limit} />
          </div>
          <ConnectorAccess signedIn initial={grants} />
        </div>
      )}
    </NightShell>
  );
}
