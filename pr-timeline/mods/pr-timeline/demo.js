// Invented PRs in every state, for trying the board and for screenshots (shift-d toggles it).
import { MIN, HOUR } from "./model.js";

const REPO = "PostHog/posthog";

function pr(now, number, title, overrides) {
  return {
    key: `${REPO}#${number}`,
    repo: REPO,
    number,
    url: `https://github.com/${REPO}/pull/${number}`,
    title,
    viewer: "hedgehog",
    isDraft: false,
    state: "OPEN",
    createdAt: now - 4 * HOUR,
    updatedAt: now - 10 * MIN,
    mergedAt: null,
    readyAt: null,
    headRef: `hedgehog/demo-${number}`,
    baseRef: "master",
    headSha: null,
    mergeable: "MERGEABLE",
    mergeState: "CLEAN",
    reviewDecision: "APPROVED",
    additions: 120,
    deletions: 30,
    changedFiles: 6,
    ci: { start: now - 3.5 * HOUR, end: now - 3.2 * HOUR, running: false, failed: 0, passed: 40, inProgress: 0, total: 40 },
    deploy: null,
    deploys: true,
    threads: { human: 0, bot: 0, total: 0 },
    approvals: 1,
    stack: null,
    trunk: null,
    testRun: null,
    ...overrides,
  };
}

const ago = (now, minutes) => now - minutes * MIN;
const steps = (now, ...pairs) => pairs.map(([state, minutes]) => ({ state, at: ago(now, minutes) }));
const deployed = (now, minutes) => ({ state: "deployed", at: ago(now, minutes) });
const pending = { state: "pending", at: null };

export function demoPrs(now) {
  return [
    pr(now, 2101, "fix(insights): keep the series colour when a trend is exported", {
      createdAt: ago(now, 230), ci: { start: ago(now, 220), end: ago(now, 205), running: false, failed: 0, passed: 40, inProgress: 0, total: 40 },
      state: "MERGED", mergedAt: ago(now, 34),
      trunk: { state: "Merged", since: ago(now, 34), steps: steps(now, ["Pending", 70], ["Testing", 64], ["Tests Passed", 35], ["Merged", 34]) },
      deploy: { dev: deployed(now, 8), us: pending, eu: pending },
    }),
    pr(now, 2102, "feat(surveys): show the response count on each question", {
      createdAt: ago(now, 300), ci: { start: ago(now, 290), end: ago(now, 270), running: false, failed: 0, passed: 40, inProgress: 0, total: 40 },
      state: "MERGED", mergedAt: ago(now, 12),
      trunk: { state: "Merged", since: ago(now, 12), steps: steps(now, ["Pending", 60], ["Testing", 40], ["Tests Passed", 13], ["Merged", 12]) },
      deploy: { dev: pending, us: pending, eu: pending },
    }),
    pr(now, 2103, "fix(cohorts): handle an empty cohort in the query builder", {
      createdAt: ago(now, 190), ci: { start: ago(now, 180), end: ago(now, 166), running: false, failed: 0, passed: 40, inProgress: 0, total: 40 },
      trunk: { state: "Testing", since: ago(now, 9), steps: steps(now, ["Not Ready", 120], ["Pending", 26], ["Testing", 9]) },
      testRun: { checks: { passed: 28, failed: 0, inProgress: 12, total: 40 } },
    }),
    pr(now, 2104, "chore(ci): cache the frontend build between shards", {
      createdAt: ago(now, 160), ci: { start: ago(now, 150), end: ago(now, 138), running: false, failed: 0, passed: 40, inProgress: 0, total: 40 },
      trunk: { state: "Pending", since: ago(now, 6), steps: steps(now, ["Pending", 95], ["Testing", 88], ["Failed", 61], ["Pending", 6]) },
    }),
    pr(now, 2105, "feat(replay): jump to the first error in a recording", {
      createdAt: ago(now, 250), ci: { start: ago(now, 240), end: ago(now, 226), running: false, failed: 0, passed: 40, inProgress: 0, total: 40 },
      stack: { root: 2105, size: 2, layer: 1 },
    }),
    pr(now, 2106, "feat(replay): open the error's stack trace beside the player", {
      createdAt: ago(now, 200), ci: { start: ago(now, 190), end: ago(now, 172), running: false, failed: 0, passed: 40, inProgress: 0, total: 40 },
      stack: { root: 2105, size: 2, layer: 2 }, threads: { human: 1, bot: 0, total: 1 },
    }),
    pr(now, 2107, "perf(api): page the person list by cursor", {
      createdAt: ago(now, 40), ci: { start: ago(now, 7), end: null, running: true, failed: 0, passed: 14, inProgress: 26, total: 40 },
    }),
    pr(now, 2108, "fix(flags): evaluate a flag with no rollout as off", {
      createdAt: ago(now, 150), ci: { start: ago(now, 120), end: ago(now, 95), running: false, failed: 2, passed: 38, inProgress: 0, total: 40 },
    }),
    pr(now, 2109, "feat(notebooks): drag a chart between two notebooks", {
      createdAt: ago(now, 210), reviewDecision: "REVIEW_REQUIRED", threads: { human: 3, bot: 0, total: 3 },
      ci: { start: ago(now, 200), end: ago(now, 186), running: false, failed: 0, passed: 40, inProgress: 0, total: 40 },
    }),
    pr(now, 2110, "feat(onboarding): ask where the user heard about us", {
      isDraft: true, createdAt: ago(now, 130), ci: { start: ago(now, 125), end: ago(now, 112), running: false, failed: 0, passed: 40, inProgress: 0, total: 40 },
    }),
    pr(now, 2111, "chore(api): drop the old embedded messages endpoint", {
      createdAt: ago(now, 420), ci: { start: ago(now, 410), end: ago(now, 395), running: false, failed: 0, passed: 40, inProgress: 0, total: 40 },
      state: "MERGED", mergedAt: ago(now, 150),
      trunk: { state: "Merged", since: ago(now, 150), steps: steps(now, ["Pending", 190], ["Testing", 184], ["Tests Passed", 151], ["Merged", 150]) },
      deploy: { dev: deployed(now, 124), us: deployed(now, 104), eu: deployed(now, 103) },
    }),
  ];
}

// An agent per state worth showing: one working, one waiting for the person.
export function demoAgents(prs) {
  const byNumber = new Map(prs.map((item) => [item.number, item]));
  const agent = (number, name, status) => ({ address: `demo-${number}`, space: null, tab: null, tab_name: name, space_name: "posthog", status, seq: number, title: name, program: { name: "Claude Code" } });
  return {
    [byNumber.get(2108).key]: agent(2108, "Fix the flag rollout tests", "working"),
    [byNumber.get(2103).key]: agent(2103, "Cohort query builder", "idle"),
    [byNumber.get(2109).key]: agent(2109, "Notebook drag and drop", "blocked"),
  };
}
