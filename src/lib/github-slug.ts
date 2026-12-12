const GITHUB_SLUG = /^[A-Za-z0-9_.-]{1,100}$/;

/** Owner and repo names that are safe to place in a GitHub search qualifier. */
export function githubSlug(value: string) {
  return value !== "." && value !== ".." && GITHUB_SLUG.test(value) ? value : null;
}

export function githubOwner(value: string) {
  return value.length <= 39 ? githubSlug(value) : null;
}

export function repoSearchQualifier(owner: string, repo: string) {
  const safeOwner = githubOwner(owner);
  const safeRepo = githubSlug(repo);
  if (!safeOwner || !safeRepo) return null;
  return `repo:${safeOwner}/${safeRepo}`;
}
