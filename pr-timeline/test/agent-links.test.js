import { test } from "node:test";
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { loadEvents, workOf, prsByAgent } from "../mods/pr-timeline/agent-links.js";

test("space-tree's copy of agent-links.js matches pr-timeline's", () => {
  const ours = readFileSync(new URL("../mods/pr-timeline/agent-links.js", import.meta.url), "utf8");
  const theirs = readFileSync(new URL("../../space-tree/mods/space-tree/agent-links.js", import.meta.url), "utf8");
  assert.equal(theirs, ours, "Copy pr-timeline/mods/pr-timeline/agent-links.js over space-tree's");
});

test("a session is on the PRs its sub-agents pushed", async () => {
  const folder = mkdtempSync(join(tmpdir(), "agent links "));
  const transcript = join(folder, "session.jsonl");
  const pushed = (branch) => `{"stdout":" * [new branch]      HEAD -> ${branch}"}\n`;
  mkdirSync(join(folder, "session", "subagents"), { recursive: true });
  writeFileSync(transcript, pushed("own"));
  writeFileSync(join(folder, "session", "subagents", "agent-1.jsonl"), pushed("first"));
  writeFileSync(join(folder, "session", "subagents", "agent-2.jsonl"), pushed("second"));
  const io = {
    readTextFile: async () => null,
    exec: async (command, args) => ({ stdout: execFileSync(command, args, { encoding: "utf8" }) }),
    linksDir: folder,
    repo: "PostHog/posthog",
  };
  const { events } = await loadEvents({ id: "session", transcript }, io);
  const work = workOf(events, Date.now());
  const agents = [{ address: "t1", tab_name: "1", git: null, work }];
  const prs = ["own", "first", "second", "unrelated"].map((headRef, index) => ({ repo: "PostHog/posthog", number: index + 1, headRef }));
  assert.deepEqual(prsByAgent(prs, agents, (pr) => `#${pr.number}`).get("t1").map((pr) => pr.number).sort(), [1, 2, 3]);
  assert.equal(work.current.branch, "own");
  rmSync(folder, { recursive: true });
});
