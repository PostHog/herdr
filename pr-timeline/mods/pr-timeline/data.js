import { exec, shared, setShared, appHome, home, readTextFile, writeTextFile, spaces, panes, agents, hc } from "herdr";
import * as fs from "fs/promises";
import { parseDeploy, MIN, HOUR, SHIPPED_WINDOW } from "./model.js";
import { matchAgent, workOf, loadEvents } from "./agent-links.js";

const DEPLOY_BOT = "deployment-status-posthog";
const DEFAULT_REPOS = ["PostHog/posthog", "PostHog/*"];
const DEFAULT_TRUNK = { repo: "PostHog/posthog", machine: null };
const HISTORY_EVERY = HOUR;
const HISTORY_MERGES = 40;
const HISTORY_PAGE = 10;
const MINE_PAGE = 10;
const MINE_PAGES = 4;
const RUNNING_SUITES_MAX = 40;
const RUN_LOOKUPS_PARALLEL = 6;
const FIRST_ROUND_MS = 15 * MIN;
const HISTORY_TRUNK_CALLS = 24;
const TRUNK_PARALLEL = 4;
const GIT_EVERY = 20000;
const TRANSCRIPT_TAIL = 400000;
const TRUNK_STATES = "Not Ready|Pending Failure|Tests Passed|Pending|Testing|Failed|Cancelled|Merged";
const CHECKOUT_GUESSES = ["Documents/posthog", "Documents/GitHub", "Documents", "code", "dev", "src", "projects", "Projects", "repos", "git", "work", ""];

const dataDir = () => `${appHome()}/data/pr-timeline`;
const historyPath = () => `${dataDir()}/history.json`;
const ms = (iso) => (iso ? Date.parse(iso) : null);
const strip = (text) => text.replace(/\x1b\[[0-9;]*[A-Za-z]/g, "");

// ---- settings, shared with the pull-requests piece

let prsConfig = null;

export async function loadPrsConfig() {
  const text = await readTextFile(`${appHome()}/data/prs-config.json`).catch(() => null);
  let parsed = {};
  try {
    parsed = text ? JSON.parse(text) : {};
  } catch {}
  prsConfig = { repos: parsed.repos?.length ? parsed.repos : DEFAULT_REPOS, checkouts: parsed.checkouts ?? {}, trunk: { ...DEFAULT_TRUNK, ...(parsed.trunk ?? {}) } };
  return prsConfig;
}

export const trunkRepo = () => prsConfig?.trunk?.repo || null;

function repoQualifier(repos) {
  const orgs = new Set(repos.filter((repo) => repo.endsWith("/*")).map((repo) => repo.split("/")[0]));
  const single = repos.filter((repo) => !repo.endsWith("/*") && !orgs.has(repo.split("/")[0]));
  return [...[...orgs].map((org) => `org:${org}`), ...single.map((repo) => `repo:${repo}`)].join(" ");
}

// ---- GitHub

export class Paused extends Error {}

async function graphql(query, variables = {}) {
  const pause = shared("prs.rateLimit");
  if (pause && Date.now() < pause.until) throw new Paused("GitHub rate limit hit; the PR panel is waiting it out.");
  const args = ["api", "graphql", "-f", `query=${query}`];
  for (const [key, value] of Object.entries(variables)) args.push(typeof value === "number" ? "-F" : "-f", `${key}=${value}`);
  let error = null;
  for (let attempt = 0; attempt < ATTEMPTS; attempt++) {
    const result = await exec("gh", args, { timeout: 60000 });
    let parsed = null;
    try {
      parsed = JSON.parse(result.stdout);
    } catch {}
    if (parsed?.data && !parsed.errors?.length) return parsed.data;
    error = new Error(parsed?.errors?.[0]?.message ?? (result.stderr.split("\n").filter((line) => line && !line.startsWith("*")).pop() || `gh exited ${result.code}`));
    if (!TRANSIENT.test(error.message)) break;
  }
  throw error;
}

const SUITES = `commits(last: 1) { nodes { commit { oid checkSuites(first: 100) { nodes { createdAt updatedAt status conclusion workflowRun { event databaseId } } } } } }`;

const PR_FIELDS = `number url title isDraft state createdAt updatedAt mergedAt headRefName baseRefName repository { nameWithOwner }
  mergeable mergeStateStatus reviewDecision additions deletions changedFiles
  timelineItems(last: 5, itemTypes: [READY_FOR_REVIEW_EVENT]) { nodes { ... on ReadyForReviewEvent { createdAt } } }
  ${SUITES}`;

const MINE_QUERY = `query($q: String!, $after: String) { viewer { login }
  search(query: $q, type: ISSUE, first: ${MINE_PAGE}, after: $after) { pageInfo { hasNextPage endCursor }
    nodes { ... on PullRequest { ${PR_FIELDS} comments(last: 12) { nodes { author { login } body } } } } } }`;

const HISTORY_QUERY = `query($q: String!, $after: String) {
  search(query: $q, type: ISSUE, first: ${HISTORY_PAGE}, after: $after) { pageInfo { hasNextPage endCursor }
    nodes { ... on PullRequest { number mergedAt ${SUITES} comments(last: 8) { nodes { author { login } body } } } } } }`;

const TRANSIENT = /HTTP 5\d\d|timeout|timed out|EOF|connection reset|something went wrong/i;
const ATTEMPTS = 3;
const FAILED = ["FAILURE", "TIMED_OUT", "STARTUP_FAILURE", "ACTION_REQUIRED"];

// The head commit's GitHub Actions runs: when they started and ended, and how they went.
export function ciOf(node) {
  const suites = (node.commits?.nodes?.[0]?.commit?.checkSuites?.nodes ?? []).filter((suite) => suite.workflowRun);
  if (!suites.length) return { start: null, end: null, firstEnd: null, running: false, failed: 0, passed: 0, inProgress: 0, total: 0 };
  const running = suites.filter((suite) => suite.status !== "COMPLETED");
  const failed = suites.filter((suite) => suite.status === "COMPLETED" && FAILED.includes(suite.conclusion));
  // A re-run reuses its suite, so a running suite dates from its latest attempt, not from the suite.
  const attemptStart = (suite) => ms(suite.attemptStartAt) ?? ms(suite.createdAt);
  return {
    start: running.length ? Math.min(...running.map(attemptStart)) : Math.min(...suites.map((suite) => ms(suite.createdAt))),
    end: running.length ? null : Math.max(...suites.map((suite) => ms(suite.updatedAt))),
    firstEnd: firstRoundEnd(suites),
    running: running.length > 0,
    failed: failed.length,
    passed: suites.length - running.length - failed.length,
    inProgress: running.length,
    total: suites.length,
  };
}

// When the first round of checks finished: suites started within a few minutes of the first,
// leaving out re-runs and suites a later label or event started. Null while that round runs.
function firstRoundEnd(suites) {
  if (!suites.length) return null;
  const start = Math.min(...suites.map((suite) => ms(suite.createdAt)));
  const round = suites.filter((suite) => ms(suite.createdAt) - start <= FIRST_ROUND_MS);
  if (round.some((suite) => suite.status !== "COMPLETED" && !suite.attemptStartAt)) return null;
  return Math.max(...round.map((suite) => ms(suite.updatedAt)));
}

// How long the first round of checks took, for the estimates.
export function firstRound(node) {
  const suites = (node.commits?.nodes?.[0]?.commit?.checkSuites?.nodes ?? []).filter((suite) => suite.workflowRun && suite.status === "COMPLETED");
  const end = firstRoundEnd(suites);
  return end ? end - Math.min(...suites.map((suite) => ms(suite.createdAt))) : null;
}

function deployOf(node) {
  const comment = (node.comments?.nodes ?? []).findLast((item) => item.author?.login === DEPLOY_BOT);
  return comment ? parseDeploy(comment.body) : null;
}

const sinceDate = (window) => new Date(Date.now() - window).toISOString().slice(0, 10);

function normalize(node, viewer) {
  const repo = node.repository.nameWithOwner;
  const ready = (node.timelineItems?.nodes ?? []).map((item) => ms(item.createdAt)).filter(Boolean);
  return {
    key: `${repo}#${node.number}`,
    repo,
    number: node.number,
    url: node.url,
    title: node.title,
    viewer,
    isDraft: node.isDraft,
    state: node.state,
    createdAt: ms(node.createdAt),
    updatedAt: ms(node.updatedAt),
    mergedAt: ms(node.mergedAt),
    readyAt: ready.length ? Math.max(...ready) : null,
    headRef: node.headRefName,
    baseRef: node.baseRefName,
    headSha: node.commits?.nodes?.[0]?.commit?.oid ?? null,
    mergeable: node.mergeable,
    mergeState: node.mergeStateStatus,
    reviewDecision: node.reviewDecision,
    additions: node.additions,
    deletions: node.deletions,
    changedFiles: node.changedFiles,
    ci: ciOf(node),
    deploy: node.mergedAt ? deployOf(node) : null,
  };
}

async function searchPages(q, pages) {
  const nodes = [];
  let viewer = null;
  let after = null;
  for (let page = 0; page < pages; page++) {
    const data = await graphql(MINE_QUERY, { q, ...(after ? { after } : {}) });
    viewer = data.viewer.login;
    nodes.push(...data.search.nodes.filter((node) => node?.number));
    if (!data.search.pageInfo.hasNextPage) break;
    after = data.search.pageInfo.endCursor;
  }
  return { viewer, nodes };
}

// A re-run reuses its check suite, so a running suite's createdAt can be days old. The workflow
// run's run_started_at is when its latest attempt began.
async function dateRunningSuites(nodes) {
  const running = nodes.flatMap((node) => (node.commits?.nodes?.[0]?.commit?.checkSuites?.nodes ?? []).map((suite) => ({ suite, repo: node.repository.nameWithOwner }))).filter(({ suite }) => suite.workflowRun?.databaseId && suite.status !== "COMPLETED");
  await inBatches(running.slice(0, RUNNING_SUITES_MAX), RUN_LOOKUPS_PARALLEL, async ({ suite, repo }) => {
    const result = await exec("gh", ["api", `repos/${repo}/actions/runs/${suite.workflowRun.databaseId}`, "--jq", ".run_started_at"], { timeout: 20000 }).catch(() => null);
    suite.attemptStartAt = result?.code === 0 ? result.stdout.trim() || null : null;
  });
}

export async function fetchMine() {
  const config = prsConfig ?? (await loadPrsConfig());
  const scope = repoQualifier(config.repos);
  const open = await searchPages(`is:pr is:open author:@me archived:false ${scope}`, MINE_PAGES);
  const merged = await searchPages(`is:pr is:merged author:@me merged:>=${sinceDate(SHIPPED_WINDOW)} ${scope}`, MINE_PAGES);
  await dateRunningSuites(open.nodes);
  const viewer = open.viewer ?? merged.viewer;
  const cutoff = Date.now() - SHIPPED_WINDOW;
  return { at: Date.now(), viewer, prs: [...open.nodes, ...merged.nodes].map((node) => normalize(node, viewer)).filter((pr) => !pr.mergedAt || pr.mergedAt >= cutoff) };
}

// ---- Trunk

const TRUNK_SCRIPT = `cd "$1" 2>/dev/null || exit 90
shift
t=$(command -v trunk 2>/dev/null || ls -d .flox/run/*/bin/trunk 2>/dev/null | head -n 1)
[ -n "$t" ] || exit 91
"$t" "$@" 2>&1`;

let checkout = undefined;

async function isRepo(dir, repo, on) {
  const result = await exec("git", ["-C", dir, "remote", "-v"], { on, timeout: 5000 }).catch(() => null);
  return result?.code === 0 && result.stdout.toLowerCase().includes(repo.toLowerCase());
}

async function trunkCheckout() {
  if (checkout !== undefined) return checkout;
  const repo = trunkRepo();
  const on = prsConfig?.trunk?.machine ?? null;
  if (!repo) return (checkout = null);
  const configured = prsConfig?.checkouts?.[repo];
  const name = repo.split("/")[1];
  const base = on ? (await exec("sh", ["-c", 'printf %s "$HOME"'], { on }).catch(() => null))?.stdout ?? "" : home();
  const candidates = [
    ...(configured ? [configured.replace(/^~/, base)] : []),
    ...spaces().filter((space) => (space.machine ?? null) === on && space.folder).map((space) => space.folder),
    ...CHECKOUT_GUESSES.map((parent) => (parent ? `${base}/${parent}/${name}` : `${base}/${name}`)),
  ];
  for (const dir of [...new Set(candidates)]) {
    if (await isRepo(dir, repo, on)) return (checkout = { dir, on });
  }
  return (checkout = null);
}

export function parseTrunkStatus(out) {
  const flat = strip(out).replace(/\s+/g, " ");
  const year = new Date().getFullYear();
  const steps = [...flat.matchAll(new RegExp(`(\\d\\d)-(\\d\\d) (\\d\\d):(\\d\\d):(\\d\\d)\\S* (?:\\S )?(${TRUNK_STATES})`, "g"))].map((match) => ({
    state: match[6],
    at: Date.UTC(year, Number(match[1]) - 1, Number(match[2]), Number(match[3]), Number(match[4]), Number(match[5])),
  }));
  for (const step of steps) if (step.at > Date.now() + HOUR) step.at = Date.UTC(year - 1, new Date(step.at).getUTCMonth(), new Date(step.at).getUTCDate(), new Date(step.at).getUTCHours(), new Date(step.at).getUTCMinutes());
  return steps;
}

async function trunkSteps(number) {
  const where = await trunkCheckout();
  if (!where) return null;
  const result = await exec("sh", ["-c", TRUNK_SCRIPT, "sh", where.dir, "merge", "status", String(number), "--no-progress"], { on: where.on, timeout: 30000 }).catch(() => null);
  if (!result || result.code === 90 || result.code === 91) return null;
  if (/not found/i.test(result.stdout)) return [];
  const steps = parseTrunkStatus(result.stdout);
  return steps.length ? steps : null;
}

async function inBatches(items, size, work) {
  for (let index = 0; index < items.length; index += size) await Promise.all(items.slice(index, index + size).map(work));
}

// Trunk steps for merged PRs never change, so they're kept with the history.
export async function trunkForMerged(prs, history) {
  const known = history.trunk ?? {};
  const missing = prs.filter((pr) => pr.mergedAt && pr.repo === trunkRepo() && !known[pr.number]);
  if (!missing.length) return false;
  await inBatches(missing, TRUNK_PARALLEL, async (pr) => {
    const steps = await trunkSteps(pr.number);
    if (steps) known[pr.number] = steps;
  });
  history.trunk = known;
  await saveHistory(history);
  return true;
}

// ---- history of recent merges, for the estimates

let historyRaw = null;

export async function readHistory() {
  historyRaw = await readTextFile(historyPath()).catch(() => null);
  try {
    return historyRaw ? JSON.parse(historyRaw) : { at: 0, merges: [], trunk: {} };
  } catch {
    return { at: 0, merges: [], trunk: {} };
  }
}

async function saveHistory(history) {
  const text = JSON.stringify(history);
  await exec("mkdir", ["-p", dataDir()]);
  try {
    await writeTextFile(historyPath(), text, historyRaw);
  } catch {
    historyRaw = await readTextFile(historyPath()).catch(() => null);
    await writeTextFile(historyPath(), text, historyRaw).catch(() => null);
  }
  historyRaw = text;
}

export const historyStale = (history) => Date.now() - (history?.at ?? 0) > HISTORY_EVERY;

export async function refreshHistory(history) {
  const repo = trunkRepo();
  if (!repo) return history;
  const nodes = [];
  let after = null;
  while (nodes.length < HISTORY_MERGES) {
    const data = await graphql(HISTORY_QUERY, { q: `repo:${repo} is:pr is:merged merged:>=${sinceDate(36 * HOUR)} sort:updated-desc`, ...(after ? { after } : {}) });
    nodes.push(...data.search.nodes);
    if (!data.search.pageInfo.hasNextPage) break;
    after = data.search.pageInfo.endCursor;
  }
  const trunk = history.trunk ?? {};
  const merges = nodes
    .filter((node) => node?.number && node.mergedAt)
    .map((node) => ({ number: node.number, mergedAt: ms(node.mergedAt), ci: firstRound(node), deploy: deployOf(node) }));
  const missing = merges.filter((merge) => !trunk[merge.number]).slice(0, HISTORY_TRUNK_CALLS);
  await inBatches(missing, TRUNK_PARALLEL, async (merge) => {
    const steps = await trunkSteps(merge.number);
    if (steps) trunk[merge.number] = steps;
  });
  const keep = new Set(merges.map((merge) => String(merge.number)));
  for (const number of Object.keys(trunk)) if (!keep.has(number) && Number(number) < Math.min(...merges.map((merge) => merge.number))) delete trunk[number];
  const next = { at: Date.now(), merges: merges.map((merge) => ({ ...merge, trunk: trunk[merge.number] ?? null })), trunk };
  await saveHistory(next);
  return next;
}

// ---- agents: which terminal works on which branch

const gitCache = new Map();
const sessionCache = new Map();

async function claudeSession(terminal, on) {
  const result = await hc(["get", terminal, "--json"]).catch(() => null);
  if (result?.code !== 0) return null;
  let pid;
  try {
    pid = JSON.parse(result.stdout).foreground?.pid;
  } catch {
    return null;
  }
  if (!pid) return null;
  const cached = sessionCache.get(`${terminal}:${pid}`);
  if (cached) return cached;
  const dir = on ? (await exec("sh", ["-c", 'printf %s "$HOME"'], { on }).catch(() => null))?.stdout : home();
  const text = dir ? await readTextFile(`${dir}/.claude/sessions/${pid}.json`, { on }).catch(() => null) : null;
  if (!text) return null;
  try {
    const session = JSON.parse(text);
    if (!session.sessionId || !session.cwd) return null;
    const found = { id: session.sessionId, cwd: session.cwd, transcript: `${dir}/.claude/projects/${session.cwd.replace(/[^A-Za-z0-9]/g, "-")}/${session.sessionId}.jsonl`, on };
    sessionCache.set(`${terminal}:${pid}`, found);
    return found;
  } catch {
    return null;
  }
}

async function transcriptFolder(session) {
  const tail = await exec("tail", ["-c", "200000", session.transcript], { on: session.on }).catch(() => null);
  const folders = tail?.code === 0 ? [...tail.stdout.matchAll(/"cwd":"((?:[^"\\]|\\.)*)"/g)] : [];
  return folders.length ? JSON.parse(`"${folders.at(-1)[1]}"`) : session.cwd;
}

async function gitAt(cwd, on) {
  const key = `${on ?? ""}\0${cwd}`;
  const cached = gitCache.get(key);
  if (cached && Date.now() - cached.at < GIT_EVERY) return cached.value;
  const result = await exec("git", ["rev-parse", "HEAD", "--abbrev-ref", "HEAD", "--path-format=absolute", "--git-dir", "--git-common-dir", "--show-toplevel"], { cwd, on, timeout: 5000 }).catch(() => null);
  const remote = await exec("git", ["remote", "get-url", "origin"], { cwd, on, timeout: 5000 }).catch(() => null);
  let value = null;
  if (result?.code === 0) {
    const [sha, branch, gitDir, common, top] = result.stdout.trim().split("\n");
    const url = remote?.code === 0 ? remote.stdout.trim().replace(/\.git$/, "") : "";
    const repo = url.match(/[/:]([^/:]+\/[^/]+)$/)?.[1] ?? null;
    value = { sha, branch, repo, linked: gitDir !== common, top };
  }
  gitCache.set(key, { at: Date.now(), value });
  return value;
}

// Each agent with the branch it works on: Claude Code's comes from its transcript,
// since it moves into worktrees without moving its process.
export async function agentWork() {
  const machineOf = new Map(spaces().map((space) => [space.id, space.machine ?? null]));
  const paneOf = new Map(panes().map((pane) => [pane.pane, pane]));
  const out = [];
  for (const agent of agents()) {
    const pane = paneOf.get(agent.pane);
    const on = machineOf.get(agent.space) ?? null;
    let cwd = pane?.cwd ?? null;
    let session = null;
    if (agent.app === "claude-code" || agent.program?.key === "claude") {
      session = await claudeSession(agent.address, on);
      if (session) cwd = await transcriptFolder(session);
    }
    const git = cwd ? await gitAt(cwd, on) : null;
    const events = session ? await sessionEvents(session) : null;
    out.push({ ...agent, cwd, on, git, transcript: session?.transcript ?? null, session: session?.id ?? null, linked: Boolean(events?.linked), work: events ? workOf(events.events, Date.now()) : null });
  }
  return out;
}

// ---- what each Claude session did: the link hook's file, else a scan of its transcript

export const linksDir = () => `${appHome()}/data/agent-links`;

const sessionEvents = (session) => loadEvents(session, { readTextFile, exec, linksDir: linksDir(), repo: trunkRepo() ?? "" });

// ---- the link hook in Claude Code's settings

export const hookPath = () => `${appHome()}/mods/pr-timeline/link-hook.sh`;
const shq = (text) => `'${String(text).replace(/'/g, `'\\''`)}'`;
const hookCommand = () => `[ -f ${shq(hookPath())} ] && sh ${shq(hookPath())} || true`;
const isOurs = (hook) => typeof hook?.command === "string" && hook.command.includes("/mods/pr-timeline/link-hook.sh");

async function claudeSettingsPath() {
  const result = await exec("/bin/sh", ["-c", 'printf %s "${CLAUDE_CONFIG_DIR:-$HOME/.claude}"']).catch(() => null);
  return `${result?.code === 0 && result.stdout ? result.stdout : `${home()}/.claude`}/settings.json`;
}

export async function hookState() {
  const path = await claudeSettingsPath();
  const text = await readTextFile(path).catch(() => null);
  let settings = {};
  try {
    settings = text ? JSON.parse(text) : {};
  } catch {
    return { path, text, settings: null, connected: false, error: `${path} isn't valid JSON.` };
  }
  const connected = (settings.hooks?.PostToolUse ?? []).some((group) => (group.hooks ?? []).some(isOurs));
  return { path, text, settings, connected, error: null };
}

// Writes a full copy beside the real file (following a symlink) and renames it over, so a failed
// write leaves settings.json as it was. The same steps as the claude-usage piece.
const REPLACE = [
  'src="$1"; t="$2"; new=""',
  'trap \'rm -f "$src" "$new"\' EXIT',
  "n=0",
  'while [ -L "$t" ] && [ "$n" -lt 40 ]; do',
  '  l="$(readlink "$t")"',
  '  case "$l" in /*) t="$l" ;; *) t="$(dirname "$t")/$l" ;; esac',
  "  n=$((n + 1))",
  "done",
  'new="$(mktemp "$t.XXXXXX")" || exit 1',
  'cat "$src" > "$new" || exit 1',
  'if [ -e "$t" ]; then',
  '  case "$(uname)" in Darwin) mode="$(stat -f %Lp "$t")" ;; *) mode="$(stat -c %a "$t")" ;; esac',
  '  chmod "$mode" "$new" || exit 1',
  "fi",
  'mv -f "$new" "$t"',
].join("\n");

async function writeSettings(state, settings) {
  const now = await readTextFile(state.path).catch(() => null);
  if (now !== state.text) throw new Error("Claude Code's settings changed while this ran. Try again.");
  await exec("/bin/sh", ["-c", 'umask 077; mkdir -p "$1"', "sh", dataDir()]);
  const tmp = `${dataDir()}/settings-${Date.now()}-${Math.random().toString(36).slice(2, 10)}.json`;
  await fs.writeFile(tmp, `${JSON.stringify(settings, null, 2)}\n`);
  const result = await exec("/bin/sh", ["-c", REPLACE, "sh", tmp, state.path]);
  if (result.code !== 0) throw new Error(result.stderr.trim() || `Couldn't write ${state.path}`);
}

export async function connectHook() {
  const state = await hookState();
  if (!state.settings) throw new Error(state.error);
  if (state.connected) return;
  const settings = JSON.parse(JSON.stringify(state.settings));
  settings.hooks = settings.hooks ?? {};
  settings.hooks.PostToolUse = [...(settings.hooks.PostToolUse ?? []), { matcher: "Bash", hooks: [{ type: "command", command: hookCommand() }] }];
  await writeSettings(state, settings);
}

export async function disconnectHook() {
  const state = await hookState();
  if (!state.settings || !state.connected) return;
  const settings = JSON.parse(JSON.stringify(state.settings));
  const groups = settings.hooks.PostToolUse.map((group) => ({ ...group, hooks: (group.hooks ?? []).filter((hook) => !isOurs(hook)) })).filter((group) => group.hooks.length);
  if (groups.length) settings.hooks.PostToolUse = groups;
  else delete settings.hooks.PostToolUse;
  if (!Object.keys(settings.hooks).length) delete settings.hooks;
  await writeSettings(state, settings);
}

// The agent on a PR; the rule is matchAgent's, in model.js.
export const agentFor = (pr, work) => matchAgent(pr, work, pr.repo === trunkRepo() ? `#${pr.number}` : `${pr.repo}#${pr.number}`);

// The last few things said in a Claude Code session, newest last.
export async function lastMessages(agent, count = 4) {
  if (!agent?.transcript) return [];
  const tail = await exec("tail", ["-c", String(TRANSCRIPT_TAIL), agent.transcript], { on: agent.on }).catch(() => null);
  if (tail?.code !== 0) return [];
  const out = [];
  for (const line of tail.stdout.split("\n")) {
    if (!line.startsWith("{")) continue;
    let entry;
    try {
      entry = JSON.parse(line);
    } catch {
      continue;
    }
    if (entry.isSidechain || entry.isMeta || !["user", "assistant"].includes(entry.type)) continue;
    const content = entry.message?.content;
    const text = typeof content === "string" ? content : Array.isArray(content) ? content.filter((part) => part.type === "text").map((part) => part.text).join("\n") : "";
    const clean = text.trim();
    if (!clean || clean.startsWith("<") || clean.startsWith("[Request interrupted")) continue;
    out.push({ who: entry.type, text: clean, at: ms(entry.timestamp) });
  }
  return out.slice(-count);
}

// ---- asking the pull-requests piece to show or start Claude on a PR

export function requestClaude(pr) {
  setShared("prs.claude.request", {
    at: Date.now(),
    pr: { repo: pr.repo, number: pr.number, title: pr.title, url: pr.url, headRef: pr.headRef, baseRef: pr.baseRef, author: pr.viewer, mine: true, isDraft: pr.isDraft, state: pr.state, additions: pr.additions, deletions: pr.deletions },
  });
}

export const CACHE_KEY = "pr-timeline.cache";
