// Pure: turns PRs, Trunk steps, deploy rows and history into timeline rows. No herdr imports,
// so `node --test` can run it.

export const MIN = 60000;
export const HOUR = 60 * MIN;

const DEFAULTS = { ci: 25 * MIN, wait: 6 * MIN, test: 22 * MIN, merge: MIN, toDev: 27 * MIN, toProd: 45 * MIN };
const MIN_HISTORY = 4;
const SLOW_QUANTILE = 0.9;
const QUIET_AFTER = 24 * HOUR;
const SHIPPED_FOR = 48 * HOUR;

export const SECTIONS = [
  { id: "shipping", title: "Shipping", icon: "globe", tone: "deploy" },
  { id: "queue", title: "Merge queue", icon: "queue", tone: "queue" },
  { id: "ready", title: "Ready, not queued", icon: "check", tone: "ok" },
  { id: "running", title: "Checks running", icon: "loader", tone: "checks" },
  { id: "failing", title: "Failing", icon: "alert", tone: "bad" },
  { id: "review", title: "In review", icon: "comment", tone: "warn" },
  { id: "agents", title: "Agents working", icon: "bot", tone: "checks" },
  { id: "drafts", title: "Drafts", icon: "draft", tone: "checks" },
  { id: "shipped", title: "Shipped", icon: "globe", tone: "deploy", compact: true },
  { id: "quiet", title: "Quiet", icon: "moon", tone: "checks", compact: true },
];

export const STAGE_NAMES = {
  checks: "Checks",
  failed: "Failed",
  ready: "Ready, not queued",
  waiting: "Submitted",
  queue: "Queue",
  testing: "Testing",
  merge: "Merging",
  build: "Build",
  deploy: "Deploy",
};

// ---- small helpers

export function duration(ms) {
  const minutes = Math.max(0, Math.round(ms / MIN));
  if (minutes < 60) return `${minutes}m`;
  const hours = Math.floor(minutes / 60);
  if (hours < 48) return `${hours}h ${String(minutes % 60).padStart(2, "0")}m`;
  return `${Math.floor(hours / 24)}d ${hours % 24}h`;
}

export function clock(at) {
  const date = new Date(at);
  return `${String(date.getHours()).padStart(2, "0")}:${String(date.getMinutes()).padStart(2, "0")}`;
}

export const ordinal = (n) => `${n}${n % 10 === 1 && n % 100 !== 11 ? "st" : n % 10 === 2 && n % 100 !== 12 ? "nd" : n % 10 === 3 && n % 100 !== 13 ? "rd" : "th"}`;
const plural = (n, word) => `${n} ${word}${n === 1 ? "" : "s"}`;

export function quantile(values, q) {
  const sorted = values.filter((value) => Number.isFinite(value) && value > 0).sort((a, b) => a - b);
  if (!sorted.length) return null;
  const at = (sorted.length - 1) * q;
  const low = Math.floor(at);
  const high = Math.ceil(at);
  return sorted[low] + (sorted[high] - sorted[low]) * (at - low);
}

// ---- the deploy bot's comment

const DEPLOY_ROW = /\|\s*\*\*(dev|prod-us|prod-eu)\*\*\s*\|([^|]*)\|([^|]*)\|/g;
const DEPLOY_KEYS = { dev: "dev", "prod-us": "us", "prod-eu": "eu" };

export function parseDeploy(body) {
  if (!body || !body.includes("Deploy status")) return null;
  const out = {};
  for (const [, env, status, when] of body.matchAll(DEPLOY_ROW)) {
    const text = status.toLowerCase();
    const state = /deployed|success/.test(text) ? "deployed" : /fail|error/.test(text) ? "failed" : /progress|deploying|running|rolling/.test(text) ? "deploying" : "pending";
    const time = when.match(/(\d{4})-(\d\d)-(\d\d)[ T](\d\d):(\d\d)/);
    const at = time ? Date.UTC(Number(time[1]), Number(time[2]) - 1, Number(time[3]), Number(time[4]), Number(time[5])) : null;
    out[DEPLOY_KEYS[env]] = { state, at };
  }
  return Object.keys(out).length ? out : null;
}

const deployedAt = (row) => (row?.state === "deployed" ? row.at : null);

// When it's live in production: every prod region the bot lists has deployed.
export function liveAt(deploy) {
  if (!deploy) return null;
  const prod = [deploy.us, deploy.eu].filter(Boolean);
  if (!prod.length || prod.some((row) => !deployedAt(row))) return null;
  return Math.max(...prod.map(deployedAt));
}

// ---- Trunk

// The last successful run through the queue: when it was submitted, waited, tested, passed, merged.
export function trunkPhases(steps) {
  const list = [...(steps ?? [])].sort((a, b) => a.at - b.at);
  const mergedIndex = list.findLastIndex((step) => step.state === "Merged");
  const end = mergedIndex >= 0 ? mergedIndex : list.length - 1;
  const before = (state, until) => {
    for (let index = until; index >= 0; index--) if (list[index].state === state) return { at: list[index].at, index };
    return null;
  };
  const passed = before("Tests Passed", end);
  const testing = before("Testing", passed ? passed.index : end);
  const pending = before("Pending", testing ? testing.index : end);
  return {
    pending: pending?.at ?? null,
    testing: testing?.at ?? null,
    passed: passed?.at ?? null,
    merged: mergedIndex >= 0 ? list[mergedIndex].at : null,
  };
}

// ---- history: p50 and p90 per stage, from recent merges in the repo

export function estimates(history) {
  const merges = history?.merges ?? [];
  const lists = { ci: [], wait: [], test: [], merge: [], toDev: [], toProd: [] };
  for (const merge of merges) {
    if (merge.ci) lists.ci.push(merge.ci);
    if (merge.trunk) {
      const phases = trunkPhases(merge.trunk);
      const known = (...values) => values.every((value) => value != null);
      if (known(phases.pending, phases.testing)) lists.wait.push(phases.testing - phases.pending);
      if (known(phases.testing, phases.passed)) lists.test.push(phases.passed - phases.testing);
      if (known(phases.passed, phases.merged)) lists.merge.push(phases.merged - phases.passed);
    }
    const dev = deployedAt(merge.deploy?.dev);
    const live = liveAt(merge.deploy);
    if (merge.mergedAt && dev) lists.toDev.push(dev - merge.mergedAt);
    if (merge.mergedAt && live) lists.toProd.push(live - merge.mergedAt);
  }
  const out = {};
  for (const [key, values] of Object.entries(lists)) {
    const enough = values.length >= MIN_HISTORY;
    const p50 = enough ? quantile(values, 0.5) : DEFAULTS[key];
    const p90 = enough ? quantile(values, SLOW_QUANTILE) : DEFAULTS[key] * 1.6;
    out[key] = { p50, p90, n: values.length, guessed: !enough };
  }
  return out;
}

// ---- classifying one PR

const QUEUE_LIVE = ["Not Ready", "Pending", "Testing", "Tests Passed", "Pending Failure"];

const isOpen = (pr) => pr.state === "OPEN";
const ciFailing = (pr) => pr.ci.failed > 0 && !pr.ci.running && pr.mergeState !== "UNSTABLE";
const conflicts = (pr) => pr.mergeable === "CONFLICTING" || pr.mergeState === "DIRTY";
const inQueue = (pr) => isOpen(pr) && QUEUE_LIVE.includes(pr.trunk?.state);

export function readyToMerge(pr) {
  if (!isOpen(pr) || pr.isDraft || inQueue(pr) || pr.ci.running || !pr.ci.total) return false;
  if (["REVIEW_REQUIRED", "CHANGES_REQUESTED"].includes(pr.reviewDecision)) return false;
  if (conflicts(pr) || ciFailing(pr)) return false;
  return ["CLEAN", "UNSTABLE", "HAS_HOOKS", "BLOCKED", "UNKNOWN", "BEHIND", undefined, null].includes(pr.mergeState);
}

const working = (agent) => agent?.status === "working";

export function sectionOf(pr, { agent, now }) {
  if (pr.state === "MERGED") return liveAt(pr.deploy) || !pr.deploy ? "shipped" : "shipping";
  if (inQueue(pr)) return "queue";
  if (pr.isDraft) return now - pr.updatedAt > QUIET_AFTER && !working(agent) ? "quiet" : "drafts";
  if (conflicts(pr) || ciFailing(pr) || pr.trunk?.state === "Failed") return "failing";
  if (pr.ci.running) return "running";
  if (readyToMerge(pr)) return "ready";
  if (pr.reviewDecision === "CHANGES_REQUESTED" || pr.threads?.human > 0 || pr.reviewDecision === "REVIEW_REQUIRED") {
    return now - pr.updatedAt > QUIET_AFTER && !working(agent) ? "quiet" : "review";
  }
  if (working(agent)) return "agents";
  return now - pr.updatedAt > QUIET_AFTER ? "quiet" : "review";
}

// ---- stages already behind us

function mergeSegments(segments) {
  const out = [];
  for (const segment of segments) {
    const last = out.at(-1);
    if (last && last.kind === segment.kind && Math.abs(last.end - segment.start) < MIN) {
      last.end = segment.end;
      last.live = segment.live;
    } else out.push({ ...segment });
  }
  return out;
}

function trunkSegments(pr, now) {
  const steps = [...(pr.trunk?.steps ?? [])].sort((a, b) => a.at - b.at);
  const segments = [];
  const markers = [];
  const kindOf = { "Not Ready": "waiting", Pending: "queue", Testing: "testing", "Tests Passed": "testing", "Pending Failure": "failed" };
  steps.forEach((step, index) => {
    const next = steps[index + 1];
    if (step.state === "Failed") markers.push({ kind: "ejected", at: step.at, tip: `Ejected from the merge queue at ${clock(step.at)}` });
    if (step.state === "Cancelled") markers.push({ kind: "removed", at: step.at, tip: `Removed from the merge queue at ${clock(step.at)}` });
    if (step.state === "Pending") markers.push({ kind: "queued", at: step.at, tip: `Added to the merge queue at ${clock(step.at)}` });
    const kind = kindOf[step.state];
    if (!kind) return;
    const live = !next && isOpen(pr);
    const end = next ? next.at : live ? now : step.at;
    if (end <= step.at) return;
    segments.push({ kind: next?.state === "Failed" ? "failed" : kind, start: step.at, end, live });
  });
  return { segments: mergeSegments(segments), markers };
}

function firstQueueStep(pr, after) {
  return (pr.trunk?.steps ?? []).filter((step) => step.at >= after && ["Not Ready", "Pending"].includes(step.state)).sort((a, b) => a.at - b.at)[0]?.at ?? null;
}

export function pastStages(pr, now) {
  const segments = [];
  const markers = [{ kind: "opened", at: pr.createdAt, tip: `Opened at ${clock(pr.createdAt)}` }];
  const ci = pr.ci;
  if (ci.start) {
    // A re-run late in a PR's life would stretch the bar over days, so it shows the first round.
    const end = ci.running ? now : ci.firstEnd ?? ci.end ?? ci.start;
    segments.push({ kind: ci.failed && !ci.running ? "failed" : "checks", start: ci.start, end, live: ci.running, label: ci.failed && !ci.running ? "failed" : null });
  }
  if (ci.start && ci.end && !ci.running && !ci.failed && !pr.isDraft) {
    const start = Math.max(ci.end, pr.readyAt ?? 0);
    const queuedAt = firstQueueStep(pr, start);
    const stillReady = isOpen(pr) && readyToMerge(pr);
    const end = queuedAt ?? (pr.mergedAt ? pr.mergedAt : stillReady ? now : null);
    if (end && end - start >= MIN) segments.push({ kind: "ready", start, end, live: !queuedAt && stillReady });
  }
  const trunk = trunkSegments(pr, now);
  segments.push(...trunk.segments);
  markers.push(...trunk.markers);
  if (pr.mergedAt) {
    markers.push({ kind: "merged", at: pr.mergedAt, tip: `Merged at ${clock(pr.mergedAt)}` });
    const dev = deployedAt(pr.deploy?.dev);
    const live = liveAt(pr.deploy);
    if (pr.deploy) {
      segments.push({ kind: "build", start: pr.mergedAt, end: dev ?? (live ? live : now), live: !dev && !live });
      if (dev) segments.push({ kind: "deploy", start: dev, end: live ?? now, live: !live });
    }
    if (live) markers.push({ kind: "live", at: live, tip: `Live in production at ${clock(live)}` });
  }
  return { segments: segments.filter((segment) => segment.end > segment.start).sort((a, b) => a.start - b.start), markers };
}

// ---- forecasts

const PHASES = ["checks", "queue", "testing", "merge", "build", "deploy"];
const PHASE_EST = { checks: "ci", queue: "wait", testing: "test", merge: "merge", build: "toDev" };

function phaseLength(phase, est) {
  if (phase === "deploy") return { p50: Math.max(5 * MIN, est.toProd.p50 - est.toDev.p50), p90: Math.max(8 * MIN, est.toProd.p90 - est.toDev.p50) };
  return est[PHASE_EST[phase]];
}

// Where the forecast starts: the phase the PR is in and when that phase began.
function forecastStart(pr) {
  if (pr.state === "MERGED") {
    if (!pr.deploy || liveAt(pr.deploy)) return null;
    const dev = deployedAt(pr.deploy.dev);
    return dev ? { phase: "deploy", since: dev, to: "deploy" } : { phase: "build", since: pr.mergedAt, to: "deploy" };
  }
  if (!isOpen(pr)) return null;
  const trunk = pr.trunk;
  const deploys = Boolean(pr.deploys);
  const to = deploys ? "deploy" : "merge";
  if (inQueue(pr)) {
    switch (trunk.state) {
      case "Not Ready":
        return pr.ci.running ? { phase: "checks", since: pr.ci.start, to } : null;
      case "Pending":
        return { phase: "queue", since: trunk.since, to };
      case "Testing":
        return { phase: "testing", since: trunk.since, to };
      case "Tests Passed":
        return { phase: "merge", since: trunk.since, to };
      default:
        return null;
    }
  }
  if (pr.ci.running && pr.ci.start) return { phase: "checks", since: pr.ci.start, to: "checks" };
  return null;
}

export function forecast(pr, est, now) {
  const start = forecastStart(pr);
  if (!start) return null;
  const parts = [];
  let at = now;
  let slow = false;
  let mergesAt = null;
  const from = PHASES.indexOf(start.phase);
  const to = PHASES.indexOf(start.to);
  for (let index = from; index <= to; index++) {
    const phase = PHASES[index];
    const length = phaseLength(phase, est);
    let end;
    if (index === from) {
      end = Math.max(now + MIN, start.since + length.p50);
      slow = now - start.since > length.p90;
    } else end = at + length.p50;
    parts.push({ kind: phase, start: at, end, slow: index === from && slow });
    at = end;
    if (phase === "merge") mergesAt = end;
  }
  const end = at;
  const left = duration(end - now);
  const text = start.to === "checks" ? `done in ${left}` : start.to === "merge" ? `merges in ${left}` : `live in ${left}`;
  return { parts, end, text, slow, mergesAt, done: start.to };
}

// ---- what's next, in words

function stackWaiting(pr, rowsByNumber) {
  if (!pr.stack || pr.stack.layer <= 1) return null;
  const root = rowsByNumber.get(pr.stack.root);
  return root && root !== pr ? pr.stack.root : null;
}

// Why Trunk holds a submitted PR back: GitHub's rules don't let it merge yet.
function notReadyWhy(pr) {
  if (conflicts(pr)) return "has conflicts";
  if (ciFailing(pr)) return "checks failing";
  if (pr.reviewDecision === "REVIEW_REQUIRED" || pr.reviewDecision === "CHANGES_REQUESTED" || (pr.mergeState === "BLOCKED" && !pr.approvals)) return "needs an approval";
  if (pr.mergeState === "BEHIND") return "behind its base";
  return "waiting on GitHub";
}

function action(pr, section, { agent }) {
  switch (section) {
    case "ready":
      return { text: "add to the queue", tone: "ok" };
    case "failing":
      if (conflicts(pr)) return { text: "resolve conflicts", tone: "bad" };
      if (pr.trunk?.state === "Failed") return { text: "ejected, needs a fix", tone: "bad" };
      return { text: working(agent) ? "an agent is fixing it" : "checks need a fix", tone: "bad" };
    case "review":
      if (pr.reviewDecision === "CHANGES_REQUESTED") return { text: "address the changes", tone: "warn" };
      if (pr.threads?.human) return { text: "resolve threads", tone: "warn" };
      if (pr.reviewDecision === "REVIEW_REQUIRED") return { text: "needs a review", tone: "warn" };
      return { text: "waiting", tone: "dim" };
    case "drafts":
      return pr.ci.total && !pr.ci.failed && !pr.ci.running ? { text: "mark ready", tone: "dim" } : { text: "draft", tone: "dim" };
    case "agents":
      return { text: "agent working", tone: "dim" };
    case "queue":
      if (pr.trunk?.state === "Pending Failure") return { text: "queue run failing", tone: "bad" };
      if (pr.trunk?.state === "Not Ready" && !pr.ci.running) return { text: `queued, ${notReadyWhy(pr)}`, tone: "queue" };
      return null;
    default:
      return null;
  }
}

function status(pr, section, { now, agent, trunk }) {
  const since = (at) => duration(now - at);
  switch (section) {
    case "shipping": {
      const dev = deployedAt(pr.deploy?.dev);
      return { label: dev ? "Deploying" : "Building", tone: "deploy", sub: dev ? `on dev since ${clock(dev)}` : `merged ${clock(pr.mergedAt)}` };
    }
    case "queue": {
      const state = pr.trunk.state;
      const run = pr.testRun?.checks;
      const progress = run?.total ? (run.passed + run.failed) / run.total : null;
      const sub = run ? `${run.inProgress} running${run.failed ? `, ${run.failed} failed` : ""}` : null;
      if (state === "Pending") {
        const pending = (trunk?.listing?.items ?? []).filter((item) => item.state === "Pending");
        const position = pending.findIndex((item) => item.number === pr.number) + 1;
        return { label: position ? `${ordinal(position)} in line` : "In line", tone: "queue", sub: `waiting ${since(pr.trunk.since)}` };
      }
      if (state === "Testing") return { label: "Testing", tone: "queue", sub: sub ?? `for ${since(pr.trunk.since)}`, progress };
      if (state === "Tests Passed") return { label: "Merging", tone: "ok", sub: "tests passed" };
      if (state === "Pending Failure") return { label: "Queue failing", tone: "bad", sub, progress };
      return { label: "Submitted", tone: "queue", sub: pr.ci.running ? "waits for checks" : `${notReadyWhy(pr)}, ${since(pr.trunk.since)}` };
    }
    case "ready":
      return { label: `ready for ${since(Math.max(pr.ci.end ?? now, pr.readyAt ?? 0))}`, tone: "ok" };
    case "running": {
      const done = pr.ci.passed + pr.ci.failed;
      return { label: `running ${since(pr.ci.start ?? now)}`, tone: "checks", sub: `${pr.ci.inProgress} running${pr.ci.failed ? `, ${pr.ci.failed} failed` : ""}`, progress: pr.ci.total ? done / pr.ci.total : null };
    }
    case "failing":
      if (conflicts(pr)) return { label: "conflicts", tone: "bad", sub: working(agent) ? "agent on it" : "no agent on it" };
      if (pr.trunk?.state === "Failed") return { label: "ejected", tone: "bad", sub: working(agent) ? "agent on it" : "no agent on it" };
      return { label: plural(pr.ci.failed, "check") + " failing", tone: "bad", sub: working(agent) ? "agent on it" : "no agent on it" };
    case "review":
      if (pr.reviewDecision === "CHANGES_REQUESTED") return { label: "changes requested", tone: "bad" };
      if (pr.threads?.human) return { label: plural(pr.threads.human, "open thread"), tone: "warn" };
      if (pr.reviewDecision === "REVIEW_REQUIRED") return { label: "needs review", tone: "warn" };
      return { label: "waiting", tone: "dim" };
    case "agents":
      return { label: "no CI yet", tone: "dim" };
    case "drafts":
      return { label: pr.ci.running ? "checks running" : pr.ci.failed ? "checks failing" : pr.ci.total ? "checks green, still a draft" : "draft", tone: "dim" };
    case "shipped":
      return { label: liveAt(pr.deploy) ? clock(liveAt(pr.deploy)) : clock(pr.mergedAt), tone: "deploy" };
    case "quiet":
      return { label: `idle ${since(pr.updatedAt)}`, tone: "dim" };
    default:
      return { label: "", tone: "dim" };
  }
}

// ---- which agent works on a PR: agent-links.js, which space-tree carries an identical copy of

export { parseLinks, scanEvents, workOf, agentScore, matchAgent, MATCH_MIN } from "./agent-links.js";

// ---- joining this piece's fetch with the pull-requests panel's caches

// `fetched` has the timestamps; the panel's PRs add threads, stacks and exact check counts,
// and its Trunk cache has the queue steps of open PRs. Merged PRs' steps come from `mergedTrunk`.
export function joinPrs({ fetched, mine = null, trunk = null, mergedTrunk = {}, deployRepo = null }) {
  const panel = new Map((mine?.prs ?? []).map((pr) => [`${pr.repo}#${pr.number}`, pr]));
  const trunkItems = trunk?.items ?? {};
  return fetched.map((pr) => {
    const own = panel.get(pr.key);
    const out = { ...pr, ci: { ...pr.ci }, deploys: pr.repo === deployRepo, threads: own?.threads ?? { human: 0, bot: 0, total: 0 }, approvals: own?.approvals ?? 0, stack: null, trunk: null, testRun: null };
    if (own && pr.state === "OPEN") {
      if (own.checks?.inProgress > 0 && out.ci.running) Object.assign(out.ci, { passed: own.checks.passed, failed: own.checks.failed, inProgress: own.checks.inProgress, total: own.checks.total });
      if (own.checks && !own.checks.failed && !own.checks.inProgress && own.stackDepth) out.ci.failed = 0;
      if (own.stackSize > 1) out.stack = { root: own.stackRoot, size: own.stackSize, layer: (own.depth ?? 0) + 1 };
    }
    const inTrunk = deployRepo && pr.repo === (trunk?.repo ?? deployRepo);
    if (inTrunk && pr.state === "OPEN" && trunkItems[pr.number]) {
      const item = trunkItems[pr.number];
      out.trunk = { state: item.state, since: item.since, steps: item.steps ?? [], testPr: item.testPr ?? null };
      out.testRun = item.testPr ? trunk.runs?.[item.testPr] ?? null : null;
    } else if (inTrunk && pr.mergedAt && mergedTrunk[pr.number]?.length) {
      const steps = mergedTrunk[pr.number];
      out.trunk = { state: steps.at(-1).state, since: steps.at(-1).at, steps, testPr: null };
    }
    return out;
  });
}

// ---- the board

// What people call an agent: its pane's or tab's name, unless the tab only has a number, else its title.
export function agentName(agent) {
  const tab = /^\d+$/.test(agent.tab_name ?? "") ? null : agent.tab_name;
  return (agent.pane_name || tab || agent.title || agent.program?.name || "agent").replace(/^[^\p{L}\p{N}#@]+/u, "");
}

const STAGE_ORDER = Object.fromEntries(SECTIONS.map((section, index) => [section.id, index]));
const AGENT_LOOK = { working: { summary: "working now", tone: "ready" }, blocked: { summary: "waiting for you", tone: "warn" } };

// The same rows as one section per agent, its PRs in stage order, working agents first;
// PRs no agent is on come last.
export function byAgent(rows) {
  const groups = new Map();
  for (const row of rows) {
    const key = row.agent?.address ?? null;
    if (!groups.has(key)) groups.set(key, []);
    groups.get(key).push(row);
  }
  const rank = (agent) => (agent?.status === "working" ? 0 : agent?.status === "blocked" ? 1 : 2);
  return [...groups.entries()]
    .map(([address, members]) => {
      const agent = members[0].agent;
      const look = AGENT_LOOK[agent?.status] ?? { summary: agent ? "idle" : "", tone: "checks" };
      return {
        id: address ? `agent:${address}` : "agent:none",
        title: agent ? agentName(agent) : "No agent",
        agent,
        icon: agent ? "terminal" : "pr",
        tone: look.tone,
        summary: look.summary,
        rows: members.sort((a, b) => STAGE_ORDER[a.section] - STAGE_ORDER[b.section] || (b.pr.updatedAt ?? 0) - (a.pr.updatedAt ?? 0)),
      };
    })
    .sort((a, b) => Number(!a.agent) - Number(!b.agent) || rank(a.agent) - rank(b.agent) || (b.agent?.seq ?? 0) - (a.agent?.seq ?? 0));
}

export function buildBoard({ prs, trunk = null, history = null, agents = {}, now, groupBy = "stage" }) {
  const est = estimates(history);
  const rowsByNumber = new Map(prs.map((pr) => [pr.number, pr]));
  const rows = prs.map((pr) => {
    const agent = agents[pr.key] ?? null;
    const section = sectionOf(pr, { agent, now });
    const past = pastStages(pr, now);
    const ahead = forecast(pr, est, now);
    const waitsOn = section === "ready" ? stackWaiting(pr, rowsByNumber) : null;
    return {
      key: pr.key,
      pr,
      agent,
      section,
      status: status(pr, section, { now, agent, trunk }),
      segments: past.segments,
      markers: past.markers,
      forecast: ahead,
      action: waitsOn ? { text: `lands with #${waitsOn}'s stack`, tone: "ok" } : action(pr, section, { agent }),
      liveAt: ahead?.done === "deploy" ? ahead.end : null,
    };
  });
  const sections = SECTIONS.map((meta) => {
    const members = rows.filter((row) => row.section === meta.id).sort(orderIn(meta.id));
    return { ...meta, rows: members, summary: sectionSummary(meta.id, members, now) };
  }).filter((section) => section.rows.length);
  return { sections: groupBy === "agent" ? byAgent(rows) : sections, rows, est, top: topBar(rows, history, now) };
}

const orderIn = (section) => (a, b) => {
  if (section === "shipped") return (b.pr.mergedAt ?? 0) - (a.pr.mergedAt ?? 0);
  if (a.liveAt && b.liveAt) return a.liveAt - b.liveAt;
  if (section === "queue") return (a.pr.trunk?.since ?? 0) - (b.pr.trunk?.since ?? 0);
  if (a.pr.stack && b.pr.stack && a.pr.stack.root === b.pr.stack.root) return a.pr.stack.layer - b.pr.stack.layer;
  return b.pr.updatedAt - a.pr.updatedAt;
};

function sectionSummary(id, rows, now) {
  const ends = rows.map((row) => row.forecast?.end).filter(Boolean);
  const latest = ends.length ? Math.max(...ends) : null;
  switch (id) {
    case "shipping":
    case "queue":
      return latest ? `all live in ${duration(latest - now)} · ${clock(latest)}` : "";
    case "ready": {
      const oldest = Math.min(...rows.map((row) => Math.max(row.pr.ci.end ?? now, row.pr.readyAt ?? 0)));
      return `longest ready for ${duration(now - oldest)}`;
    }
    case "running":
      return latest ? `done in ${duration(latest - now)}` : "";
    case "failing": {
      const nobody = rows.filter((row) => !working(row.agent)).length;
      return nobody ? `${nobody} nobody is fixing` : "agents on all of them";
    }
    case "review": {
      const threads = rows.reduce((sum, row) => sum + (row.pr.threads?.human ?? 0), 0);
      return threads ? plural(threads, "open thread") : "";
    }
    case "shipped": {
      const lives = rows.map((row) => liveAt(row.pr.deploy)).filter(Boolean);
      return lives.length ? `last deploy ${clock(Math.max(...lives))}` : "";
    }
    default:
      return "";
  }
}

function topBar(rows, history, now) {
  const toQueue = rows.filter((row) => row.section === "ready" && !row.action?.text.startsWith("lands with"));
  const failing = rows.filter((row) => row.section === "failing" && !working(row.agent));
  const threads = rows.filter((row) => row.section === "review" && (row.pr.threads?.human || row.pr.reviewDecision === "CHANGES_REQUESTED"));
  const needYou = [...toQueue, ...failing, ...threads];
  const parts = [toQueue.length && `${toQueue.length} to queue`, failing.length && `${failing.length} failing, nobody fixing`, threads.length && `${threads.length} with threads`].filter(Boolean);
  const nextLive = rows.filter((row) => row.liveAt).sort((a, b) => a.liveAt - b.liveAt).map((row) => ({ number: row.pr.number, key: row.key, in: row.liveAt - now }));
  const landed = rows.filter((row) => row.pr.mergedAt && now - row.pr.mergedAt < 24 * HOUR && liveAt(row.pr.deploy));
  const lastDeploy = landed.length ? Math.max(...landed.map((row) => liveAt(row.pr.deploy))) : null;
  const prodDeploys = [...new Set((history?.merges ?? []).map((merge) => liveAt(merge.deploy)).filter(Boolean))].sort((a, b) => a - b);
  return { needYou: needYou.map((row) => row.key), needText: parts.join(" · "), nextLive, landed: landed.map((row) => row.key), lastDeploy, prodDeploys };
}

export const SHIPPED_WINDOW = SHIPPED_FOR;
