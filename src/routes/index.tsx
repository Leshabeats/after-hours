import { createFileRoute, Link } from "@tanstack/react-router";
import { useEffect, useRef, useState } from "react";
import { ArrowDown, ArrowRight, Clock3, FileText, Link2, X } from "lucide-react";
import { NightShell } from "@/components/night-shell";
import { JournalMark } from "@/components/journal-controls";
import { SearchField } from "@/components/search-field";
import { TaskIcon } from "@/components/task-icon";
import { UrlIntake } from "@/components/url-intake";
import { Button } from "@/components/ui/button";
import { RESEARCH_EXAMPLE } from "@/lib/research/example";
import { RefreshButton } from "@/components/refresh-button";
import { useRefresh } from "@/lib/use-refresh";
import { usePageFilters } from "@/lib/use-filters";
import { useAccount } from "@/lib/use-account";
import { entryKey } from "@/lib/journal/types";
import { LocalTime } from "@/components/local-time";
import { getTaskFeed } from "@/lib/api";
import { filterTasks, plans, taskId } from "@/lib/starting-tasks";

export const Route = createFileRoute("/")({ loader: () => getTaskFeed(), component: Home });
const worlds = ["", "Web", "Linux", "GameDev", "AI", "Data"];

function HeroPhoto() {
  const image = useRef<HTMLImageElement>(null);
  const [original, setOriginal] = useState(false);
  const sources = import.meta.env.VITE_HERO_SOURCES;
  useEffect(() => {
    const photo = image.current;
    if (photo?.complete && !photo.naturalWidth) setOriginal(true);
  }, []);
  return (
    <img
      ref={image}
      src="/hero.jpg"
      alt=""
      width={1792}
      height={1008}
      fetchPriority="high"
      className="hero-shot"
      srcSet={!original && sources ? sources : undefined}
      sizes={!original && sources ? "(max-width: 720px) 720px, 100vw" : undefined}
      onError={() => setOriginal(true)}
    />
  );
}

function Home() {
  const [{ world, query, count, newOnly }, update] = usePageFilters("evening", {
    world: "",
    query: "",
    count: 6,
    newOnly: false,
  });
  const [own, setOwn] = useState(false);
  const initial = Route.useLoaderData();
  const { value: feed, pending, refresh } = useRefresh(initial, () => getTaskFeed(), 5 * 60_000);
  const { byId } = useAccount();
  const notTaken = feed.tasks.filter((task) => !byId.has(entryKey(taskId(task))));
  const matches = filterTasks(world, query, newOnly ? notTaken : feed.tasks);
  const shown = matches.slice(0, count);
  return (
    <NightShell home>
      <section className="night-hero">
        <HeroPhoto />
        <div className="night-wrap relative">
          <h1>After Hours</h1>
          <p>
            Выбери задачу из открытого проекта.
            <br className="hidden sm:block" /> Разберись в ней со своим агентом и опубликуй отчёт.
          </p>
          <div className="hero-actions">
            <Button
              asChild
              size="lg"
              className="rounded-[9px] px-4 text-white sm:px-6 sm:text-[17px] font-semibold"
            >
              <a href="#tasks">
                Выбрать задачу <ArrowDown size={19} />
              </a>
            </Button>
            <Link
              to="/m/$owner/$repo/$number"
              params={RESEARCH_EXAMPLE.mission}
              hash={RESEARCH_EXAMPLE.anchor}
              className="night-link"
            >
              <FileText size={18} aria-hidden="true" />
              Пример исследования
            </Link>
          </div>
        </div>
      </section>
      <section className="night-wrap pb-16" id="tasks" aria-labelledby="tasks-title">
        <div className="flex flex-wrap items-center justify-between gap-x-3">
          <h2 className="night-heading" id="tasks-title">
            Задачи на вечер
          </h2>
          <div className="flex items-center flex-wrap gap-x-5">
            {(newOnly || notTaken.length < feed.tasks.length) && (
              <label className="inline-flex items-center gap-2 min-h-11 text-sm cursor-pointer">
                <input
                  type="checkbox"
                  className="size-4 accent-accent"
                  checked={newOnly}
                  onChange={(e) => {
                    update({ newOnly: e.target.checked, count: 6 });
                  }}
                />
                Не в журнале
              </label>
            )}
            <button
              className="night-link min-h-11"
              aria-expanded={own}
              aria-controls="own-issue"
              onClick={() => setOwn(!own)}
            >
              {own ? <X size={17} /> : <Link2 size={18} />} Свой issue
            </button>
          </div>
        </div>
        <div id="own-issue" hidden={!own} className="ml-auto mt-3 max-w-xl">
          <UrlIntake />
        </div>
        <div className="night-toolbar">
          <div className="night-tabs" role="group" aria-label="Направление задачи">
            {worlds
              .filter((id) => !id || world === id || feed.tasks.some((t) => t.world === id))
              .map((id) => (
                <button
                  key={id}
                  className="night-tab"
                  data-selected={world === id}
                  aria-pressed={world === id}
                  onClick={() => {
                    update({ world: id, count: 6 });
                  }}
                >
                  {id || "Все " + (newOnly ? notTaken : feed.tasks).length}
                </button>
              ))}
          </div>
          <SearchField
            label="Найти задачу"
            value={query}
            onChange={(value) => {
              update({ query: value, count: 6 });
            }}
          />
        </div>
        <ul aria-live="polite">
          {shown.map((task) => (
            <li key={taskId(task)}>
              <Link
                to="/m/$owner/$repo/$number"
                params={{ owner: task.owner, repo: task.repo, number: String(task.number) }}
                state={{ evening: { world, query, count, newOnly }, plan: task.reason }}
                className="night-row task-row"
                title={task.reason ? plans[task.reason].reason : task.setup}
              >
                <TaskIcon task={task} />
                <span className="min-w-0">
                  <span className="row-title">{task.title}</span>
                  <span className="row-caption">
                    {task.owner}/{task.repo} #{task.number}
                    <JournalMark id={taskId(task)} />
                    {task.language && " · " + task.language}
                  </span>
                </span>
                <span className="task-world">{task.world}</span>
                <span className="task-time" title="Примерное время на исследование">
                  <Clock3 size={17} aria-hidden="true" />
                  <span className="sr-only">Около </span>
                  {task.minutes} мин
                </span>
                <ArrowRight aria-hidden="true" className="row-arrow" />
              </Link>
            </li>
          ))}
        </ul>
        {feed.tasks.length === 0 && (
          <p role="status" className="py-7 text-muted">
            {feed.source === "unavailable"
              ? "Не удалось загрузить подборку. Попробуй обновить её или открой свой issue."
              : "За последние 48 часов нет проверенных задач. Можно выбрать проект или открыть свой issue."}
          </p>
        )}
        {matches.length > shown.length && (
          <button className="night-link mt-5 min-h-11" onClick={() => update({ count: count + 6 })}>
            Показать ещё {Math.min(6, matches.length - shown.length)} <ArrowDown size={16} />
          </button>
        )}
        {feed.tasks.length > 0 && shown.length === 0 && (
          <div className="py-9 text-muted" role="status">
            Задач с такими условиями нет.{" "}
            <button
              className="night-link"
              onClick={() => {
                update({ world: "", query: "", count: 6, newOnly: false });
              }}
            >
              Сбросить фильтры
            </button>
          </div>
        )}
        <div className="pt-7 flex flex-wrap items-center justify-between gap-4">
          <div className="flex flex-wrap items-center gap-x-5 gap-y-1">
            {feed.updatedAt != null && (
              <p className="text-sm text-faint">
                {feed.source === "daily" ? "Самая ранняя проверка" : "Подборка от"}{" "}
                <LocalTime at={feed.updatedAt} />. Время на разбор указано примерно.
              </p>
            )}
            <RefreshButton label="Обновить подборку" pending={pending} refresh={refresh} />
          </div>
          <Link to="/list" search={{ cat: "web" }} className="night-link">
            Все проекты <ArrowRight size={17} />
          </Link>
        </div>
      </section>
    </NightShell>
  );
}
