import { useCallback, useEffect, useRef, useState } from "react";
import { toast } from "sonner";

/** Keep the current screen visible during refresh. A previous route cannot replace new loader data. */
export function useRefresh<T>(initial: T, load: (manual: boolean) => Promise<T>, interval: number) {
  const [result, setResult] = useState<{ source: T; value: T }>();
  const [pending, setPending] = useState(false);
  const generation = useRef(0);
  const running = useRef(false);
  const last = useRef(0);
  const fetchCurrent = useRef(load);
  useEffect(() => {
    fetchCurrent.current = load;
  }, [load]);
  const refresh = useCallback(
    async (manual = true) => {
      if (running.current) return;
      const turn = generation.current;
      running.current = true;
      setPending(true);
      try {
        const value = await fetchCurrent.current(manual);
        if (turn === generation.current) setResult({ source: initial, value });
      } catch {
        if (turn === generation.current && manual)
          toast("Не удалось обновить данные. Попробуй ещё раз.");
      } finally {
        if (turn === generation.current) {
          last.current = Date.now();
          running.current = false;
          setPending(false);
        }
      }
    },
    [initial],
  );
  useEffect(() => {
    const turn = generation.current;
    last.current = Date.now();
    setPending(false);
    const visible = () => {
      if (!document.hidden && Date.now() - last.current >= interval - 1000) void refresh(false);
    };
    const timer = setInterval(visible, Math.min(interval, 60000));
    document.addEventListener("visibilitychange", visible);
    window.addEventListener("focus", visible);
    return () => {
      generation.current = turn + 1;
      running.current = false;
      clearInterval(timer);
      document.removeEventListener("visibilitychange", visible);
      window.removeEventListener("focus", visible);
    };
  }, [interval, refresh]);
  return { value: result && result.source === initial ? result.value : initial, pending, refresh };
}
