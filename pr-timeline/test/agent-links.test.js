import { test } from "node:test";
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { mkdirSync, mkdtempSync, readFileSync, rmSync, utimesSync, writeFileSync } from "node:fs";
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
    exec: async (command, args) => ({ code: 0, stdout: execFileSync(command, args, { encoding: "utf8" }) }),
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

test("the scan reads the newest sub-agents first and stops at its limit", async () => {
  const folder = mkdtempSync(join(tmpdir(), "agent-links-"));
  const transcript = join(folder, "session.jsonl");
  mkdirSync(join(folder, "session", "subagents"), { recursive: true });
  writeFileSync(transcript, " * [new branch] HEAD -> own\n");
  for (const [age, branch] of ["newest", "middle", "oldest"].entries()) {
    const file = join(folder, "session", "subagents", `${branch}.jsonl`);
    writeFileSync(file, ` * [new branch] HEAD -> ${branch}\n`.padEnd(1000, " "));
    const at = Date.now() / 1000 - age * 60;
    utimesSync(file, at, at);
  }
  const exec = async (command, args) => ({ code: 0, stdout: execFileSync(command, args, { encoding: "utf8" }) });
  const { events } = await loadEvents({ id: "s", transcript }, { readTextFile: async () => null, exec, linksDir: folder, repo: "a/b", subAgentsScanMax: 1500 });
  assert.deepEqual(events.map((event) => event.branch), ["newest", "middle", "own"]);
  rmSync(folder, { recursive: true });
});

test("a scan that times out keeps what the last one found", async (t) => {
  t.mock.timers.enable({ apis: ["Date"], now: Date.now() });
  const results = [{ code: 0, stdout: "[new branch] HEAD -> kept" }, null, { code: null, stdout: "" }, { code: 1, stdout: "" }];
  const io = { readTextFile: async () => null, exec: async () => results.shift() ?? Promise.reject(new Error("timed out")), linksDir: "", repo: "a/b" };
  const branches = async () => (await loadEvents({ id: "t", transcript: "/timeout.jsonl" }, io)).events.map((event) => event.branch);
  const seen = [];
  for (let scan = 0; scan < 4; scan++) {
    seen.push(await branches());
    t.mock.timers.tick(121000);
  }
  assert.deepEqual(seen, [["kept"], ["kept"], ["kept"], []]);
});
