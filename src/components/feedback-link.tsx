import { feedbackPath, type FeedbackScreen } from "@/lib/feedback";

export function FeedbackLink({ screen, mission }: { screen: FeedbackScreen; mission?: string }) {
  return (
    <a
      href={feedbackPath(screen, mission)}
      target="_blank"
      rel="noreferrer"
      className="mt-4 inline-block text-sm text-muted underline underline-offset-4 hover:text-fg"
    >
      Сообщить о проблеме
    </a>
  );
}
