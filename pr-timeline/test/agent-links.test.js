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

test("the scan leaves out the oldest sub-agents past its limit, and the last push is the current branch", async () => {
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
  assert.deepEqual(events.map((event) => event.branch), ["middle", "newest", "own"]);
  writeFileSync(transcript, "nothing pushed here\n");
  const quiet = await loadEvents({ id: "s", transcript: `${folder}/./session.jsonl` }, { readTextFile: async () => null, exec, linksDir: folder, repo: "a/b" });
  assert.equal(workOf(quiet.events, Date.now()).current.branch, "newest");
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

test("a session that printed a PR's link as it was opened is on it, one that printed it later isn't", async () => {
  const folder = mkdtempSync(join(tmpdir(), "agent-links-"));
  const opened = Date.now() - 3600000;
  const line = (text, at) => `${JSON.stringify({ message: { content: text }, timestamp: new Date(at).toISOString() })}\n`;
  const link = (number) => `https://github.com/a/b/pull/${number}`;
  const io = { readTextFile: async () => null, exec: async (command, args) => ({ code: 0, stdout: execFileSync(command, args, { encoding: "utf8" }) }), linksDir: folder, repo: "a/b" };
  const agent = async (address, text) => {
    const transcript = join(folder, `${address}.jsonl`);
    writeFileSync(transcript, text);
    const { events } = await loadEvents({ id: address, transcript }, io);
    return { address, tab_name: "1", git: null, work: workOf(events, Date.now()) };
  };
  const opener = await agent("opener", line("starting", opened - 60000) + line(`${link(1)}\n${link(2)}`, opened + 36000) + line(link(1), opened + 600000));
  const reader = await agent("reader", line("starting", opened) + line(`${link(1)} ${link(2)} ${link(3)}`, opened + 600000).repeat(5));
  const prs = [1, 2, 3].map((number) => ({ repo: "a/b", number, headRef: `branch-${number}`, createdAt: new Date(opened).toISOString() }));
  const found = prsByAgent(prs, [reader, opener], (pr) => `#${pr.number}`);
  assert.deepEqual([...found].map(([address, list]) => [address, list.map((pr) => pr.number)]), [["opener", [1, 2]]]);
  rmSync(folder, { recursive: true });
});

test("a sub-agent that prints a PR's link later doesn't hide that its parent opened it", async () => {
  const folder = mkdtempSync(join(tmpdir(), "agent-links-"));
  const opened = Date.now() - 3600000;
  const line = (at) => `${JSON.stringify({ message: { content: "https://github.com/a/b/pull/1" }, timestamp: new Date(at).toISOString() })}\n`;
  const transcript = join(folder, "session.jsonl");
  mkdirSync(join(folder, "session", "subagents"), { recursive: true });
  writeFileSync(transcript, line(opened + 30000));
  writeFileSync(join(folder, "session", "subagents", "agent-1.jsonl"), line(opened + 600000));
  const io = { readTextFile: async () => null, exec: async (command, args) => ({ code: 0, stdout: execFileSync(command, args, { encoding: "utf8" }) }), linksDir: folder, repo: "a/b" };
  const { events } = await loadEvents({ id: "session", transcript }, io);
  const agent = { address: "t1", tab_name: "1", git: null, work: workOf(events, Date.now()) };
  const pr = { repo: "a/b", number: 1, headRef: "branch", createdAt: new Date(opened).toISOString() };
  assert.deepEqual(prsByAgent([pr], [agent], () => "#1").get("t1"), [pr]);
  rmSync(folder, { recursive: true });
});
