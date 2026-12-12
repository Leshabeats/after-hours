import { TriangleAlert } from "lucide-react";

function Recovery({ missing = false }: { missing?: boolean }) {
  return (
    <main className="flex min-h-dvh flex-col items-center justify-center gap-4 bg-bg px-6 text-center text-fg">
      <TriangleAlert className="size-9 text-accent" aria-hidden="true" strokeWidth={1.75} />
      <h1 className="font-display text-4xl">
        {missing ? "Страница не найдена" : "Не удалось загрузить страницу"}
      </h1>
      <p className="max-w-md text-sm text-muted">
        {missing
          ? "Проверь адрес или выбери задачу из подборки."
          : "Проверь соединение и попробуй ещё раз."}
      </p>
      <div className="flex flex-wrap items-center justify-center gap-5">
        {!missing && (
          <button
            type="button"
            className="night-link min-h-11"
            onClick={() => window.location.reload()}
          >
            Попробовать снова
          </button>
        )}
        <a className="night-link min-h-11" href="/#tasks">
          К задачам
        </a>
      </div>
    </main>
  );
}

export function AppErrorComponent() {
  return <Recovery />;
}
export function PageNotFound() {
  return <Recovery missing />;
}
