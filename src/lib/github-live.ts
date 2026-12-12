import { publicGithubFetch } from "./github-quota.ts";
import { remember, singleFlight } from "./single-flight.ts";
import { describeResearchIssue } from "./discovery/issues.ts";
import type { TaskCheck } from "./discovery/task-check.ts";
import type { DiscoveryLoad } from "./discovery/types.ts";
import { SEED_MISSIONS, findSeed } from "./seed.ts";
import {
  ecosystemProjects,
  findCatalogRepo,
  libraryPicks,
  worldProjects,
  MIN_STARS,
  type CatalogRepo,
  type CategoryId,
  type LanguageId,
} from "./catalog.ts";
import { hasLibraryManifest, isLibraryCatalogNoise } from "./library-filter.ts";
import { repoSearchQualifier } from "./github-slug.ts";
import {
  FRESH_LIMIT,
  issueClosedByMergedPull,
  mergedIssueNumbers,
  type ClosingIssue,
  type TimelineEvent,
} from "./issue-slice.ts";
import {
  classifyKind,
  decodeEntities,
  excerptOf,
  missionId,
  validIssueNumber,
  type Mission,
} from "./kinds.ts";

const CACHE_MS = 5 * 60 * 1000;
const ISSUE_CACHE_MS = 60_000;
const PROJECT_TIMEOUT_MS = 3500;
const CLOSING_TIMEOUT_MS = 1500;
const fetchOnce = {
  project: singleFlight<ProjectCard>(),
  libraries: singleFlight<ProjectCard[]>(),
  repository: singleFlight<RepoMissions>(),
  issue: singleFlight<Mission>(),
};
const PROJECT_CACHE_MS = 6 * 60 * 60 * 1000;
const cache = new Map<
  string,
  {
    at: number;
    missions: Mission[];
    live: boolean;
    issueTotal: number | null;
    prTotal: number | null;
    filterSkipped: boolean;
  }
>();
/** Bodies opened one at a time. They must not satisfy the repository list cache. */
const openedMissions = new Map<string, { at: number; mission: Mission }>();
const recentlyRemoved = new Map<string, number>();
function pendingClosure(mission: Mission) {
  const at = recentlyRemoved.get(mission.id.toLowerCase());
  return at !== undefined && Date.now() - at < CACHE_MS;
}
const projectCache = new Map<string, { at: number; card: ProjectCard }>();

export type ProjectCard = CatalogRepo & {
  description: string;
  logoUrl: string;
  stars: number | null;
  language: string | null;
  url: string;
  live: boolean;
};

export type ProjectShelf = {
  discovery?: DiscoveryLoad;
  ecosystem: ProjectCard[];
  direction: ProjectCard[];
  libraries: ProjectCard[];
  live: boolean;
};

type GhUser = { login?: string; type?: string } | null;
type GhLabel = string | { name?: string };
type GhItem = {
  title?: string;
  number?: number;
  html_url?: string;
  body?: string | null;
  comments?: number;
  created_at?: string;
  updated_at?: string;
  pull_request?: { merged_at?: string | null } | null;
  state?: string;
  locked?: boolean;
  assignee?: unknown;
  assignees?: unknown[];
  labels?: GhLabel[];
  user?: GhUser;
  repository_url?: string;
};

export type CatalogQuery = {
  category: CategoryId;
  language?: LanguageId;
};

function headers(graph = false): HeadersInit {
  const h: Record<string, string> = {
    Accept: "application/vnd.github+json",
    "User-Agent": "after-hours-oss",
    "X-GitHub-Api-Version": "2022-11-28",
  };
  const token = process.env.GITHUB_TOKEN;
  // Browser-facing REST reads must never inherit a token’s private repository access.
  if (graph && token) h.Authorization = `Bearer ${token}`;
  return h;
}

function readGithub(
  url: string,
  signal = AbortSignal.timeout(PROJECT_TIMEOUT_MS),
  optional = false,
) {
  return publicGithubFetch(url, { headers: headers(), redirect: "error", signal }, fetch, optional);
}

function labelNames(labels: GhLabel[] | undefined): string[] {
  if (!labels) return [];
  return labels.map((l) => (typeof l === "string" ? l : (l.name ?? ""))).filter(Boolean);
}

function isNoise(item: GhItem): boolean {
  const title = (item.title ?? "").toLowerCase();
  const user = (item.user?.login ?? "").toLowerCase();
  if (!item.title?.trim() || !item.number || !validIssueNumber(item.number)) return true;
  if (user.includes("[bot]") || item.user?.type === "Bot" || user === "dependabot") return true;
  if (/dependency dashboard|version packages|chore\(deps\)|renovate/.test(title)) {
    return true;
  }
  return false;
}

function parseRepo(item: GhItem, fallbackUrl: string): { owner: string; repo: string } {
  const fromApi = item.repository_url?.match(/repos\/([^/]+)\/([^/]+)$/);
  if (fromApi) return { owner: fromApi[1], repo: fromApi[2] };
  const fromHtml = fallbackUrl.match(/github\.com\/([^/]+)\/([^/]+)/);
  if (fromHtml) return { owner: fromHtml[1], repo: fromHtml[2] };
  return { owner: "unknown", repo: "unknown" };
}

function toMission(item: GhItem, live: boolean, language: string): Mission | null {
  if (!item.title?.trim() || !item.number || !validIssueNumber(item.number)) return null;
  const isPr = Boolean(item.pull_request) || (item.html_url ?? "").includes("/pull/");
  const url =
    item.html_url ??
    `https://github.com/unknown/unknown/${isPr ? "pull" : "issues"}/${item.number}`;
  const { owner, repo } = parseRepo(item, url);
  const body = decodeEntities(item.body ?? "").slice(0, 8000);
  const labels = labelNames(item.labels);
  const createdAt = item.created_at ?? new Date().toISOString();
  return {
    id: missionId(owner, repo, item.number),
    owner,
    repo,
    number: item.number,
    title: decodeEntities(item.title),
    body,
    excerpt: excerptOf(body),
    url:
      "https://github.com/" +
      owner +
      "/" +
      repo +
      "/" +
      (isPr ? "pull" : "issues") +
      "/" +
      item.number,
    githubState: item.pull_request?.merged_at
      ? "merged"
      : item.state === "closed"
        ? "closed"
        : item.state === "open"
          ? "open"
          : undefined,
    assigned: Boolean(item.assignee || item.assignees?.length),
    locked: item.locked === true,
    checkedAt: Date.now(),
    labels,
    comments: item.comments ?? 0,
    updatedAt: item.updated_at ?? item.created_at ?? "",
    createdAt,
    isPr,
    author: item.user?.login ?? "",
    kind: classifyKind({ title: item.title, labels, isPr, createdAt }),
    language,
    live,
  };
}

async function searchIssues(
  q: string,
  perPage: number,
): Promise<{ items: GhItem[]; total: number | null }> {
  const url = `https://api.github.com/search/issues?per_page=${perPage}&sort=updated&order=desc&q=${encodeURIComponent(q)}`;
  const res = await readGithub(url);
  if (!res.ok) {
    throw new Error(`GitHub issue search ${res.status}`);
  }
  const json = (await res.json()) as { items?: GhItem[]; total_count?: number };
  return {
    items: json.items ?? [],
    total: typeof json.total_count === "number" ? json.total_count : null,
  };
}

function staticCard(spec: CatalogRepo): ProjectCard {
  return {
    ...spec,
    description: spec.blurb,
    logoUrl: `https://github.com/${spec.owner}.png`,
    stars: null,
    language: null,
    url: `https://github.com/${spec.owner}/${spec.repo}`,
    live: false,
  };
}

function projectKey(owner: string, repo: string) {
  return `${owner}/${repo}`.toLowerCase();
}

async function fetchProject(spec: CatalogRepo): Promise<ProjectCard> {
  const key = projectKey(spec.owner, spec.repo);
  return fetchOnce.project(key, () => readProject(key, spec));
}
async function readProject(key: string, spec: CatalogRepo): Promise<ProjectCard> {
  const hit = projectCache.get(key);
  if (hit && Date.now() - hit.at < PROJECT_CACHE_MS) return hit.card;
  try {
    const res = await readGithub(
      `https://api.github.com/repos/${spec.owner}/${spec.repo}`,
      undefined,
      true,
    );
    if (!res.ok) return staticCard(spec);
    const json = (await res.json()) as {
      private?: boolean;
      visibility?: string;
      description?: string | null;
      stargazers_count?: number;
      language?: string | null;
      owner?: { avatar_url?: string };
      html_url?: string;
    };
    if (json.private || (json.visibility && json.visibility !== "public")) return staticCard(spec);
    const card: ProjectCard = {
      ...spec,
      description: json.description?.trim() || spec.blurb,
      logoUrl: json.owner?.avatar_url || `https://github.com/${spec.owner}.png`,
      stars: json.stargazers_count ?? null,
      language: json.language ?? null,
      url: json.html_url || `https://github.com/${spec.owner}/${spec.repo}`,
      live: true,
    };
    remember(projectCache, key, { at: Date.now(), card }, 512);
    return card;
  } catch {
    return staticCard(spec);
  }
}

const libraryCache = new Map<string, { at: number; cards: ProjectCard[] }>();

async function rootFileNames(owner: string, repo: string): Promise<string[] | null> {
  try {
    const res = await readGithub(
      `https://api.github.com/repos/${owner}/${repo}/contents/`,
      undefined,
      true,
    );
    if (!res.ok) return null;
    const json = (await res.json()) as { name?: string }[];
    if (!Array.isArray(json)) return null;
    return json.map((entry) => entry.name ?? "").filter(Boolean);
  } catch {
    return null;
  }
}

async function searchLibraries(language: string): Promise<ProjectCard[]> {
  const hit = libraryCache.get(language);
  if (hit && Date.now() - hit.at < CACHE_MS) return hit.cards;
  const q = [
    `language:${language}`,
    `stars:>=${MIN_STARS}`,
    "fork:false",
    "archived:false",
    "-topic:awesome",
    "-topic:algorithm",
    "-topic:algorithms",
    "-topic:leetcode",
    "-topic:interview",
    "-topic:tutorial",
    "-topic:learning",
    "-topic:cheatsheet",
    "-topic:roadmap",
  ].join(" ");
  const url = `https://api.github.com/search/repositories?per_page=30&sort=stars&order=desc&q=${encodeURIComponent(q)}`;
  const res = await readGithub(url);
  if (!res.ok) throw new Error(`GitHub repo search ${res.status}`);
  const json = (await res.json()) as {
    items?: {
      name?: string;
      private?: boolean;
      visibility?: string;
      description?: string | null;
      stargazers_count?: number;
      language?: string | null;
      html_url?: string;
      topics?: string[];
      owner?: { login?: string; avatar_url?: string };
    }[];
  };
  const candidates = (json.items ?? []).flatMap((item) => {
    const owner = item.owner?.login;
    const repo = item.name;
    if (
      !owner ||
      !repo ||
      !repoSearchQualifier(owner, repo) ||
      item.private !== false ||
      (item.visibility && item.visibility !== "public")
    )
      return [];
    if (
      isLibraryCatalogNoise({
        name: repo,
        description: item.description,
        topics: item.topics,
      })
    ) {
      return [];
    }
    const card: ProjectCard = {
      owner,
      repo,
      blurb: item.description?.trim() || repo,
      description: item.description?.trim() || repo,
      logoUrl: item.owner?.avatar_url || `https://github.com/${owner}.png`,
      stars: item.stargazers_count ?? null,
      language: item.language ?? language,
      url: item.html_url || `https://github.com/${owner}/${repo}`,
      live: true,
    };
    return [card];
  });
  const checked = await Promise.all(
    candidates.slice(0, 16).map(async (card) => {
      const files = await rootFileNames(card.owner, card.repo);
      if (files && !hasLibraryManifest(files)) return null;
      return card;
    }),
  );
  const cards = checked.filter((card): card is ProjectCard => Boolean(card)).slice(0, 12);
  libraryCache.set(language, { at: Date.now(), cards });
  return cards;
}

function sameLanguage(card: ProjectCard, language: string) {
  return card.language?.toLowerCase() === language.toLowerCase();
}

export async function loadProjects(query: CatalogQuery): Promise<ProjectShelf> {
  const worldPromise = Promise.all(worldProjects(query.category).map((spec) => fetchProject(spec)));
  if (!query.language) {
    const world = await worldPromise;
    return {
      ecosystem: [],
      direction: world,
      libraries: [],
      live: world.some((project) => project.live),
    };
  }

  const lang = query.language;
  const [world, ecosystem, found] = await Promise.all([
    worldPromise,
    Promise.all(ecosystemProjects(lang).map(fetchProject)),
    fetchOnce.libraries(lang, () => searchLibraries(lang)).catch(() => []),
  ]);
  const picks = libraryPicks(query.language).map((spec) => staticCard(spec));
  const seen = new Set(
    [...ecosystem, ...world, ...picks].map((project) => projectKey(project.owner, project.repo)),
  );
  const direction = world.filter((project) => sameLanguage(project, query.language!));
  const libraries = [
    ...picks,
    ...found.filter((project) => !seen.has(projectKey(project.owner, project.repo))),
  ];
  const all = [...ecosystem, ...direction, ...libraries];
  return {
    ecosystem,
    direction,
    libraries,
    live: all.some((project) => project.live),
  };
}

type ClosingLookup = { failed: boolean; merged: Set<number> };

async function closingPrsByIssue(owner: string, repo: string, numbers: number[]) {
  if (numbers.length === 0) return { failed: false, merged: new Set<number>() };
  if (process.env.GITHUB_TOKEN) return closingPrsGraphql(owner, repo, numbers);
  return closingPrsTimeline(owner, repo, numbers);
}

async function closingPrsGraphql(
  owner: string,
  repo: string,
  numbers: number[],
): Promise<ClosingLookup> {
  const signal = AbortSignal.timeout(CLOSING_TIMEOUT_MS);
  const merged = new Set<number>();
  let failed = false;
  let pending = numbers.map((number) => ({ number, cursor: null as string | null }));
  try {
    for (let page = 0; page < 4 && pending.length > 0; page += 1) {
      const fields = pending
        .map((item, index) => {
          const after = item.cursor ? `, after: ${JSON.stringify(item.cursor)}` : "";
          return `i${index}: issue(number: ${item.number}) { number closedByPullRequestsReferences(first: 100, includeClosedPrs: true${after}) { nodes { merged } pageInfo { hasNextPage endCursor } } }`;
        })
        .join("\n");
      const query = `query { repository(owner: ${JSON.stringify(owner)}, name: ${JSON.stringify(repo)}) { isPrivate visibility nameWithOwner ${fields} } }`;
      const res = await fetch("https://api.github.com/graphql", {
        method: "POST",
        signal,
        redirect: "error",
        headers: { ...headers(true), "Content-Type": "application/json" },
        body: JSON.stringify({ query }),
      });
      if (!res.ok) return { failed: true, merged };
      const json = (await res.json()) as {
        errors?: unknown[];
        data?: {
          repository?: {
            isPrivate?: boolean;
            visibility?: string;
            nameWithOwner?: string;
          } & Record<string, unknown>;
        };
      };
      const repository = json.data?.repository;
      if (
        repository?.isPrivate !== false ||
        repository.visibility !== "PUBLIC" ||
        repository.nameWithOwner?.toLowerCase() !== projectKey(owner, repo)
      ) {
        return { failed: true, merged: new Set() };
      }
      if (json.errors?.length) failed = true;
      const next = [];
      const nodes = pending.map((item, i) => {
        const issue = repository["i" + i] as ClosingIssue | undefined;
        return issue?.number === item.number ? issue : null;
      });
      const fixed = mergedIssueNumbers(Object.fromEntries(nodes.entries()));
      for (const [index, item] of pending.entries()) {
        const node = nodes[index];
        if (!node) {
          failed = true;
          continue;
        }
        if (fixed.has(item.number)) {
          merged.add(item.number);
          continue;
        }
        const connection = node.closedByPullRequestsReferences;
        const info = connection?.pageInfo;
        if (
          !Array.isArray(connection?.nodes) ||
          connection.nodes.some((pr) => typeof pr?.merged !== "boolean") ||
          typeof info?.hasNextPage !== "boolean" ||
          (info.hasNextPage && !info.endCursor)
        ) {
          failed = true;
          continue;
        }
        if (info.hasNextPage && info.endCursor)
          next.push({ number: item.number, cursor: info.endCursor });
      }
      pending = next;
    }
  } catch {
    return { failed: true, merged };
  }
  return { failed: failed || pending.length > 0, merged };
}

async function timelineState(owner: string, repo: string, number: number, signal: AbortSignal) {
  for (let page = 1; page <= 5; page += 1) {
    const res = await readGithub(
      `https://api.github.com/repos/${encodeURIComponent(owner)}/${encodeURIComponent(repo)}/issues/${number}/timeline?per_page=100&page=${page}`,
      signal,
      true,
    );
    if (!res.ok) return "failed" as const;
    const events = (await res.json()) as TimelineEvent[];
    if (!Array.isArray(events)) return "failed" as const;
    if (issueClosedByMergedPull(events)) return "merged" as const;
    if (events.length < 100) return "open" as const;
  }
  return "failed" as const;
}

async function closingPrsTimeline(
  owner: string,
  repo: string,
  numbers: number[],
): Promise<ClosingLookup> {
  const merged = new Set<number>();
  const signal = AbortSignal.timeout(CLOSING_TIMEOUT_MS);
  let failed = false;
  let index = 0;
  async function worker() {
    while (!failed && !signal.aborted) {
      const current = index;
      index += 1;
      if (current >= numbers.length) return;
      const state = await timelineState(owner, repo, numbers[current], signal).catch(
        () => "failed",
      );
      if (state === "failed") {
        failed = true;
        return;
      }
      if (state === "merged") merged.add(numbers[current]);
    }
  }
  await Promise.all(Array.from({ length: Math.min(4, numbers.length) }, () => worker()));
  return { failed: failed || signal.aborted, merged };
}

export type RepoMissions = {
  issues: Mission[];
  pullRequests: Mission[];
  issueTotal: number | null;
  prTotal: number | null;
  filterSkipped: boolean;
  live: boolean;
  profile: ProjectCard;
};

function blankMissions(owner: string, repo: string): RepoMissions {
  return {
    issues: [],
    pullRequests: [],
    issueTotal: null,
    prTotal: null,
    filterSkipped: false,
    live: false,
    profile: staticCard({ owner, repo, blurb: findCatalogRepo(owner, repo)?.blurb ?? "" }),
  };
}

async function settledSearch(query: string) {
  try {
    return { ok: true as const, result: await searchIssues(query, FRESH_LIMIT) };
  } catch {
    return { ok: false as const };
  }
}

function row(mission: Mission): Mission {
  // The list renders an excerpt. Fetch the actual current body on the detail route.
  return { ...mission, body: "" };
}

function sameRepo(mission: Mission, owner: string, repo: string) {
  return projectKey(mission.owner, mission.repo) === projectKey(owner, repo);
}

function openWork(items: GhItem[], owner: string, repo: string, isPr: boolean) {
  const seen = new Set<number>();
  return items.flatMap((item) => {
    if (item.state !== "open" || item.pull_request?.merged_at || item.locked || isNoise(item))
      return [];
    const mission = toMission(item, true, "");
    if (
      !mission ||
      mission.isPr !== isPr ||
      !sameRepo(mission, owner, repo) ||
      seen.has(mission.number)
    )
      return [];
    seen.add(mission.number);
    return [row(mission)];
  });
}

export async function loadRepoMissions(
  owner: string,
  repo: string,
  refresh = false,
): Promise<RepoMissions> {
  const qualifier = repoSearchQualifier(owner, repo);
  if (!qualifier) return blankMissions(owner, repo);
  const key = projectKey(owner, repo);
  if (refresh) cache.delete(key);
  const hit = cache.get(key);
  const cached = hit && Date.now() - hit.at < (hit.filterSkipped ? ISSUE_CACHE_MS : CACHE_MS);
  return fetchOnce.repository(key + (cached ? ":cached" : ":fresh"), async () => {
    const project = fetchProject({ owner, repo, blurb: findCatalogRepo(owner, repo)?.blurb ?? "" });
    if (hit && cached) {
      return {
        issues: hit.missions.filter((m) => !m.isPr && !pendingClosure(m)),
        pullRequests: hit.missions.filter((m) => m.isPr && !pendingClosure(m)),
        issueTotal: hit.issueTotal,
        prTotal: hit.prTotal,
        filterSkipped: hit.filterSkipped,
        live: hit.live,
        profile: await project,
      };
    }
    const [profile, issueOutcome, prOutcome] = await Promise.all([
      project,
      settledSearch(`is:public is:issue is:open archived:false ${qualifier}`),
      settledSearch(`is:public is:pr is:open archived:false ${qualifier}`),
    ]);
    if (!issueOutcome.ok && !prOutcome.ok) {
      const seeds = SEED_MISSIONS.filter((m) => sameRepo(m, owner, repo) && !pendingClosure(m)).map(
        row,
      );
      return {
        ...blankMissions(owner, repo),
        profile,
        issues: seeds.filter((m) => !m.isPr),
        pullRequests: seeds.filter((m) => m.isPr),
      };
    }
    const issueSearch = issueOutcome.ok ? issueOutcome.result : { items: [], total: null };
    const prSearch = prOutcome.ok ? prOutcome.result : { items: [], total: null };
    const issues = openWork(issueSearch.items, owner, repo, false);
    const pulls = openWork(prSearch.items, owner, repo, true);
    const prNumbers = new Set(pulls.map((p) => p.number));
    const closing = await closingPrsByIssue(
      owner,
      repo,
      issues.map((m) => m.number),
    );
    // A partial timeline outage must not resurrect known merged fixes.
    const visible = issues.filter(
      (m) => !prNumbers.has(m.number) && !closing.merged.has(m.number) && !pendingClosure(m),
    );
    const visiblePulls = pulls.filter((p) => !pendingClosure(p));
    const counts = {
      issueTotal: issueSearch.total,
      prTotal: prSearch.total,
      filterSkipped: closing.failed,
      live: true,
    };
    if (issueOutcome.ok && prOutcome.ok) {
      remember(
        cache,
        key,
        { at: Date.now(), missions: [...visible, ...visiblePulls], ...counts },
        128,
      );
    } else cache.delete(key);
    return { issues: visible, pullRequests: visiblePulls, profile, ...counts };
  });
}

export async function loadMission(
  owner: string,
  repo: string,
  number: number,
  refresh = false,
  observe?: (check: TaskCheck) => Promise<void>,
): Promise<Mission> {
  if (!repoSearchQualifier(owner, repo) || !validIssueNumber(number))
    throw new Error("Некорректная ссылка на задачу");
  const id = missionId(owner, repo, number);
  const key = id.toLowerCase();
  const cached = openedMissions.get(key);
  if (!refresh && cached && Date.now() - cached.at < ISSUE_CACHE_MS) return cached.mission;
  openedMissions.delete(key);
  return fetchOnce.issue(key, async () => {
    const checkedAt = Date.now();
    let missing = false;
    try {
      const res = await readGithub(
        `https://api.github.com/repos/${owner}/${repo}/issues/${number}`,
      );
      if (res.ok) {
        const item = (await res.json()) as GhItem;
        const mapped = toMission(item, true, "");
        if (mapped?.githubState && mapped.number === number && sameRepo(mapped, owner, repo)) {
          if (!mapped.isPr && !isNoise(item))
            mapped.reason = describeResearchIssue(
              mapped.title,
              mapped.body,
              mapped.labels,
            )?.evidence;
          mapped.checkedAt = checkedAt;
          if (!mapped.isPr)
            await observe?.({
              owner,
              repo,
              number,
              checkedAt,
              available:
                mapped.githubState === "open" &&
                !mapped.assigned &&
                !mapped.locked &&
                !!mapped.reason,
            });
          remember(openedMissions, key, { at: Date.now(), mission: mapped }, 384);
          if (mapped.githubState === "closed" || mapped.githubState === "merged" || mapped.locked) {
            cache.delete(projectKey(owner, repo));
            remember(recentlyRemoved, key, checkedAt, 512);
          } else if (mapped.githubState === "open") recentlyRemoved.delete(key);
          return mapped;
        }
      }
      if (res.status === 404 || res.status === 410) {
        missing = true;
        cache.delete(projectKey(owner, repo));
        remember(recentlyRemoved, key, checkedAt, 512);
        await observe?.({ owner, repo, number, checkedAt, available: false });
      }
    } catch {
      // No fallback search for a transferred or unavailable issue. Never label a seed as live.
    }
    const seeded = !missing && findSeed(owner, repo, number);
    if (seeded) return { ...seeded, githubState: "unavailable", live: false };
    const now = new Date().toISOString();
    return {
      id,
      owner,
      repo,
      number,
      title: id,
      body: "",
      excerpt: "Не удалось загрузить описание. Проверь доступность задачи на GitHub.",
      url: `https://github.com/${owner}/${repo}/issues/${number}`,
      labels: [],
      comments: 0,
      updatedAt: now,
      createdAt: now,
      isPr: false,
      author: "",
      kind: "blinding",
      language: "",
      live: false,
      githubState: missing ? "missing" : "unavailable",
    };
  });
}
