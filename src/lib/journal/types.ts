import { KINDS, type Kind, type Mission } from "../kinds.ts";

export const LOG_STATUSES = ["taken", "shipping", "shipped"] as const;
export type LogStatus = (typeof LOG_STATUSES)[number];

export type LogEntry = {
  id: string;
  owner: string;
  repo: string;
  number: number;
  title: string;
  kind: Kind;
  url: string;
  isPr: boolean;
  status: LogStatus;
  takenAt: number;
  revision?: string;
  researchStatus?: import("../research/types.ts").RunStatus;
  published?: boolean;
  canInterrupt?: boolean;
};

export type SessionUser = {
  id: string;
  login: string;
  name: string;
  avatarUrl: string;
};

export type AuthSnapshot = {
  configured: boolean;
  user: SessionUser | null;
  entries: LogEntry[] | null;
  sessionTag?: string;
  unavailable?: boolean;
};

export function isLogStatus(value: string): value is LogStatus {
  return (LOG_STATUSES as readonly string[]).includes(value);
}

export function isKind(value: string): value is Kind {
  return (KINDS as readonly string[]).includes(value);
}

export function entryFromMission(mission: Mission, takenAt = Date.now()): LogEntry {
  return {
    id: mission.id,
    owner: mission.owner,
    repo: mission.repo,
    number: mission.number,
    title: mission.title.slice(0, 500),
    kind: mission.kind,
    url: mission.url,
    isPr: mission.isPr,
    status: "taken",
    takenAt,
  };
}

export const logLabels: Record<LogStatus, string> = {
  taken: "Взято",
  shipping: "В работе",
  shipped: "Готово",
};
export function researchLabel(entry: LogEntry) {
  switch (entry.researchStatus) {
    case "in_progress":
      return "Исследование идёт";
    case "waiting":
      return "Агент ждёт ответа";
    case "failed":
      return "Ошибка исследования";
    case "interrupted":
      return "Исследование прервано";
    case "completed":
      return entry.published ? "Отчёт опубликован" : "Отчёт скрыт";
  }
}

export function entryKey(id: string) {
  return id.toLowerCase();
}
export function uniqueEntries(entries: readonly LogEntry[]) {
  const seen = new Set<string>();
  return entries.filter((e) => {
    const key = entryKey(e.id);
    if (seen.has(key)) return false;
    seen.add(key);
    return true;
  });
}

export type JournalChange =
  | { action: "take"; entry: LogEntry; resumeAt?: number }
  | { action: "set"; id: string; status: LogStatus; expected: string }
  | { action: "drop"; id: string; expected: string }
  | { action: "interrupt"; id: string; expected: string };
