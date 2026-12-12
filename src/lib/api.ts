import { createServerFn } from "@tanstack/react-start";
import { z } from "zod";
import { githubOwner, githubSlug } from "./github-slug";
import { validIssueNumber, excerptOf } from "./kinds";
import { parseCatalogSearch, parseCategoryId, parseLanguageId } from "@/lib/catalog";
import { isDiscoveryWorld } from "@/lib/discovery/types";

export const getTaskFeed = createServerFn({ method: "GET" }).handler(async () => {
  const { loadTaskFeed } = await import("./discovery/evening");
  return loadTaskFeed();
});

export const getProjects = createServerFn({ method: "GET" })
  .validator(
    z.object({
      category: z.string().max(40).optional(),
      language: z.string().max(40).optional(),
    }),
  )
  .handler(async ({ data }) => {
    const { loadProjects } = await import("./github-live");
    const category = parseCategoryId(data.category);
    const shelf = loadProjects({
      category,
      language: parseLanguageId(data.language),
    });
    if (!isDiscoveryWorld(category)) return shelf;
    const { readWorldDiscovery } = await import("./discovery/read");
    const [projects, discovery] = await Promise.all([shelf, readWorldDiscovery(category)]);
    return { ...projects, discovery };
  });

const projectParams = z.object({
  owner: z.string().refine(githubOwner),
  repo: z.string().refine(githubSlug),
  refresh: z.boolean().optional(),
});

export const getRepoMissions = createServerFn({ method: "GET" })
  .validator(projectParams)
  .handler(async ({ data }) => {
    const { loadRepoMissions } = await import("./github-live");
    return loadRepoMissions(data.owner, data.repo, data.refresh);
  });

export const getFateMissions = createServerFn({ method: "GET" })
  .validator(
    z.object({
      category: z.string().max(40).optional(),
      language: z.string().max(40).optional(),
      tag: z.string().max(40).optional(),
      view: z.string().max(40).optional(),
    }),
  )
  .handler(async ({ data }) => {
    const { findMissions } = await import("./mcp/missions");
    const category = parseCategoryId(data.category);
    const search = parseCatalogSearch({
      cat: category,
      lang: data.language,
      tag: data.tag,
      view: data.view,
    });
    try {
      const issues = await findMissions({
        category,
        language: search.lang,
        tag: search.tag,
        view: search.view,
        limit: 5,
      });
      return {
        issues: issues.map(({ missionId, owner, repo, number, title, body }) => ({
          missionId,
          owner,
          repo,
          number,
          title,
          excerpt: excerptOf(body),
        })),
        start: Math.floor(Math.random() * issues.length),
        unavailable: false,
      };
    } catch {
      return { issues: [], start: 0, unavailable: true };
    }
  });

export const getMission = createServerFn({ method: "POST" })
  .validator(projectParams.extend({ number: z.number().refine(validIssueNumber) }))
  .handler(async ({ data }) => {
    const [{ loadMission }, { observeTask }] = await Promise.all([
      import("./github-live"),
      import("./discovery/task-check"),
    ]);
    return loadMission(data.owner, data.repo, data.number, data.refresh, observeTask);
  });
