type Window = { reset: number; remaining: number };
const windows = new WeakMap<typeof fetch, Map<"core" | "search", Window>>();
const interactiveReserve = 12;

/** Honor GitHub's anonymous quotas independently of authenticated discovery.
 * Preserve the final requests for explicit issue reads and MCP verification.
 * Out-of-order responses can only lower a quota in the same reset window. */
export async function publicGithubFetch(
  url: string,
  init: RequestInit,
  fetchImpl: typeof fetch = fetch,
  optional = false,
) {
  const bucket = new URL(url).pathname.startsWith("/search/") ? "search" : "core";
  let state = windows.get(fetchImpl);
  if (!state) {
    state = new Map();
    windows.set(fetchImpl, state);
  }
  const now = Date.now();
  const current = state.get(bucket);
  if (current && current.reset > now) {
    if (current.remaining <= (optional ? interactiveReserve : 0)) {
      return new Response(null, {
        status: 429,
        headers: {
          "retry-after": String(Math.ceil((current.reset - now) / 1000)),
          "x-ratelimit-reset": String(Math.ceil(current.reset / 1000)),
          "x-ratelimit-remaining": "0",
        },
      });
    }
    current.remaining--;
  }
  const res = await fetchImpl(url, init);
  const remaining = res.headers.get("x-ratelimit-remaining");
  const retry = Number(res.headers.get("retry-after"));
  const limited = res.status === 429 || (res.status === 403 && (remaining === "0" || retry > 0));
  const reset = Math.max(
    (Number(res.headers.get("x-ratelimit-reset")) || 0) * 1000,
    limited && retry > 0 ? now + retry * 1000 : 0,
  );
  const next: Window = {
    reset: limited && reset <= now ? now + 60000 : reset,
    remaining: limited ? 0 : Number(remaining ?? NaN),
  };
  const prior = state.get(bucket);
  if (limited && prior && prior.reset > next.reset) next.reset = prior.reset;
  if (
    Number.isSafeInteger(next.reset) &&
    next.reset > now &&
    Number.isSafeInteger(next.remaining) &&
    (!prior ||
      next.reset > prior.reset ||
      (next.reset === prior.reset && next.remaining < prior.remaining))
  ) {
    state.set(bucket, next);
  }
  return res;
}
