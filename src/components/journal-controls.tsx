import { BookmarkPlus, ChevronDown, NotebookPen } from "lucide-react";
import { Link } from "@tanstack/react-router";
import { toast } from "sonner";
import { useAccount } from "@/lib/use-account";
import type { Mission } from "@/lib/kinds";
import {
  entryKey,
  LOG_STATUSES,
  logLabels,
  researchLabel,
  isLogStatus,
  type LogEntry,
} from "@/lib/journal/types";

export function StatusSelect({ entry }: { entry: LogEntry }) {
  const { setStatus, busy, unavailable } = useAccount();
  const saving = busy.has(entryKey(entry.id));
  return (
    <label className="relative inline-flex items-center">
      <select
        aria-label={"Мой статус для " + entry.id}
        aria-busy={saving}
        value={entry.status}
        className="min-h-10 appearance-none rounded-sm border border-border bg-surface pl-3 pr-9 text-sm text-fg disabled:opacity-60"
        disabled={saving || unavailable}
        onChange={(e) => {
          const status = e.target.value;
          if (isLogStatus(status)) void setStatus(entry, status);
        }}
      >
        {LOG_STATUSES.map((status) => (
          <option key={status} value={status}>
            {logLabels[status]}
          </option>
        ))}
      </select>
      <ChevronDown className="absolute right-3 pointer-events-none" size={15} aria-hidden="true" />
    </label>
  );
}

export function JournalControls({
  mission,
  entry,
  resumeAt,
}: {
  mission: Mission;
  entry?: LogEntry;
  resumeAt?: number;
}) {
  const { take, busy, unavailable, ready, interrupt } = useAccount();
  const saving = busy.has(entryKey(mission.id));
  const status = entry && researchLabel(entry);
  return (
    <section className="mt-4 border-t border-white/15 pt-3">
      {entry ? (
        <>
          <div className="flex items-center flex-wrap justify-between gap-2 text-sm">
            <Link className="night-link" to="/log" search={{ auth: undefined }}>
              <NotebookPen size={17} aria-hidden="true" />
              Журнал
            </Link>
            <StatusSelect entry={entry} />
          </div>
          {status && (
            <p className="mt-2 text-sm text-muted" role="status">
              {status}
            </p>
          )}
          {entry.canInterrupt && (
            <details className="mt-2 text-sm text-muted">
              <summary className="cursor-pointer py-2">Агент потерял связь?</summary>
              <p>
                Если продолжить не получится, останови агента в своём чате. После отметки о
                прерывании этот запуск больше не сможет отправить отчёт.
              </p>
              <button
                type="button"
                className="mt-2 text-accent min-h-10 disabled:opacity-60"
                disabled={saving || unavailable}
                onClick={async () => {
                  if (await interrupt(entry)) toast("Можно начать новый разбор");
                }}
              >
                Отметить прерванным
              </button>
            </details>
          )}
        </>
      ) : (
        <button
          type="button"
          className="night-link min-h-10 disabled:opacity-60"
          disabled={!ready || saving || unavailable}
          onClick={async () => {
            if (await take(mission, resumeAt)) toast("Задача в журнале");
          }}
        >
          <BookmarkPlus size={17} aria-hidden="true" />
          {saving
            ? "Сохраняем…"
            : resumeAt != null
              ? "Вернуть исследование в журнал"
              : "Сохранить в журнал"}
        </button>
      )}
      {unavailable && (
        <p className="mt-2 text-sm text-accent" role="alert">
          Журнал временно недоступен.
        </p>
      )}
    </section>
  );
}

export function JournalMark({ id }: { id: string }) {
  const { byId } = useAccount();
  const entry = byId.get(entryKey(id));
  return entry ? (
    <span className={entry.status === "shipped" ? "text-emerald-300" : "text-amber-200"}>
      {" "}
      · {logLabels[entry.status]}
    </span>
  ) : null;
}
