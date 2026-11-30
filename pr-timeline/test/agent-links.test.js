import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

test("space-tree's copy of agent-links.js matches pr-timeline's", () => {
  const ours = readFileSync(new URL("../mods/pr-timeline/agent-links.js", import.meta.url), "utf8");
  const theirs = readFileSync(new URL("../../space-tree/mods/space-tree/agent-links.js", import.meta.url), "utf8");
  assert.equal(theirs, ours, "Copy pr-timeline/mods/pr-timeline/agent-links.js over space-tree's");
});
