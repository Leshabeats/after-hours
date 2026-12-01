import { missionId, parseGithubRef } from "./kinds.ts";

const SCREEN_LABELS = {
  mission: "Страница задачи",
  connect: "Подключение агента",
} as const;

export type FeedbackScreen = keyof typeof SCREEN_LABELS;

export function feedbackMissionId(raw: string | null | undefined) {
  if (!raw || raw.length > 160) return undefined;
  const ref = parseGithubRef(raw);
  if (!ref || !Number.isSafeInteger(ref.number) || ref.number <= 0) return undefined;
  const id = missionId(ref.owner, ref.repo, ref.number);
  return raw === id ? id : undefined;
}

export function feedbackPath(screen: FeedbackScreen, mission?: string) {
  const params = new URLSearchParams({ screen });
  const id = feedbackMissionId(mission);
  if (id) params.set("mission", id);
  return `/api/feedback?${params}`;
}

export function githubFeedbackUrl(screen: FeedbackScreen, publicMissionId?: string) {
  const label = SCREEN_LABELS[screen];
  const sections = [`### Экран\n${label}`];
  if (publicMissionId) sections.push(`### Задача\n${publicMissionId}`);
  sections.push(
    "### Шаг\n<!-- На каком шаге возникла проблема? -->",
    "### Ожидание\n<!-- Что должно было произойти? -->",
    "### Фактический результат\n<!-- Что произошло? -->",
  );
  const url = new URL("https://github.com/Leshabeats/after-hours/issues/new");
  url.searchParams.set("title", `[Бета] ${label}`);
  url.searchParams.set("body", sections.join("\n\n"));
  return url.href;
}
