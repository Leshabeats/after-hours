import { RefreshCw } from "lucide-react";

export function RefreshButton({
  pending,
  refresh,
  label,
}: {
  pending: boolean;
  refresh: () => void;
  label: string;
}) {
  return (
    <button
      type="button"
      disabled={pending}
      aria-busy={pending}
      aria-label={label}
      title={label}
      onClick={() => refresh()}
      className="inline-flex items-center gap-2 min-h-9 rounded-sm py-1 text-sm text-muted hover:text-fg disabled:opacity-70"
    >
      <RefreshCw
        size={15}
        aria-hidden="true"
        className={pending ? "motion-safe:animate-spin" : ""}
      />
      {pending ? "Обновляем…" : "Обновить"}
    </button>
  );
}
