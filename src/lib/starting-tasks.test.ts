import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { parseGithubRef } from "./kinds.ts";
import { filterTasks, findStartingTask, startingTasks, taskId } from "./starting-tasks.ts";
import { mcpResearchPrompt } from "./agent-prompt.ts";

describe("Evening tasks", () => {
  it("links distinct public issue references to their research briefs", () => {
    const ids = startingTasks.map(taskId);
    assert.equal(new Set(ids).size, startingTasks.length);
    for (const task of startingTasks) {
      const { owner, repo, number, minutes } = task;
      assert.deepEqual(parseGithubRef(taskId(task)), { owner, repo, number });
      assert.ok(minutes > 0 && minutes <= 45);
      const id = taskId(task).toLowerCase();
      assert.equal(findStartingTask(id), task);
      const prompt = mcpResearchPrompt(id);
      for (const text of [id, task.focus, task.evidence, task.setup])
        assert.ok(prompt.includes(text));
    }
  });

  it("combines direction with search by title, reference and requirements", () => {
    assert.deepEqual(filterTasks("", " "), startingTasks);
    assert.deepEqual(filterTasks("Linux", "  #2007 СКРЫТЫЕ  ").map(taskId), [
      "eza-community/eza#2007",
    ]);
    assert.deepEqual(filterTasks("GameDev", "linux tcc816").map(taskId), [
      "alekmaul/pvsneslib#347",
    ]);
    assert.deepEqual(filterTasks("Web", "eza"), []);
    assert.deepEqual(filterTasks("", "mdn-local#449").map(taskId), ["website-local/mdn-local#449"]);
  });

  it("asks for explicit approval on curated, custom and agent-selected tasks", () => {
    for (const id of [taskId(startingTasks[0]), "a/b#999", undefined]) {
      const text = mcpResearchPrompt(id);
      assert.match(text, /GitHub только для чтения/);
      assert.match(text, /черновик.*только после моего явного подтверждения/);
      if (id) assert.ok(text.includes(id));
      if (!id || !findStartingTask(id))
        assert.ok(!startingTasks.some((task) => text.includes(task.focus)));
    }
  });
});
