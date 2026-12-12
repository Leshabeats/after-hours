import assert from "node:assert/strict";
import { it } from "node:test";
import { emptyHistory } from "./github-watch.ts";
import { refreshBoard } from "./refresh-board.ts";

const item = { id: "r1", github: emptyHistory() };
it("work is shared across windows but a viewer’s board and costs never are", async () => {
  let count = 0;
  const repo = {
    refreshGithub: async (ids: readonly string[]) => {
      assert.deepEqual(ids, ["r1"]);
      count++;
    },
  };
  const requests = Array.from({ length: 10 }, (_, viewer) =>
    refreshBoard(repo, async () => ({ viewer, reports: [item], hidden: [], version: count })),
  );
  const boards = await Promise.all(requests);
  assert.equal(count, 1);
  for (const [viewer, board] of boards.entries()) {
    assert.equal(board.viewer, viewer);
    assert.equal(board.version, 1);
  }
});
it("an upstream taking longer than the budget does not hold up a page or cache a failure", async () => {
  let release!: () => void;
  const blocked = new Promise<void>((resolve) => {
    release = resolve;
  });
  let calls = 0;
  const repo = {
    refreshGithub: async () => {
      if (++calls === 1) await blocked;
      else throw Error("offline");
    },
  };
  const first = { reports: [], hidden: [item] };
  try {
    assert.equal(await refreshBoard(repo, async () => first, 5), first);
  } finally {
    release();
  }
  await new Promise((resolve) => setImmediate(resolve));
  assert.equal(await refreshBoard(repo, async () => first), first);
  assert.equal(calls, 2);
});
it("empty and just-refreshed boards need a single read and zero watch requests", async () => {
  let refreshes = 0;
  let loads = 0;
  const repo = {
    refreshGithub: async () => {
      refreshes++;
    },
  };
  const github = { source: { checkedAt: Date.now() }, links: [] };
  for (const reports of [[], [{ id: "ready", github }]]) {
    await refreshBoard(repo, async () => {
      loads++;
      return { reports, hidden: [] };
    });
  }
  assert.equal(refreshes, 0);
  assert.equal(loads, 2);
});

it("a report hidden while a slow GitHub check runs is not returned on timeout", async () => {
  let published = true;
  let release!: () => void;
  const repo = {
    refreshGithub: async () => {
      published = false;
      await new Promise<void>((resolve) => {
        release = resolve;
      });
    },
  };
  try {
    const board = await refreshBoard(
      repo,
      async () => ({ reports: published ? [item] : [], hidden: [] }),
      5,
    );
    assert.deepEqual(board.reports, []);
  } finally {
    release();
  }
});
