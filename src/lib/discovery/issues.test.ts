import assert from "node:assert/strict";
import { it } from "node:test";
import { describeResearchIssue, issueIndexQuery, parseIssueIndex } from "./issues.ts";

const checkedAt = Date.UTC(2026, 10, 27, 12);
const repo = { id: "99", owner: "example", repo: "browser" };
const issue = {
  number: 1,
  title: "Test fullscreen permission for a cross-origin frame",
  body: "Steps to reproduce: open fullscreen/api/permission.html in a test runner. The expected value is false, but the actual value is true.",
  state: "OPEN",
  updatedAt: new Date(checkedAt - 60_000).toISOString(),
  assignees: { totalCount: 0 },
  labels: { nodes: [{ name: "good first issue" }] },
  closedByPullRequestsReferences: { nodes: [], pageInfo: { hasNextPage: false } },
};
const repository = {
  databaseId: 99,
  nameWithOwner: "example/browser",
  isPrivate: false,
  visibility: "PUBLIC",
  isArchived: false,
};

it("rejects filler, proposals and empty issue templates", () => {
  assert.equal(describeResearchIssue("Ammar", "Ehat should i do", []), null);
  assert.equal(
    describeResearchIssue(
      issue.title,
      "<!-- Steps to reproduce and expected result go here. -->",
      [],
    ),
    null,
  );
  assert.equal(describeResearchIssue(issue.title, issue.body, ["type: tracking"]), null);
  assert.equal(describeResearchIssue(issue.title, issue.body, [])?.evidence, "reproduction");
});

it("excludes large plans and release checklists while allowing long reproduction logs", () => {
  const checklist = Array.from({ length: 8 }, (_, index) => `- [ ] Check subsystem ${index}\n`);
  assert.equal(
    describeResearchIssue(issue.title, issue.body + "\n" + checklist.join(""), []),
    null,
  );
  const longPlan = "Update the renderer, runtime, bindings and migration guide.\n".repeat(90);
  assert.equal(
    describeResearchIssue("Vulkan implementation plan", issue.body + longPlan, []),
    null,
  );

  const log = "```text\n" + "Test runner output\n".repeat(450) + "```";
  assert.equal(
    describeResearchIssue(issue.title, issue.body + "\n\n" + log, [])?.evidence,
    "reproduction",
  );
});

it("indexes open unassigned issues with complete fixing-PR checks", () => {
  const sample = (number: number, nodes: unknown[], hasNextPage = false) => ({
    ...issue,
    number,
    closedByPullRequestsReferences: { nodes, pageInfo: { hasNextPage } },
  });
  const nodes = [
    sample(1, [{ state: "OPEN" }]),
    sample(2, [{ state: "MERGED" }]),
    sample(3, [], true),
    sample(4, [{ state: "CLOSED" }]),
    { ...issue, number: 6, assignees: { totalCount: 1 } },
    { ...issue, number: 7, state: "CLOSED" },
    { ...issue, number: 9, updatedAt: new Date(checkedAt - 1000).toISOString() },
  ];
  const index = parseIssueIndex(
    { data: { r0: { ...repository, issues: { nodes } } } },
    [repo],
    checkedAt,
  );
  assert.deepEqual(
    index[0].issues?.map(({ number }) => number),
    [9, 4],
  );
  assert.match(issueIndexQuery([repo]).query, /closedByPullRequestsReferences/);
  assert.throws(() => parseIssueIndex({ data: {} }, [repo], checkedAt), /Incomplete/);
});

it("does not attach issue text from a private repository or a reused slug", () => {
  for (const metadata of [
    { ...repository, isPrivate: true, visibility: "PRIVATE" },
    { ...repository, databaseId: 100 },
  ]) {
    const result = parseIssueIndex(
      { data: { r0: { ...metadata, issues: { nodes: [issue] } } } },
      [repo],
      checkedAt,
    );
    assert.equal(JSON.stringify(result).includes(issue.title), false);
    assert.deepEqual(result[0].issues, metadata.databaseId === 99 ? null : []);
  }
});

it("accepts only a root NOT_FOUND for a requested null repository alias", () => {
  const healthy = { ...repository, issues: { nodes: [issue] } };
  const missing = { id: "100", owner: "example", repo: "missing" };
  const error = { type: "NOT_FOUND", path: ["r1"] };
  const data = { r0: healthy, r1: null };
  const index = parseIssueIndex({ data, errors: [error] }, [repo, missing], checkedAt);
  assert.deepEqual(
    index[0].issues?.map(({ number }) => number),
    [1],
  );
  assert.deepEqual(index[1].issues, []);

  for (const payload of [
    { data, errors: [{ ...error, type: "INTERNAL" }] },
    { data, errors: [{ ...error, path: ["r1", "issues"] }] },
    { data: { ...data, unexpected: null }, errors: [{ ...error, path: ["unexpected"] }] },
    { data, errors: [{ ...error, path: ["r0"] }] },
    { data: { r0: healthy }, errors: [error] },
  ]) {
    assert.throws(() => parseIssueIndex(payload, [repo, missing], checkedAt));
  }
});

it("drops bot tickets, locked issues, triage noise and unfilled forms before ranking", () => {
  const nodes = [
    { ...issue, locked: true },
    { ...issue, author: { __typename: "Bot", login: "fixture[bot]" } },
    { ...issue, labels: { nodes: [{ name: "blocked" }] } },
    {
      ...issue,
      body: "## Steps to reproduce\n\n## Expected behavior\n\n## Actual behavior\n\n## Environment",
    },
    { ...issue, title: "[Epic] Replace every assertion in test/runner.ts" },
    { ...issue, number: 6 },
  ];
  assert.deepEqual(
    parseIssueIndex(
      { data: { r0: { ...repository, issues: { nodes } } } },
      [repo],
      checkedAt,
    )[0].issues?.map((i) => i.number),
    [6],
  );
});

it("prefers a specific mismatch over a generic file and keeps different issues when pages overlap", () => {
  const body = "In src/foo.ts, the expected result is 42. The actual result is 41.";
  assert.equal(describeResearchIssue("Check behavior of foo", body, [])?.evidence, "behavior");
  const nodes = [issue, issue, { ...issue, number: 2 }, { ...issue, number: 2_147_483_648 }];
  const [result] = parseIssueIndex(
    { data: { r0: { ...repository, issues: { nodes } } } },
    [repo],
    checkedAt,
  );
  assert.deepEqual(
    result.issues?.map((i) => i.number),
    [1, 2],
  );
});

it("keeps real file paths and code permalinks without mistaking a linked specification for source code", () => {
  const task = "Missing label when the title is empty";
  const note = "See the reference example in ";
  assert.equal(
    describeResearchIssue(task, note + "https://spec.example/links/index.html#title", []),
    null,
  );
  assert.equal(
    describeResearchIssue(task, note + "lib/labels/index.ts for details.", [])?.evidence,
    "file",
  );
  assert.equal(
    describeResearchIssue(task, note + "https://github.com/example/ui/blob/main/index.ts#L11", [
      "needs triage",
    ])?.evidence,
    "file",
  );
  assert.equal(
    describeResearchIssue(task, note + "lib/labels/index.ts for details.", ["needs repro"]),
    null,
  );
});
