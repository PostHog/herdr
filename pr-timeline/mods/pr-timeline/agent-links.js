// Which agent works on which PR, shared by the pr-timeline and space-tree pieces. Herdr doesn't
// let one mod import another's code, so each carries a copy of this file, and
// pr-timeline/test/agent-links.test.js fails when the two differ. Edit one, copy it over.
//
// What an agent did comes from the link hook (pr-timeline's link-hook.sh, writing
// data/agent-links/<session>.jsonl in Herdr's folder), or, for a Claude Code session without
// that file, from a scan of its transcript. No Herdr imports, so `node --test` can run it.

const MIN = 60000;
const HOUR = 60 * MIN;

// Events come from the link hook (data/agent-links/<session>.jsonl), or, for a session that
// started before it, from a scan of its transcript. Each is one of: checkout (a branch its git
// commands ran in), push, created, queued, touched (gh pr on a PR).
const EVENT_WEIGHT = { push: 10, created: 12, queued: 8, touched: 3, checkout: 4 };
// The most each kind adds for one PR or branch, so a session that only talks about a PR can't outweigh the one that pushed it.
const KIND_CAP = { push: 30, created: 12, queued: 16, touched: 15, checkout: 20 };
const EVENTS_FOR = 3 * 24 * HOUR;
const CURRENT_FOR = 24 * HOUR;
const OPENED_WITHIN = 90 * 1000;
const CLOCK_SKEW = 5 * 1000;
export const MATCH_MIN = 6;

export function parseLinks(text) {
  const out = [];
  for (const row of (text ?? "").split("\n")) {
    if (!row.startsWith("{")) continue;
    try {
      const event = JSON.parse(row);
      out.push({ ...event, at: event.at * 1000 });
    } catch {}
  }
  return out;
}

const PUSH_COMMAND = /git push(?: +-[-\w=]+)* +origin +(?:HEAD:)?(?:refs\/heads\/)?([\w.\/-]+)/;
const PUSHED = /(?:\[new branch\]|[0-9a-f]{7,}\.\.\.?[0-9a-f]{7,}) +([^ \\"]+) +-> +([^ \\"]+)/;
const PR_URL = /github\.com\/([A-Za-z0-9_.-]+\/[A-Za-z0-9_.-]+)\/pull\/(\d+)/;
const GH_PR = /gh pr (\w[\w-]*) +(\d+)/;
const TRUNK = /trunk merge +(\d+)/;
const TIMESTAMP = /^"timestamp":"([^"]+)"$/;

// The same events, read from `grep -oE` matches over a transcript (see TRANSCRIPT_PATTERN in data.js).
// The matches don't say when or in which repo, so they count as recent and in `repo`. Only a PR's
// link is dated, by the timestamp that ends its transcript line: "seen" is when it first showed.
export function scanEvents(lines, repo, at) {
  const out = [];
  const seen = new Set();
  let undated = [];
  for (const line of lines) {
    let match = line.match(TIMESTAMP);
    if (match) {
      for (const pr of undated) {
        const key = `${pr.repo}#${pr.number}`.toLowerCase();
        if (!seen.has(key)) out.push({ at: Date.parse(match[1]), kind: "seen", ...pr });
        seen.add(key);
      }
      undated = [];
    } else if ((match = line.match(PUSH_COMMAND))) {
      if (match[1] !== "HEAD") out.push({ at, kind: "push", repo, branch: match[1] });
    }
    else if ((match = line.match(PUSHED))) {
      // `git fetch` prints the same arrow, into a remote-tracking ref.
      if (!match[2].startsWith("origin/")) out.push({ at, kind: "push", repo, branch: match[2] });
    } else if ((match = line.match(PR_URL))) {
      const pr = { repo: match[1], number: match[2] };
      out.push({ at, kind: "touched", ...pr });
      undated.push(pr);
    }
    else if ((match = line.match(GH_PR))) out.push({ at, kind: match[1] === "create" ? "created" : "touched", repo, number: match[2] });
    else if ((match = line.match(TRUNK))) out.push({ at, kind: "queued", repo, number: match[1] });
  }
  return out;
}

// What the events add up to: a score per PR and per branch, and the branch it worked on last.
export function workOf(events, now) {
  const prs = {};
  const branches = {};
  const seen = {};
  const acted = new Set();
  const used = {};
  let current = null;
  for (const event of events) {
    if (now - event.at > EVENTS_FOR) continue;
    const key = (event.number ? `${event.repo}#${event.number}` : `${event.repo}:${event.branch}`).toLowerCase();
    if (event.kind === "seen") seen[key] = Math.min(seen[key] ?? Infinity, event.at);
    const weight = EVENT_WEIGHT[event.kind];
    if (!weight) continue;
    const capKey = `${event.kind}|${key}`;
    if (KIND_CAP[event.kind] && (used[capKey] ?? 0) + weight > KIND_CAP[event.kind]) continue;
    used[capKey] = (used[capKey] ?? 0) + weight;
    if (event.kind !== "touched") acted.add(key);
    if (event.number) prs[key] = (prs[key] ?? 0) + weight;
    else branches[key] = (branches[key] ?? 0) + weight;
    if ((event.kind === "checkout" || event.kind === "push") && now - event.at < CURRENT_FOR && (!current || event.at >= current.at)) {
      current = { repo: event.repo, branch: event.branch, path: event.path ?? null, worktree: Boolean(event.worktree), at: event.at };
    }
  }
  return { prs, branches, seen, acted, current };
}

// ---- which agent works on a PR

const RANK = { working: 3, blocked: 2, done: 1 };
const NAMED = 1000;
const OWN_CHECKOUT = 500;
const CURRENT_BRANCH = 20;

function sawItOpen(pr, seenAt) {
  const delay = seenAt - new Date(pr.createdAt).getTime();
  return delay >= -CLOCK_SKEW && delay <= OPENED_WITHIN;
}

// How sure we are that `agent` works on `pr`: a tab the pull-requests panel named for it; its branch
// or head commit in a checkout of the agent's own (a git worktree, or the one agent in it); then
// what the agent did, from the link hook or its transcript. Agents sharing the main checkout all
// see its branch, whatever each works on, so that alone counts for nothing.
export function agentScore(pr, agent, short, sharing) {
  if ([`PR ${short}`, `fix ${short}`, `review ${short}`].includes(agent.tab_name)) return NAMED;
  const git = agent.git;
  const repoMatches = (repo) => !repo || repo.toLowerCase() === pr.repo.toLowerCase();
  if (git && (git.linked || (sharing.get(`${agent.on ?? ""}\0${git.top}`) ?? 0) <= 1)) {
    if ((pr.headSha && git.sha === pr.headSha) || (git.branch === pr.headRef && repoMatches(git.repo))) return OWN_CHECKOUT;
  }
  const work = agent.work;
  // Reading about a PR isn't working on it: it takes a push, opening it, queueing it, or git work on its branch.
  // A link that first showed as the PR was opened counts as opening it: a script can hide the push and `gh pr create`.
  const prKey = `${pr.repo}#${pr.number}`.toLowerCase();
  const branchKey = `${pr.repo}:${pr.headRef}`.toLowerCase();
  const opened = Boolean(work) && sawItOpen(pr, work.seen?.[prKey]);
  if (!work || !(opened || work.acted.has(prKey) || work.acted.has(branchKey))) return 0;
  let score = (work.prs[prKey] ?? 0) + (work.branches[branchKey] ?? 0) + (opened ? EVENT_WEIGHT.created : 0);
  if (work.current?.branch === pr.headRef && repoMatches(work.current.repo)) score += CURRENT_BRANCH;
  return score;
}

// How many agents work in each shared (non-worktree) checkout, by "machine\0top folder".
function sharingOf(agents) {
  const sharing = new Map();
  for (const agent of agents) {
    if (!agent.git || agent.git.linked) continue;
    const key = `${agent.on ?? ""}\0${agent.git.top}`;
    sharing.set(key, (sharing.get(key) ?? 0) + 1);
  }
  return sharing;
}

// The agents that may be on `pr`, surest first.
export function rankAgents(pr, agents, short, sharing = sharingOf(agents)) {
  const scored = agents.map((agent) => ({ agent, score: agentScore(pr, agent, short, sharing) })).filter((item) => item.score >= MATCH_MIN);
  return scored.sort((a, b) => b.score - a.score || (RANK[b.agent.status] ?? 0) - (RANK[a.agent.status] ?? 0) || (b.agent.seq ?? 0) - (a.agent.seq ?? 0));
}

export const matchAgent = (pr, agents, short) => rankAgents(pr, agents, short)[0]?.agent ?? null;

// ---- reading a session's events

export const TRANSCRIPT_PATTERN = String.raw`git push( +-[-a-z=]+)* +origin +[A-Za-z0-9._/:-]+|(\[new branch\]|[0-9a-f]{7,}\.\.\.?[0-9a-f]{7,}) +[^ \"]+ +-> +[^ \"]+|github\.com/[A-Za-z0-9_.-]+/[A-Za-z0-9_.-]+/pull/[0-9]+|gh pr [a-z-]+ +[0-9]+|trunk merge +[0-9]+|"timestamp":"[0-9TZ:.-]+"`;
const SCAN_TAIL = 3000000;
const SCAN_EVERY = 2 * MIN;
const SUB_AGENTS_SCAN_MAX = 40000000;
const SCAN_SCRIPT = `{
  find "\${2%.jsonl}/subagents" -name '*.jsonl' -mtime -3 -exec ls -t {} + 2>/dev/null | {
    left=$4
    oldest_first=
    while [ "$left" -gt 0 ] && IFS= read -r file; do
      size=$(wc -c < "$file")
      left=$((left - (size < $1 ? size : $1)))
      oldest_first="$file
$oldest_first"
    done
    printf %s "$oldest_first" | while IFS= read -r file; do tail -c "$1" "$file"; done
  }
  tail -c "$1" "$2"
} | grep -oE "$3" | awk '/^"timestamp":/ { if (linked) print; linked = 0; next } /^github/ { linked = 1 } { print }'`;
const GREP_NO_MATCH = 1;
const scans = new Map();

// A Claude Code session ({ id, transcript, on }) -> { linked, events }. `io` carries Herdr's
// readTextFile and exec, the links folder, and the repo a transcript's bare numbers belong to.
export async function loadEvents(session, io) {
  const text = await io.readTextFile(`${io.linksDir}/${session.id}.jsonl`, { on: session.on }).catch(() => null);
  if (text != null) return { linked: true, events: parseLinks(text) };
  // The scan's lines are kept, not its events: the repo they belong to can be learned later.
  let cached = scans.get(session.transcript);
  if (!cached || Date.now() - cached.at >= SCAN_EVERY) {
    const result = await io.exec("sh", ["-c", SCAN_SCRIPT, "sh", String(SCAN_TAIL), session.transcript, TRANSCRIPT_PATTERN, String(io.subAgentsScanMax ?? SUB_AGENTS_SCAN_MAX)], { on: session.on, timeout: 15000 }).catch(() => null);
    const scanned = result?.code === 0 || result?.code === GREP_NO_MATCH;
    cached = { at: Date.now(), lines: scanned ? result.stdout.split("\n") : cached?.lines ?? [] };
    scans.set(session.transcript, cached);
  }
  return { linked: false, events: scanEvents(cached.lines, io.repo, cached.at) };
}

// Each PR to the one agent most likely on it: agent address -> its PRs, surest first.
export function prsByAgent(prs, agents, shortRef) {
  const sharing = sharingOf(agents);
  const out = new Map();
  for (const pr of prs) {
    const best = rankAgents(pr, agents, shortRef(pr), sharing)[0];
    if (!best) continue;
    if (!out.has(best.agent.address)) out.set(best.agent.address, []);
    out.get(best.agent.address).push({ pr, score: best.score });
  }
  for (const [address, list] of out) out.set(address, list.sort((a, b) => b.score - a.score).map((item) => item.pr));
  return out;
}
