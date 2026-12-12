/** Share only work that is currently pending. Never keep a failed promise as a result. */
export function singleFlight<T>() {
  const pending = new Map<string, Promise<T>>();
  return (key: string, load: () => Promise<T>) => {
    const running = pending.get(key);
    if (running) return running;
    const work = Promise.resolve()
      .then(load)
      .finally(() => pending.delete(key));
    pending.set(key, work);
    return work;
  };
}

export function remember<T>(cache: Map<string, T>, key: string, value: T, limit: number) {
  cache.delete(key);
  if (cache.size >= limit) cache.delete(cache.keys().next().value!);
  cache.set(key, value);
}
