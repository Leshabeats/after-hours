import { randomUUID } from "node:crypto";
import { z } from "zod";
import { readOssLicense } from "./license.ts";
import { protectCounts, retainCounts } from "./measurements.ts";
import {
  discoveryIssueSchema,
  ISSUE_BATCH_SIZE,
  ISSUES_PER_PROJECT,
  issueIndexQuery,
  issueRepositorySchema,
  parseIssueIndex,
} from "./issues.ts";
import {
  buildSnapshot,
  selectPublicationCandidates,
  growthBaseline,
  classifyRepository,
  DAY,
  eligible,
  FORK_EXCEPTIONS,
} from "./ranking.ts";
import {
  ISSUE_MAX_AGE_MS,
  WORLD_TAGS,
  type DiscoveryStore,
  type DiscoveryWorld,
  type Observation,
  type StoredRepository,
} from "./types.ts";

const GAME_TOPICS = [
  "game-engine",
  "game-development",
  "game-assets",
  "emulator",
  "retrogaming",
  "linux-gaming",
  "steamos",
  "steam-deck",
  "proton",
  "game-tools",
];
const LEASE_MS = 120_000;
const MAX_CANDIDATES = 300;
// Reserve equal space for each topic and each created/pushed query window.
const MAX_QUERY_CANDIDATES = MAX_CANDIDATES / (GAME_TOPICS.length * 2);
const MAX_ENRICH = 40;
const MAX_REFRESH = 180;
const MAX_EXCLUDED_RETRIES = 18;
const slug = z
  .string()
  .regex(/^[A-Za-z0-9_.-]+$/)
  .max(100);
const publicVisibility = z.object({
  private: z.literal(false),
  visibility: z.literal("public").optional(),
});
const publicIdentity = z.object({ id: z.number().int().positive().safe() });
const repoSchema = z.object({
  private: z.literal(false),
  visibility: z.literal("public").optional(),
  id: z.number().int().positive().safe(),
  name: slug,
  owner: z.object({ login: slug }),
  description: z.string().max(20_000).nullable(),
  language: z.string().nullable(),
  topics: z.array(z.string()).default([]),
  stargazers_count: z.number().int().nonnegative().safe(),
  forks_count: z.number().int().nonnegative().safe(),
  created_at: z.string(),
  pushed_at: z.string().nullable(),
  archived: z.boolean(),
  fork: z.boolean(),
  disabled: z.boolean().default(false),
  mirror_url: z.string().nullable().optional(),
  size: z.number().nonnegative().optional(),
  license: z.unknown().optional(),
});

export function parseRepository(
  raw: unknown,
  now: number,
  source: string,
  world: DiscoveryWorld = "games",
): Observation | null {
  const parsed = repoSchema.safeParse(raw);
  if (!parsed.success) return null;
  const r = parsed.data;
  const createdAt = Date.parse(r.created_at),
    pushedAt = r.pushed_at ? Date.parse(r.pushed_at) : null;
  if (
    !Number.isFinite(createdAt) ||
    createdAt > now ||
    (pushedAt !== null && !Number.isFinite(pushedAt))
  )
    return null;
  const identity = {
    owner: r.owner.login,
    repo: r.name,
    description: r.description ?? "",
    topics: r.topics,
  };
  return {
    ...identity,
    isPublic: true,
    id: String(r.id),
    language: r.language,
    stars: r.stargazers_count,
    forks: r.forks_count,
    createdAt,
    pushedAt,
    observedAt: now,
    countsObservedAt: now,
    countsMeasured: true,
    archived: r.archived,
    fork: r.fork,
    mirror: Boolean(r.mirror_url),
    disabled: r.disabled || r.size === 0,
    tags: classifyRepository(identity, world),
    license: readOssLicense(r.license),
    source,
    releaseAt: null,
    mergedPrs: null,
    activityCheckedAt: null,
  };
}

const taskSchema = z.discriminatedUnion("kind", [
  z.object({
    kind: z.literal("search"),
    q: z.string().max(500),
    page: z.number().int().min(1).max(2),
  }),
  z.object({
    kind: z.literal("repo"),
    id: z.string().regex(/^\d+$/).optional(),
    owner: slug,
    repo: slug,
    preserveCounts: z.boolean().optional(),
  }),
  z.object({ kind: z.literal("activity"), id: z.string().regex(/^\d+$/) }),
  z.object({
    kind: z.literal("issues"),
    repositories: z.array(issueRepositorySchema).min(1).max(ISSUE_BATCH_SIZE),
  }),
]);
const checkpointSchema = z.object({
  version: z.literal(8),
  scanId: z.string().uuid(),
  startedAt: z.number(),
  index: z.number().int().nonnegative(),
  phase: z.enum(["metadata", "activity", "identity"]),
  tasks: z.array(taskSchema).max(400),
  ids: z.array(z.string()).max(MAX_CANDIDATES),
  identityIds: z.array(z.string().regex(/^\d+$/)).max(1500),
  admissions: z.record(z.string(), z.number().int().min(0).max(MAX_QUERY_CANDIDATES)),
  issues: z
    .record(
      z.string(),
      z.object({
        scope: z.string(),
        checkedAt: z.number().int().nonnegative(),
        issues: z.array(discoveryIssueSchema).max(ISSUES_PER_PROJECT),
      }),
    )
    .default({}),
});
type Checkpoint = z.infer<typeof checkpointSchema>;

class Pause extends Error {
  readonly retryAt: number;
  constructor(message: string, retryAt: number) {
    super(message);
    this.retryAt = retryAt;
  }
}
class Budget extends Error {}
class RepositoryUnavailable extends Error {}
type GitHubUsage = {
  requests: number;
  rateLimit?: { limit: number; remaining: number; resetAt: number };
};
export type CollectorResult = {
  status: "published" | "paused" | "partial" | "busy";
  requests: number;
  searchRequests: number;
  elapsedMs: number;
  githubUsage: Record<"core" | "search" | "graphql", GitHubUsage>;
  cards?: number;
  generatedAt?: number;
  retryAt?: number;
};
export type CollectorOptions = {
  store: DiscoveryStore;
  world?: DiscoveryWorld;
  collectIssues?: boolean;
  token?: string;
  fetchImpl?: typeof fetch;
  now?: () => number;
  sleep?: (ms: number) => Promise<void>;
  maxRequests?: number;
  maxSearchRequests?: number;
  maxDurationMs?: number;
};

function initialCheckpoint(
  repos: StoredRepository[],
  now: number,
  world: DiscoveryWorld,
): Checkpoint {
  const date = new Date(now - 30 * DAY).toISOString().slice(0, 10);
  const topics = world === "games" ? GAME_TOPICS : WORLD_TAGS[world].flatMap((tag) => tag.topics);
  const tasks: Checkpoint["tasks"] = topics.flatMap((topic) => [
    {
      kind: "search" as const,
      q: `topic:${topic} created:>=${date} fork:false archived:false is:public`,
      page: 1,
    },
    {
      kind: "search" as const,
      q: `topic:${topic} pushed:>=${date} fork:false archived:false is:public`,
      page: 1,
    },
  ]);
  // Eligible rows due before the next daily run take precedence over excluded rows.
  // Age still rotates the due queue when the catalog exceeds one invocation's budget.
  const due = (r: StoredRepository) =>
    eligible(r) && now - (r.countsObservedAt ?? r.observedAt) >= DAY;
  const ordered = [...repos].sort(
    (a, b) =>
      Number(due(b)) - Number(due(a)) ||
      (due(a)
        ? (a.countsObservedAt ?? a.observedAt) - (b.countsObservedAt ?? b.observedAt)
        : a.observedAt - b.observedAt) ||
      a.id.localeCompare(b.id),
  );
  // A permanently full eligible queue must not make temporary exclusions permanent.
  // Reserve 10% of the same budget, oldest check first; unused slots remain available.
  const retries = [...repos]
    .filter((r) => !eligible(r))
    .sort((a, b) => a.observedAt - b.observedAt || a.id.localeCompare(b.id))
    .slice(0, MAX_EXCLUDED_RETRIES);
  const retryIds = new Set(retries.map((r) => r.id));
  const refresh = [
    ...ordered.filter((r) => !retryIds.has(r.id)).slice(0, MAX_REFRESH - retries.length),
    ...retries,
  ];
  tasks.push(
    ...refresh.map((r) => ({ kind: "repo" as const, id: r.id, owner: r.owner, repo: r.repo })),
  );
  if (world === "games") {
    for (const full of FORK_EXCEPTIONS) {
      const [owner, repo] = full.split("/");
      tasks.push({ kind: "repo", owner, repo });
    }
  }
  return {
    version: 8,
    scanId: randomUUID(),
    startedAt: now,
    index: 0,
    phase: "metadata",
    tasks,
    ids: [],
    admissions: {},
    issues: {},
    identityIds: [],
  };
}

function unavailable(repo: StoredRepository, now: number): Observation {
  return {
    ...repo,
    disabled: true,
    isPublic: false,
    observedAt: now,
    countsObservedAt: repo.countsObservedAt ?? repo.observedAt,
    countsMeasured: false,
    countsSource: undefined,
    countsScanId: undefined,
  };
}

export async function collectDiscovery(options: CollectorOptions): Promise<CollectorResult> {
  const { store, world = "games" } = options;
  const now = options.now ?? Date.now;
  const sleep =
    options.sleep ?? ((ms: number) => new Promise((resolve) => setTimeout(resolve, ms)));
  const fetchImpl = options.fetchImpl ?? fetch;
  const started = now(),
    deadline = started + Math.min(options.maxDurationMs ?? 480_000, 480_000);
  const maxRequests = Math.min(options.maxRequests ?? 500, 500);
  const maxSearch = Math.min(options.maxSearchRequests ?? 40, 40);
  let requests = 0,
    nextRequestAt = started,
    nextSearchAt = started;
  const githubUsage: CollectorResult["githubUsage"] = {
    core: { requests: 0 },
    search: { requests: 0 },
    graphql: { requests: 0 },
  };
  const result = (status: CollectorResult["status"]): CollectorResult => ({
    status,
    requests,
    searchRequests: githubUsage.search.requests,
    elapsedMs: Math.max(0, now() - started),
    githubUsage,
  });
  const lease = await store.acquire(started, LEASE_MS);
  if (!lease) return result("busy");

  async function request(
    path: string,
    search = false,
    redirects = 0,
    query?: { query: string },
  ): Promise<unknown | null> {
    const wait = Math.max(nextRequestAt, search ? nextSearchAt : 0) - now();
    if (
      requests >= maxRequests ||
      (search && githubUsage.search.requests >= maxSearch) ||
      now() + Math.max(wait, 0) >= deadline
    )
      throw new Budget();
    if (wait > 0) await sleep(wait);
    const at = now();
    if (at >= deadline) throw new Budget();
    const usage = githubUsage[query ? "graphql" : search ? "search" : "core"];
    usage.requests++;
    requests++;
    nextRequestAt = at + 500;
    if (search) nextSearchAt = at + 3100;
    const headers: Record<string, string> = {
      Accept: "application/vnd.github+json",
      "User-Agent": "after-hours-discovery",
      "X-GitHub-Api-Version": "2022-11-28",
    };
    if (options.token) headers.Authorization = `Bearer ${options.token}`;
    if (query) headers["Content-Type"] = "application/json";
    let response: Response;
    try {
      response = await fetchImpl(`https://api.github.com${path}`, {
        headers,
        redirect: "manual",
        signal: AbortSignal.timeout(Math.max(1, Math.min(12_000, deadline - at))),
        ...(query ? { method: "POST", body: JSON.stringify(query) } : {}),
      });
    } catch {
      if (now() >= deadline) throw new Budget();
      throw new Pause("GitHub network unavailable", now() + 60_000);
    }
    const quotaHeaders = ["limit", "remaining", "reset"].map((key) =>
      response.headers.get(`x-ratelimit-${key}`),
    );
    if (quotaHeaders.every((value) => value !== null && /^\d+$/.test(value))) {
      const [limit, remaining, resetSeconds] = quotaHeaders.map(Number);
      const resetAt = resetSeconds * 1000;
      if ([limit, remaining, resetAt].every(Number.isSafeInteger) && remaining <= limit) {
        usage.rateLimit = { limit, remaining, resetAt };
      }
    }
    if ([301, 302, 307, 308].includes(response.status)) {
      const location = response.headers.get("location");
      const target = location ? new URL(location, "https://api.github.com") : null;
      const repositoryPath =
        /^\/(?:repos\/[A-Za-z0-9_.-]+\/[A-Za-z0-9_.-]+|repositories\/\d+)(?:\/(?:releases\/latest|pulls))?$/;
      if (
        search ||
        query ||
        redirects >= 3 ||
        !target ||
        target.origin !== "https://api.github.com" ||
        target.username ||
        target.password ||
        !repositoryPath.test(target.pathname)
      )
        throw new Pause("Unsupported GitHub repository redirect", now() + 15 * 60_000);
      // Charge each permitted redirect hop to the same request/time budget.
      return request(`${target.pathname}${target.search}`, false, redirects + 1);
    }
    if (response.status === 404) return null;
    if (response.status === 410 || response.status === 451) throw new RepositoryUnavailable();
    if (
      response.status === 429 ||
      (response.status === 403 &&
        (response.headers.get("x-ratelimit-remaining") === "0" ||
          response.headers.has("retry-after")))
    ) {
      const retry = response.headers.get("retry-after");
      const retryAt = retry
        ? /^\d+$/.test(retry)
          ? now() + Number(retry) * 1000
          : Date.parse(retry)
        : 0;
      const reset = Number(response.headers.get("x-ratelimit-reset") ?? 0) * 1000;
      throw new Pause(
        "GitHub rate limited",
        Math.max(
          now() + 60_000,
          Number.isFinite(retryAt) ? retryAt : 0,
          Number.isFinite(reset) ? reset : 0,
        ),
      );
    }
    if (!response.ok)
      throw new Pause(
        `GitHub HTTP ${response.status}`,
        now() + (response.status >= 500 ? 60_000 : 15 * 60_000),
      );
    let payload: unknown;
    try {
      payload = await response.json();
    } catch {
      if (now() >= deadline) throw new Budget();
      throw new Pause("Invalid GitHub response", now() + 60_000);
    }
    if (query) {
      const errors = z
        .object({
          errors: z.array(z.object({ type: z.string().optional() })).optional(),
        })
        .safeParse(payload).data?.errors;
      if (errors?.some(({ type }) => type === "RATE_LIMITED")) {
        const reset = Number(response.headers.get("x-ratelimit-reset") ?? 0) * 1000;
        throw new Pause("GitHub rate limited", Math.max(now() + 60_000, reset || 0));
      }
    }
    return payload;
  }

  try {
    const existing = await store.repositories();
    let cp =
      lease.checkpoint === null ||
      (typeof lease.checkpoint === "object" &&
        "version" in lease.checkpoint &&
        [1, 2, 3, 4, 5, 6, 7].includes(Number(lease.checkpoint.version)))
        ? initialCheckpoint(existing, started, world)
        : checkpointSchema.parse(lease.checkpoint);
    if (cp.index > cp.tasks.length) throw new Error("Invalid discovery checkpoint");
    // A multi-day interrupted scan restarts its date windows; prior writes remain idempotent.
    if (now() - cp.startedAt > 2 * DAY) cp = initialCheckpoint(existing, now(), world);
    await store.save(lease, now(), LEASE_MS, [], cp);
    let repos = new Map(existing.map((repo) => [repo.id, repo]));
    while (true) {
      while (cp.index < cp.tasks.length) {
        if (now() >= deadline) throw new Budget();
        const task = cp.tasks[cp.index];
        const observations: Observation[] = [];
        try {
          if (task.kind === "search") {
            const raw = await request(
              `/search/repositories?per_page=30&sort=updated&order=desc&page=${task.page}&q=${encodeURIComponent(task.q)}`,
              true,
            );
            const result = z
              .object({
                items: z.array(z.unknown()).max(30),
                incomplete_results: z.boolean(),
                total_count: z.number().nonnegative(),
              })
              .parse(raw);
            if (result.incomplete_results)
              throw new Pause("GitHub search incomplete; checkpoint retained", now() + 15 * 60_000);
            for (const item of result.items) {
              if (!publicVisibility.safeParse(item).success) {
                const identity = publicIdentity.safeParse(item);
                const old = identity.success ? repos.get(String(identity.data.id)) : undefined;
                if (old) observations.push(unavailable(old, now()));
                continue;
              }
              const repo = parseRepository(item, now(), task.q, world);
              if (!repo) continue;
              repo.countsSource = "search";
              repo.countsScanId = cp.scanId;
              // Preserve exclusion updates for existing IDs, but do not ingest unrelated repositories.
              if (!eligible(repo) && !repos.has(repo.id)) continue;
              // Existing IDs (including overlap from earlier queries) need no new slot.
              // Persist admissions with the cursor so a retry cannot reset a topic's budget.
              if (!repos.has(repo.id) && !cp.ids.includes(repo.id)) {
                const admitted = cp.admissions[task.q] ?? 0;
                if (admitted >= MAX_QUERY_CANDIDATES || cp.ids.length >= MAX_CANDIDATES) continue;
                cp.ids.push(repo.id);
                cp.admissions[task.q] = admitted + 1;
              }
              observations.push(repo);
            }
            if (
              task.page === 1 &&
              result.total_count > 30 &&
              cp.tasks.filter((t) => t.kind === "search").length < 40
            ) {
              cp.tasks.push({ ...task, page: 2 });
            }
          } else if (task.kind === "repo") {
            const old = task.id
              ? repos.get(task.id)
              : [...repos.values()].find(
                  (r) =>
                    `${r.owner}/${r.repo}`.toLowerCase() ===
                    `${task.owner}/${task.repo}`.toLowerCase(),
                );
            // Stable IDs remain authoritative even when an old slug is reused.
            const id = task.id ?? old?.id;
            const raw = await request(
              id ? `/repositories/${id}` : `/repos/${task.owner}/${task.repo}`,
            );
            const confirmedPublic = publicVisibility.safeParse(raw).success;
            let repo = !confirmedPublic
              ? old
                ? unavailable(old, now())
                : null
              : parseRepository(raw, now(), "refresh", world);
            if (confirmedPublic && !repo) throw new Error("Invalid GitHub repository metadata");
            if (repo && id && repo.id !== id)
              throw new Error("GitHub repository identity mismatch");
            if (repo?.isPublic === true) {
              repo.identityVerified = Boolean(id);
              repo.countsSource = id ? "repository" : "search";
              repo.countsScanId = cp.scanId;
            }
            // Retain only a fresh authoritative sample from any scan.
            // Search or unmarked samples always yield to these stable-ID counts.
            // Identity-only updates must not move a retained baseline window.
            // Recheck the strict age bound after the response, including resumes.
            if (
              task.preserveCounts &&
              old &&
              eligible(old) &&
              repo?.isPublic === true &&
              old.countsSource === "repository" &&
              now() - (old.countsObservedAt ?? old.observedAt) <= 2 * DAY
            ) {
              repo = retainCounts(repo, old);
            }
            if (repo) observations.push(repo);
          } else if (task.kind === "issues") {
            const payload = await request("/graphql", false, 0, issueIndexQuery(task.repositories));
            const checkedAt = now();
            const entries = parseIssueIndex(payload, task.repositories, checkedAt);
            const rechecks = entries.flatMap(({ revalidate }) => (revalidate ? [revalidate] : []));
            if (rechecks.length) {
              // Persist the next stable-ID requests with the completed issue batch. A
              // resume must pick up those checks instead of retrying the stale slugs.
              const ids = new Set(rechecks.map(({ id }) => id));
              cp.identityIds = cp.identityIds.filter((id) => !ids.has(id));
              cp.tasks.splice(
                cp.index + 1,
                0,
                ...rechecks.map((reference) => ({
                  kind: "repo" as const,
                  ...reference,
                  preserveCounts: true,
                })),
              );
            }
            for (const entry of entries) {
              if (entry.issues === null) {
                const previous = repos.get(entry.id);
                if (previous) observations.push(unavailable(previous, checkedAt));
                delete cp.issues[entry.id];
              } else {
                cp.issues[entry.id] = { scope: entry.scope, checkedAt, issues: entry.issues };
              }
            }
          } else {
            const repo = repos.get(task.id);
            if (repo && eligible(repo)) {
              const release = await request(`/repositories/${repo.id}/releases/latest`);
              const pulls = await request(
                `/repositories/${repo.id}/pulls?state=closed&sort=updated&direction=desc&per_page=30`,
              );
              const releaseData =
                release === null
                  ? null
                  : z
                      .object({
                        published_at: z.string().nullable(),
                        draft: z.boolean(),
                        prerelease: z.boolean(),
                      })
                      .parse(release);
              const rows =
                pulls === null
                  ? null
                  : z
                      .array(
                        z.object({
                          merged_at: z.string().nullable(),
                          user: z.object({ type: z.string(), login: z.string() }).nullable(),
                        }),
                      )
                      .max(100)
                      .parse(pulls);
              const releaseAt =
                releaseData &&
                !releaseData.draft &&
                !releaseData.prerelease &&
                releaseData.published_at
                  ? Date.parse(releaseData.published_at)
                  : null;
              const mergedPrs =
                rows === null
                  ? null
                  : rows.filter(
                      (pr) =>
                        pr.user?.type === "User" &&
                        !pr.user.login.endsWith("[bot]") &&
                        pr.merged_at &&
                        Date.parse(pr.merged_at) >= now() - 30 * DAY &&
                        Date.parse(pr.merged_at) <= now(),
                    ).length;
              observations.push({
                ...repo,
                releaseAt: releaseAt !== null && Number.isFinite(releaseAt) ? releaseAt : null,
                mergedPrs,
                activityCheckedAt: now(),
                countsMeasured: false,
                identityVerified: false,
              });
            }
          }
        } catch (error) {
          if (
            !(error instanceof RepositoryUnavailable) ||
            task.kind === "search" ||
            task.kind === "issues"
          )
            throw error;
          const previous =
            task.kind === "activity"
              ? repos.get(task.id)
              : task.id
                ? repos.get(task.id)
                : [...repos.values()].find(
                    (repo) =>
                      `${repo.owner}/${repo.repo}`.toLowerCase() ===
                      `${task.owner}/${task.repo}`.toLowerCase(),
                  );
          if (previous) observations.push(unavailable(previous, now()));
        }
        for (let i = 0; i < observations.length; i++) {
          observations[i] = protectCounts(repos.get(observations[i].id), observations[i]);
        }
        // A later search page may overwrite metadata obtained by an earlier ID
        // request. Its old confirmation must not authorize the replacement body.
        if (task.kind === "search" || (task.kind === "repo" && !task.id)) {
          const changed = new Set(observations.map((r) => r.id));
          cp = { ...cp, identityIds: cp.identityIds.filter((id) => !changed.has(id)) };
        }
        // Search/slug responses discover candidates; only stable-ID metadata requests
        // confirm identity for publication, including replacement winners.
        if (task.kind === "repo" && task.id) {
          const confirmed = observations.filter((r) => r.isPublic === true).map((r) => r.id);
          cp = { ...cp, identityIds: [...new Set([...cp.identityIds, ...confirmed])] };
        }
        cp = { ...cp, index: cp.index + 1 };
        await store.save(lease, now(), LEASE_MS, observations, cp);
        // Track known IDs locally; reload canonical carried activity once per phase.
        // Avoid reading the entire catalog after every individual repository request.
        for (const observation of observations) {
          const previous = repos.get(observation.id);
          if (!previous || previous.observedAt <= observation.observedAt)
            repos.set(observation.id, {
              ...observation,
              firstSeenAt: previous?.firstSeenAt ?? observation.observedAt,
            });
        }
      }
      if (cp.phase === "metadata") {
        repos = new Map((await store.repositories()).map((repo) => [repo.id, repo]));
        const history = await store.metrics(now() - 11 * DAY);
        const ready = new Set(
          [...repos.values()].filter((r) => growthBaseline(r, history)).map((r) => r.id),
        );
        const candidates = [...repos.values()]
          .filter((r) => eligible(r) && now() - (r.countsObservedAt ?? r.observedAt) <= 2 * DAY)
          .sort(
            (a, b) =>
              Number(ready.has(b.id)) - Number(ready.has(a.id)) ||
              (a.activityCheckedAt ?? a.firstSeenAt) - (b.activityCheckedAt ?? b.firstSeenAt) ||
              a.firstSeenAt - b.firstSeenAt ||
              a.id.localeCompare(b.id),
          )
          .slice(0, MAX_ENRICH);
        cp = {
          ...cp,
          phase: "activity",
          index: 0,
          tasks: candidates.map((r) => ({ kind: "activity", id: r.id })),
        };
        await store.save(lease, now(), LEASE_MS, [], cp);
        continue;
      }
      const current = await store.repositories();
      const metrics = await store.metrics(now() - 11 * DAY);
      if (cp.phase === "activity") {
        // Validate only the bounded publication candidates, including fresh rows outside
        // the rotating refresh budget. Cached slugs must never decide repository identity.
        const candidates = selectPublicationCandidates(current, metrics, now(), world);
        cp = {
          ...cp,
          phase: "identity",
          index: 0,
          tasks: candidates.map((r) => ({
            kind: "repo",
            id: r.id,
            owner: r.owner,
            repo: r.repo,
            preserveCounts: now() - r.observedAt <= 2 * DAY,
          })),
        };
        await store.save(lease, now(), LEASE_MS, [], cp);
        continue;
      }
      const verified = new Set(cp.identityIds);
      const evaluatedAt = now();
      const desired = selectPublicationCandidates(current, metrics, evaluatedAt, world);
      const desiredIds = new Set(desired.map((card) => card.id));
      const unverified = desired.filter(
        (card) => !verified.has(card.id) || evaluatedAt - card.observedAt > 2 * DAY,
      );
      if (unverified.length) {
        // Expiry, revocation or changed tags can expose other ranked cards. Plan
        // validation from actual measurements, including missing-tag retries that
        // expired during the previous batch, not a future baseline. Keep the
        // desired winners' receipts; evicted IDs must be validated if chosen later.
        // Each batch has at most 100 tasks and shares the same request/time budget.
        cp = {
          ...cp,
          index: 0,
          identityIds: cp.identityIds.filter((id) => desiredIds.has(id)),
          tasks: unverified.map((r) => ({
            kind: "repo",
            id: r.id,
            owner: r.owner,
            repo: r.repo,
            preserveCounts: evaluatedAt - r.observedAt <= 2 * DAY,
          })),
        };
        await store.save(lease, now(), LEASE_MS, [], cp);
        continue;
      }
      const snapshot = buildSnapshot(current, metrics, evaluatedAt, world);
      const urls = new Set(snapshot.cards.map((card) => card.url.toLowerCase()));
      if (urls.size !== snapshot.cards.length) {
        // Conflicting upstream metadata must be retried, never settled by score or slug dedupe.
        cp = {
          ...cp,
          index: 0,
          identityIds: cp.identityIds.filter((id) => desiredIds.has(id)),
          tasks: snapshot.cards.map((r) => ({
            kind: "repo",
            id: r.id,
            owner: r.owner,
            repo: r.repo,
            preserveCounts: now() - r.observedAt <= 2 * DAY,
          })),
        };
        await store.save(lease, now(), LEASE_MS, [], cp);
        throw new Pause("Conflicting GitHub repository identities", now() + 60_000);
      }
      if (options.collectIssues) {
        const scope = (card: { owner: string; repo: string }) =>
          `${card.owner}/${card.repo}`.toLowerCase();
        // Replacement winners and renamed repositories get their own issue checks.
        cp.issues = Object.fromEntries(
          Object.entries(cp.issues).filter(([id]) => desiredIds.has(id)),
        );
        const pending = snapshot.cards.filter((card) => {
          const checked = cp.issues[card.id];
          return (
            !checked ||
            checked.scope !== scope(card) ||
            evaluatedAt - checked.checkedAt >= ISSUE_MAX_AGE_MS
          );
        });
        if (pending.length) {
          const tasks: Checkpoint["tasks"] = [];
          for (let offset = 0; offset < pending.length; offset += ISSUE_BATCH_SIZE) {
            tasks.push({
              kind: "issues",
              repositories: pending
                .slice(offset, offset + ISSUE_BATCH_SIZE)
                .map(({ id, owner, repo }) => ({ id, owner, repo })),
            });
          }
          cp = { ...cp, index: 0, tasks };
          await store.save(lease, now(), LEASE_MS, [], cp);
          continue;
        }
        for (const card of snapshot.cards) card.issues = cp.issues[card.id].issues;
        snapshot.issuesIndexed = true;
      }
      await store.publish(lease, now(), snapshot);
      return {
        ...result("published"),
        cards: snapshot.cards.length,
        generatedAt: snapshot.generatedAt,
      };
    }
  } catch (error) {
    const paused = error instanceof Pause;
    // Never include response bodies, credentials, or arbitrary upstream errors in persisted diagnostics.
    const reason =
      error instanceof Budget
        ? "Run budget exhausted"
        : paused
          ? error.message
          : "Discovery scan failed";
    await store.release(lease, now(), reason, paused ? error.retryAt : undefined);
    if (!(error instanceof Budget) && !paused) throw new Error(reason, { cause: error });
    return {
      ...result(paused ? "paused" : "partial"),
      ...(paused ? { retryAt: error.retryAt } : {}),
    };
  }
}
