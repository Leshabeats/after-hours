import { useCallback, useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { useRouter } from "@tanstack/react-router";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { changeJournal, getAuthSnapshot, importDeviceJournal, signOut } from "@/lib/journal/api";
import {
  decideDeviceJournalUpload,
  MAX_DEVICE_IMPORT,
  readDeviceUploadFlag,
  writeDeviceUploadFlag,
} from "@/lib/journal/import";
import {
  entryFromMission,
  entryKey,
  type AuthSnapshot,
  type JournalChange,
  type LogEntry,
  type LogStatus,
} from "@/lib/journal/types";
import { AccountContext, useAccount, type RefreshOptions } from "@/lib/use-account";
import type { Mission } from "@/lib/kinds";
import { updateDevice } from "@/lib/night-log";
import { useDeviceJournal } from "@/lib/use-hydrated";
import { cn } from "@/lib/utils";

const notice = "after-hours-account-change";
const pulse = "after-hours-account-check";
const refreshMs = 20_000;

function announce(scope: RefreshOptions["scope"] = "journal") {
  // Invalidation only. Never send journal contents, account ids or session tags to another tab.
  try {
    localStorage.setItem(notice, scope + "-" + crypto.randomUUID());
  } catch {
    /* Focus and visible-tab refresh remain available. */
  }
}

const stale = "Задача изменилась в другом окне. Загружена свежая версия.";
export function AccountProvider({
  initial,
  children,
}: {
  initial: AuthSnapshot;
  children: ReactNode;
}) {
  const device = useDeviceJournal();
  const router = useRouter();
  const [snapshot, setSnapshot] = useState(initial);
  const latest = useRef(initial);
  const queue = useRef<Promise<void>>(Promise.resolve());
  const active = useRef(new Set<string>());
  const [busy, setBusy] = useState(new Set<string>());
  const imported = useRef(false);
  const leaving = useRef(false);

  // Reads, imports and button mutations in this tab commit in order. A cross-tab
  // invalidation arriving during a save is queued after it, never dropped.
  const enqueue = useCallback(<T,>(work: () => Promise<T>) => {
    const next = queue.current.then(work);
    queue.current = next.then(
      () => undefined,
      () => undefined,
    );
    return next;
  }, []);
  const accept = useCallback((next: AuthSnapshot) => {
    if (leaving.current) return;
    latest.current = next;
    setSnapshot(next);
  }, []);
  const reloadSession = useCallback(() => {
    if (leaving.current) return;
    leaving.current = true;
    window.location.reload();
  }, []);

  const refresh = useCallback(
    ({ broadcast = false, scope = "journal" }: RefreshOptions = {}) =>
      enqueue(async () => {
        if (leaving.current) return;
        const before = latest.current;
        try {
          const next = await getAuthSnapshot();
          if (before.sessionTag !== next.sessionTag) return reloadSession();
          if (next.unavailable) {
            accept({ ...before, unavailable: true });
            return;
          }
          const changed = JSON.stringify(before.entries) !== JSON.stringify(next.entries);
          if (changed || before.unavailable) accept(next);
          if (changed || scope !== "journal") {
            if (broadcast) announce(scope);
            // Publication and interrupted runs can arrive via MCP with no browser navigation.
            const path = window.location.pathname;
            if (
              (/^\/(m|u)\//.test(path) && (changed || scope === "reports")) ||
              (scope === "details" && /^\/log\/?$/.test(path))
            ) {
              await router
                .invalidate({ filter: (match) => match.routeId !== "__root__" })
                .catch(() => {
                  toast("Не удалось обновить страницу. Повтори попытку.");
                });
            }
          }
        } catch {
          if (before.user) accept({ ...before, unavailable: true });
        }
      }),
    [accept, enqueue, reloadSession, router],
  );

  useEffect(() => {
    if (!initial.configured && !initial.user) return;
    function sync(e: StorageEvent) {
      if (e.key === notice || !e.key) {
        const scope = e.newValue?.startsWith("reports-")
          ? "reports"
          : e.newValue?.startsWith("details-")
            ? "details"
            : "journal";
        void refresh({ scope });
      }
    }
    function focus() {
      if (!document.hidden) void refresh({ broadcast: true });
    }
    function onPage(e: PageTransitionEvent) {
      if (e.persisted) focus();
    }
    async function poll() {
      if (!latest.current.user || document.hidden) return;
      const activeRun = latest.current.entries?.some(
        (entry) => entry.researchStatus === "in_progress" || entry.researchStatus === "waiting",
      );
      if (!activeRun && !/^\/(m\/|log(?:\/|$))/.test(window.location.pathname)) return;
      async function check() {
        try {
          const last = Number(localStorage.getItem(pulse));
          const now = Date.now();
          if (now >= last && now - last < refreshMs - 500) return;
          localStorage.setItem(pulse, String(now));
        } catch {
          /* Storage may be unavailable. */
        }
        await refresh({ broadcast: true });
      }
      if (navigator.locks)
        await navigator.locks.request(pulse, { ifAvailable: true }, (lock) =>
          lock ? check() : undefined,
        );
      else await check();
    }
    const interval = setInterval(() => void poll(), refreshMs);
    window.addEventListener("storage", sync);
    window.addEventListener("focus", focus);
    window.addEventListener("pageshow", onPage);
    document.addEventListener("visibilitychange", focus);
    if (initial.user) announce();
    return () => {
      clearInterval(interval);
      window.removeEventListener("storage", sync);
      window.removeEventListener("focus", focus);
      window.removeEventListener("pageshow", onPage);
      document.removeEventListener("visibilitychange", focus);
    };
  }, [initial.configured, initial.user, refresh]);

  useEffect(() => {
    const { user, sessionTag } = snapshot;
    if (
      !device.ready ||
      device.unavailable ||
      snapshot.unavailable ||
      !user ||
      !sessionTag ||
      imported.current
    )
      return;
    imported.current = true;
    const decision = decideDeviceJournalUpload({
      signedIn: true,
      serverCount: snapshot.entries?.length ?? 0,
      localCount: device.entries.length,
      alreadyAttempted: readDeviceUploadFlag(user.id, localStorage),
    });
    if (decision === "skip") return;
    if (decision === "keep-server") {
      writeDeviceUploadFlag(user.id, localStorage);
      return;
    }
    void enqueue(async () => {
      if (leaving.current) return;
      try {
        const result = await importDeviceJournal({
          data: { sessionTag, journal: { entries: device.entries.slice(0, MAX_DEVICE_IMPORT) } },
        });
        if (result.ok === "session") return reloadSession();
        writeDeviceUploadFlag(user.id, localStorage);
        accept({ ...latest.current, entries: result.entries });
        if (result.ok === "imported") {
          announce();
          if (device.entries.length > MAX_DEVICE_IMPORT)
            toast("Перенесены последние " + MAX_DEVICE_IMPORT + " задач с устройства.");
          if (result.skipped) toast("Некоторые записи остались на устройстве.");
        }
      } catch {
        // One attempt per mount. Never retry in a tight effect loop.
        toast("Не удалось перенести журнал с устройства. Повтори после перезагрузки.");
      }
    });
  }, [device, snapshot, enqueue, accept, reloadSession]);

  const mutate = useCallback(
    (change: JournalChange) => {
      const key = entryKey(change.action === "take" ? change.entry.id : change.id);
      if (active.current.has(key) || leaving.current) return Promise.resolve(false);
      active.current.add(key);
      setBusy(new Set(active.current));
      return enqueue(async () => {
        try {
          if (leaving.current) return false;
          const current = latest.current;
          if (!current.user) {
            const ok = await updateDevice(change);
            if (!ok) toast(stale);
            return ok;
          }
          if (!current.sessionTag || current.unavailable) throw new Error("Journal not ready");
          const response = await changeJournal({
            data: { change, sessionTag: current.sessionTag },
          });
          if (response.ok === "session") {
            reloadSession();
            return false;
          }
          accept({ ...current, entries: response.entries });
          if (response.ok === "conflict") {
            toast(stale);
            return false;
          }
          announce();
          return true;
        } catch {
          toast("Не удалось изменить журнал. Проверь соединение и попробуй ещё раз.");
          return false;
        } finally {
          active.current.delete(key);
          setBusy(new Set(active.current));
        }
      });
    },
    [accept, enqueue, reloadSession],
  );

  const signOutUser = useCallback(
    () =>
      enqueue(async () => {
        const { sessionTag } = latest.current;
        if (!sessionTag || leaving.current) return;
        try {
          await signOut({ data: { sessionTag } });
          announce();
          reloadSession();
        } catch {
          toast("Не удалось выйти. Попробуй ещё раз.");
        }
      }),
    [enqueue, reloadSession],
  );

  const entries = useMemo(
    () => (snapshot.user ? (snapshot.entries ?? []) : device.entries),
    [device.entries, snapshot.entries, snapshot.user],
  );
  const byId = useMemo(() => new Map(entries.map((e) => [entryKey(e.id), e])), [entries]);
  const value = useMemo(
    () => ({
      configured: snapshot.configured,
      user: snapshot.user,
      ready: device.ready,
      sessionTag: snapshot.sessionTag,
      source: snapshot.user ? ("account" as const) : ("device" as const),
      entries,
      byId,
      unavailable: snapshot.user ? !!snapshot.unavailable : device.unavailable,
      busy,
      signOutUser,
      refresh,
      take: (mission: Mission, resumeAt?: number) =>
        mutate({ action: "take", entry: entryFromMission(mission), resumeAt }),
      setStatus: (entry: LogEntry, status: LogStatus) =>
        mutate({ action: "set", id: entry.id, status, expected: entry.revision ?? "0" }),
      interrupt: (entry: LogEntry) =>
        mutate({ action: "interrupt", id: entry.id, expected: entry.revision ?? "0" }),
      drop: (entry: LogEntry) =>
        mutate({ action: "drop", id: entry.id, expected: entry.revision ?? "0" }),
    }),
    [busy, device, mutate, signOutUser, refresh, snapshot, entries, byId],
  );

  return <AccountContext.Provider value={value}>{children}</AccountContext.Provider>;
}
export function AccountControl({ className }: { className?: string }) {
  const { configured, user, signOutUser } = useAccount();
  if (!configured && !user) return null;

  if (user) {
    return (
      <div className={cn("flex items-center gap-2", className)}>
        {user.avatarUrl ? (
          <img src={user.avatarUrl} alt="" className="size-7 rounded-full" width={28} height={28} />
        ) : null}
        <span className="hidden font-mono text-xs text-muted sm:inline">{user.login}</span>
        <Button type="button" size="sm" variant="quiet" onClick={() => void signOutUser()}>
          Выйти
        </Button>
      </div>
    );
  }

  return (
    <Button asChild size="sm" variant="ghost" className={className}>
      <a href="/api/auth/github">Войти</a>
    </Button>
  );
}
