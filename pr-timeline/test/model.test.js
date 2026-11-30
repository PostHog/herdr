import { test } from "node:test";
import assert from "node:assert/strict";
import { parseDeploy, liveAt, trunkPhases, estimates, buildBoard, forecast, pastStages, joinPrs, matchAgent, parseLinks, scanEvents, workOf, duration, MIN, HOUR } from "../mods/pr-timeline/model.js";

const NOW = Date.UTC(2026, 10, 30, 12, 0);
const at = (minutesAgo) => NOW - minutesAgo * MIN;

const DEPLOYED = `<!-- deploy-notify-bot -->
### Deploy status

| Environment | Status | Deployed At | Workflow |
|---|---|---|---|
| **dev** | :white_check_mark: Deployed | 2026-11-30 11:15 UTC | [Run](https://example.com/1) |
| **prod-us** | :white_check_mark: Deployed | 2026-11-30 11:32 UTC | [Run](https://example.com/2) |
| **prod-eu** | :hourglass: Deploying | | [Run](https://example.com/2) |`;

function pr(overrides = {}) {
  return {
    key: "PostHog/posthog#1",
    repo: "PostHog/posthog",
    number: 1,
    title: "feat: a thing",
    state: "OPEN",
    isDraft: false,
    createdAt: at(300),
    updatedAt: at(10),
    mergedAt: null,
    readyAt: null,
    headRef: "a-thing",
    mergeable: "MERGEABLE",
    mergeState: "BLOCKED",
    reviewDecision: "APPROVED",
    threads: { human: 0, bot: 0, total: 0 },
    ci: { start: at(200), end: at(180), running: false, failed: 0, passed: 30, inProgress: 0, total: 30 },
    deploy: null,
    deploys: true,
    trunk: null,
    stack: null,
    ...overrides,
  };
}

test("parseDeploy reads each environment's state and time, and live waits for every prod region", () => {
  const deploy = parseDeploy(DEPLOYED);
  assert.deepEqual(deploy.dev, { state: "deployed", at: Date.UTC(2026, 10, 30, 11, 15) });
  assert.equal(deploy.eu.state, "deploying");
  assert.equal(liveAt(deploy), null);
  assert.equal(liveAt({ ...deploy, eu: { state: "deployed", at: Date.UTC(2026, 10, 30, 11, 40) } }), Date.UTC(2026, 10, 30, 11, 40));
  assert.equal(parseDeploy("LGTM"), null);
});

test("trunkPhases takes the run that merged, not an earlier ejected one", () => {
  const steps = [
    { state: "Pending", at: at(100) },
    { state: "Testing", at: at(95) },
    { state: "Failed", at: at(80) },
    { state: "Pending", at: at(60) },
    { state: "Testing", at: at(50) },
    { state: "Tests Passed", at: at(30) },
    { state: "Merged", at: at(29) },
  ];
  assert.deepEqual(trunkPhases(steps), { pending: at(60), testing: at(50), passed: at(30), merged: at(29) });
});

test("estimates fall back to defaults until there are enough merges", () => {
  assert.equal(estimates({ merges: [] }).test.guessed, true);
  const merges = [20, 22, 24, 26, 40].map((minutes) => ({ trunk: [{ state: "Testing", at: 0 }, { state: "Tests Passed", at: minutes * MIN }, { state: "Merged", at: minutes * MIN }] }));
  const est = estimates({ merges });
  assert.equal(est.test.p50, 24 * MIN);
  assert.ok(est.test.p90 > 26 * MIN);
});

test("a PR testing in the queue forecasts the rest of the queue, the build and the deploy", () => {
  const testing = pr({ trunk: { state: "Testing", since: at(10), steps: [{ state: "Pending", at: at(15) }, { state: "Testing", at: at(10) }] } });
  const est = estimates(null);
  const ahead = forecast(testing, est, NOW);
  assert.deepEqual(ahead.parts.map((part) => part.kind), ["testing", "merge", "build", "deploy"]);
  assert.equal(ahead.parts[0].end, at(10) + est.test.p50);
  assert.match(ahead.text, /^live in /);
});

test("a stage past its p90 is flagged slow and the forecast never ends in the past", () => {
  const stuck = pr({ trunk: { state: "Testing", since: at(120), steps: [{ state: "Testing", at: at(120) }] } });
  const ahead = forecast(stuck, estimates(null), NOW);
  assert.equal(ahead.slow, true);
  assert.ok(ahead.parts[0].end > NOW);
});

test("past stages: checks, ready, queue, merged, build and deploy line up", () => {
  const merged = pr({
    state: "MERGED",
    mergedAt: at(60),
    deploy: parseDeploy(DEPLOYED),
    trunk: { state: "Merged", since: at(60), steps: [{ state: "Pending", at: at(120) }, { state: "Testing", at: at(110) }, { state: "Tests Passed", at: at(61) }, { state: "Merged", at: at(60) }] },
  });
  const { segments, markers } = pastStages(merged, NOW);
  assert.deepEqual(segments.map((segment) => segment.kind), ["checks", "ready", "queue", "testing", "build", "deploy"]);
  assert.equal(segments.at(-1).live, true);
  assert.ok(markers.some((marker) => marker.kind === "merged"));
});

test("the board sorts PRs into inflight-style sections and counts what needs the user", () => {
  const board = buildBoard({
    now: NOW,
    prs: [
      pr({ key: "r#1", number: 1 }),
      pr({ key: "r#2", number: 2, ci: { start: at(5), end: null, running: true, failed: 0, passed: 3, inProgress: 10, total: 13 } }),
      pr({ key: "r#3", number: 3, ci: { start: at(50), end: at(30), running: false, failed: 2, passed: 20, inProgress: 0, total: 22 } }),
      pr({ key: "r#4", number: 4, isDraft: true }),
      pr({ key: "r#5", number: 5, state: "MERGED", mergedAt: at(30), deploy: parseDeploy(DEPLOYED) }),
      pr({ key: "r#6", number: 6, reviewDecision: "REVIEW_REQUIRED", updatedAt: at(3000) }),
    ],
    agents: { "r#3": { status: "working" } },
  });
  const where = Object.fromEntries(board.rows.map((row) => [row.pr.number, row.section]));
  assert.deepEqual(where, { 1: "ready", 2: "running", 3: "failing", 4: "drafts", 5: "shipping", 6: "quiet" });
  assert.deepEqual(board.top.needYou, ["r#1"]);
  assert.equal(board.sections.find((section) => section.id === "failing").summary, "agents on all of them");
  assert.equal(board.top.nextLive[0].number, 5);
});

test("joinPrs takes the panel's stack and the Trunk cache, and only for the queue's repo", () => {
  const fetched = [pr({ key: "PostHog/posthog#7", number: 7 }), pr({ key: "PostHog/other#7", repo: "PostHog/other", number: 7 })];
  const mine = { prs: [{ repo: "PostHog/posthog", number: 7, stackSize: 2, stackRoot: 6, depth: 1, threads: { human: 1, bot: 0, total: 1 }, checks: { failed: 0, inProgress: 0 } }] };
  const trunk = { repo: "PostHog/posthog", items: { 7: { state: "Pending", since: at(3), steps: [{ state: "Pending", at: at(3) }] } } };
  const [ours, other] = joinPrs({ fetched, mine, trunk, deployRepo: "PostHog/posthog" });
  assert.deepEqual(ours.stack, { root: 6, size: 2, layer: 2 });
  assert.equal(ours.trunk.state, "Pending");
  assert.equal(ours.threads.human, 1);
  assert.equal(other.trunk, null);
  assert.equal(other.deploys, false);
});

test("duration reads like the board", () => {
  assert.equal(duration(9 * MIN), "9m");
  assert.equal(duration(2 * HOUR + 4 * MIN), "2h 04m");
});

test("matchAgent ignores agents that only share the main checkout's branch", () => {
  const target = { repo: "PostHog/posthog", number: 9, headRef: "feat-x", headSha: "abc" };
  const shared = (address) => ({ address, tab_name: "1", status: "idle", seq: 1, git: { branch: "feat-x", sha: "abc", repo: "PostHog/posthog", linked: false, top: "/repo" } });
  assert.equal(matchAgent(target, [shared("a"), shared("b")], "#9"), null);
  assert.equal(matchAgent(target, [shared("a")], "#9").address, "a");
  const worktree = { address: "w", tab_name: "2", status: "working", seq: 2, git: { branch: "feat-x", sha: "def", repo: "PostHog/posthog", linked: true, top: "/repo/.claude/worktrees/w" } };
  assert.equal(matchAgent(target, [shared("a"), shared("b"), worktree], "#9").address, "w");
  const named = { address: "n", tab_name: "PR #9", status: "idle", seq: 3, git: null };
  assert.equal(matchAgent(target, [shared("a"), shared("b"), named], "#9").address, "n");
});

test("the checks bar shows the first round, while ready counts from the last check", () => {
  const rerun = pr({ ci: { start: at(3000), end: at(5), firstEnd: at(2980), running: false, failed: 0, passed: 40, inProgress: 0, total: 40 } });
  const { segments } = pastStages(rerun, NOW);
  assert.equal(segments.find((segment) => segment.kind === "checks").end, at(2980));
  assert.equal(segments.find((segment) => segment.kind === "ready").start, at(5));
});

test("the link hook's events and a transcript scan read the same", () => {
  const links = parseLinks('{"at":1796000000,"kind":"push","repo":"PostHog/posthog","branch":"feat-x"}\nnot json\n{"at":1796000000,"kind":"created","repo":"PostHog/posthog","number":"9"}\n');
  assert.deepEqual(links.map((event) => [event.kind, event.at]), [["push", 1796000000000], ["created", 1796000000000]]);
  const scanned = scanEvents(["git push -u origin feat-x", "git push -u origin HEAD", "1234567..89abcde  master -> origin/master", "github.com/PostHog/posthog/pull/9", "trunk merge 9"], "PostHog/posthog", NOW);
  assert.deepEqual(scanned.map((event) => event.kind), ["push", "touched", "queued"]);
});

test("a session that pushed a PR's branch beats one that only talks about the PR", () => {
  const target = { key: "PostHog/posthog#9", repo: "PostHog/posthog", number: 9, headRef: "feat-x", headSha: "abc" };
  const sharedGit = { branch: "main-checkout-branch", sha: "zzz", repo: "PostHog/posthog", linked: false, top: "/repo" };
  const talk = Array.from({ length: 40 }, () => ({ at: NOW, kind: "touched", repo: "PostHog/posthog", number: "9" }));
  const talker = { address: "talker", tab_name: "1", status: "working", seq: 9, git: sharedGit, work: workOf(talk, NOW) };
  const pusher = { address: "pusher", tab_name: "2", status: "idle", seq: 1, git: sharedGit, work: workOf([{ at: NOW, kind: "push", repo: "PostHog/posthog", branch: "feat-x" }, { at: NOW, kind: "touched", repo: "PostHog/posthog", number: "9" }], NOW) };
  assert.equal(matchAgent(target, [talker, pusher], "#9").address, "pusher");
  const stale = { ...pusher, work: workOf([{ at: NOW - 4 * 24 * HOUR, kind: "push", repo: "PostHog/posthog", branch: "feat-x" }], NOW) };
  assert.equal(matchAgent(target, [stale], "#9"), null);
});

test("grouped by agent: one section per agent, working first, PRs with no agent last", () => {
  const board = buildBoard({
    now: NOW,
    groupBy: "agent",
    prs: [pr({ key: "r#1", number: 1 }), pr({ key: "r#2", number: 2, isDraft: true }), pr({ key: "r#3", number: 3 }), pr({ key: "r#4", number: 4 })],
    agents: { "r#1": { address: "idle", tab_name: "Billing", status: "idle", seq: 2 }, "r#2": { address: "busy", tab_name: "1", title: "✳ Replay", status: "working", seq: 1 }, "r#3": { address: "idle", tab_name: "Billing", status: "idle", seq: 2 } },
  });
  assert.deepEqual(board.sections.map((section) => [section.title, section.summary, section.rows.map((row) => row.pr.number)]), [
    ["Replay", "working now", [2]],
    ["Billing", "idle", [1, 3]],
    ["No agent", "", [4]],
  ]);
});

test("only reading about a PR doesn't make an agent its owner", () => {
  const target = { key: "PostHog/posthog#9", repo: "PostHog/posthog", number: 9, headRef: "feat-x" };
  const reader = { address: "reader", tab_name: "1", status: "working", seq: 1, git: null, work: workOf(Array.from({ length: 10 }, () => ({ at: NOW, kind: "touched", repo: "PostHog/posthog", number: "9" })), NOW) };
  assert.equal(matchAgent(target, [reader], "#9"), null);
});
