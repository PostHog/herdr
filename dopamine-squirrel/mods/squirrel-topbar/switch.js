// Moves a Claude pane's conversation to the other subscription in claudeProfiles. Claude is stopped,
// its transcript (and the folder of sub-agent logs and saved tool output beside it) is copied into the
// other account's projects folder, and `claude --resume` runs it there in the same pane's shell. A pane
// with no shell behind Claude closes when Claude quits, so a new one opens below it first and takes over.
// `--resume` only finds sessions in its own account's folder, and each copy only grows on the account
// running it, so moving back copies the longer transcript over the older one.
import { hc, exec, home, appHome, readTextFile, panes, run, shared, setShared } from "herdr";
import { holdHeights } from "./fit.js";

const norm = (d) => (d ?? "~/.claude").replace(/^~/, home()).replace(/\/$/, "");
const quote = (s) => `'${String(s).replaceAll("'", `'\\''`)}'`;
const SHELL = /(^|\/)-?(zsh|bash|sh|fish|dash)$/;
// Typed for Claude after a move that stopped it mid-task; otherwise it would sit there waiting.
const CARRY_ON = "Herdr moved this conversation to another Claude account, which interrupted you. Nothing else changed. "
  + "Check how far your last step got before repeating it, then carry on from where you were.";
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;

async function sh(script, ...args) {
  const r = await exec("/bin/sh", ["-c", script, "sh", ...args], { timeout: 120000 });
  return { ok: r.code === 0, out: (r.stdout ?? "").trim(), err: (r.stderr ?? "").trim() };
}

async function getTerminal(terminal) {
  const r = await hc(["get", terminal, "--json"]);
  try { return r.code === 0 ? JSON.parse(r.stdout) : null; } catch { return null; }
}

// A shell is left in the pane once Claude quits: the pane is a shell Claude was typed into, or a
// launch script that ends in `exec "$SHELL"` (or Herdr's own wrapper, `exec "$0" -li`).
function keepsShell(argv) {
  if (!argv?.length || !SHELL.test(argv[0])) return false;
  const c = argv.indexOf("-c");
  return c < 0 || /exec "\$(SHELL|0)"/.test(argv[c + 1] ?? "");
}

export function otherProfile(configDir, profiles) {
  const dirs = profiles.map((p) => norm(p.configDir));
  const i = dirs.indexOf(norm(configDir));
  return i < 0 || profiles.length < 2 ? null : profiles[(i + 1) % profiles.length];
}

// A plain shell in a new pane below `pane`: { pane, terminal }, or null.
async function shellBelow(pane) {
  const before = new Set(panes().map((p) => p.pane));
  run("pane.split", { pane, direction: "down" });
  for (let i = 0; i < 40; i++) {
    const added = panes().find((p) => !before.has(p.pane) && p.terminal);
    if (added) return { pane: added.pane, terminal: added.terminal };
    await sh("sleep 0.25");
  }
  return null;
}

// The new pane takes the old one's name and its place as a PR's review pane.
function handOver(from, to) {
  const names = shared("squirrel.pane-names") ?? {}, reviews = shared("squirrel.review-panes") ?? {};
  if (names[from]) setShared("squirrel.pane-names", { ...names, [to]: names[from] });
  if (Object.values(reviews).includes(from)) setShared("squirrel.review-panes", Object.fromEntries(Object.entries(reviews).map(([url, id]) => [url, id === from ? to : id])));
  if (shared("squirrel.standup-pane") === from) setShared("squirrel.standup-pane", to);
}

// Returns null when done, or { why, command }: why it didn't move and, once Claude has quit, what to run to get it back.
export async function switchAccount(terminal, profiles) {
  const no = (why) => ({ why });
  if (!terminal || terminal.includes("/")) return no("Only Claude panes on this computer can move.");
  let ctx;
  try { ctx = JSON.parse(await readTextFile(`${appHome()}/data/squirrel/context/${terminal}.json`) ?? ""); } catch { return no("Couldn't read this pane's Claude session."); }
  const s = ctx.status ?? {};
  const from = norm(ctx.config_dir), target = otherProfile(from, profiles);
  if (!target) return no("Couldn't tell which subscription this pane is on.");
  const to = norm(target.configDir);
  if (!UUID.test(s.session_id ?? "") || !s.cwd) return no("Couldn't read this pane's Claude session.");

  const t = await getTerminal(terminal);
  if (!t || t.state !== "live") return no("This pane isn't running.");

  // The running Claude for this session (a crashed one leaves its file behind), and a check that it's this pane's.
  const found = await sh('for f in $(grep -l "\\"sessionId\\":\\"$2\\"" "$1"/sessions/*.json 2>/dev/null); do p=$(basename "$f" .json); kill -0 "$p" 2>/dev/null && echo "$p" && exit 0; done; exit 1', from, s.session_id);
  const pid = Number(found.out);
  if (!pid) return no("Couldn't find this pane's Claude.");
  const mine = await sh('p="$1"; for i in 1 2 3 4 5 6 7; do [ "$p" = "$2" ] && exit 0; p=$(ps -o ppid= -p "$p" | tr -d " "); [ -z "$p" ] || [ "$p" -le 1 ] && exit 1; done; exit 1', String(pid), String(t.pid));
  if (!mine.ok) return no("Couldn't match Claude to this pane.");

  const project = s.cwd.replace(/[^A-Za-z0-9]/g, "-");
  const src = `${from}/projects/${project}/${s.session_id}`, dst = `${to}/projects/${project}`;
  const newer = await sh('[ -f "$2/$3.jsonl" ] && [ "$2/$3.jsonl" -nt "$1.jsonl" ]', src, dst, s.session_id);
  if (newer.ok) return no(`${target.name} has a newer copy of this conversation, so it wasn't replaced.`);

  // "shell" is Claude waiting for you with a command still running in the background.
  let session = {};
  try { session = JSON.parse(await readTextFile(`${from}/sessions/${pid}.json`) ?? ""); } catch {}
  const midTask = session.status ? !["idle", "shell"].includes(session.status) : (t.status?.state ?? t.status) === "working";
  // What this Claude was started with that its saved status doesn't mention.
  const started = (await sh('ps -o command= -p "$1"', String(pid))).out;
  const kept = ["permission-mode", "disallowed-tools"].map((f) => [f, started.match(new RegExp(` --${f}[ =]([A-Za-z,]+)(?= |$)`))?.[1]]).filter(([, v]) => v).map(([f, v]) => `--${f} ${v}`);

  const old = panes().find((p) => p.terminal === terminal)?.pane;
  let into = { pane: old, terminal }, putHeightsBack;
  if (!keepsShell(t.argv)) {
    if (old) putHeightsBack = await holdHeights(old);
    into = old ? await shellBelow(old) : null;
    if (!into) return no("This pane closes when Claude quits, and a new one couldn't be opened.");
  }
  const moved = into.terminal !== terminal;

  // SIGTERM is a normal quit: the transcript is already saved message by message.
  const quit = await sh('kill -TERM "$1" && for i in $(seq 1 80); do kill -0 "$1" 2>/dev/null || exit 0; sleep 0.25; done; exit 1', String(pid));
  if (!quit.ok) {
    if (moved) run("pane.close", { pane: into.pane });
    return no("Claude didn't quit.");
  }

  const copy = await sh('mkdir -p "$2" && cp -Rp "$1.jsonl" "$2/" && { [ ! -d "$1" ] || cp -Rp "$1" "$2/"; }', src, dst);
  if (moved) {
    handOver(old, into.pane);
    if (panes().some((p) => p.pane === old)) run("pane.close", { pane: old });
    await sh("sleep 0.3");
    putHeightsBack(into.pane);
  }
  const env = to === norm("~/.claude") ? "-u CLAUDE_CONFIG_DIR" : `CLAUDE_CONFIG_DIR=${quote(to)}`;
  const flags = [s.model?.id && `--model ${quote(s.model.id)}`, s.effort?.level && `--effort ${quote(s.effort.level)}`, ...kept, midTask && quote(CARRY_ON)].filter(Boolean).join(" ");
  // The copy failing leaves the conversation where it was, so it resumes there instead.
  const resumeEnv = copy.ok ? env : from === norm("~/.claude") ? "-u CLAUDE_CONFIG_DIR" : `CLAUDE_CONFIG_DIR=${quote(from)}`;

  // The shell may have picked up an API key from the folder (direnv); without it Claude uses the subscription.
  // Claude asks before continuing another account's session, with Exit as the default. The person has just
  // confirmed the move in Herdr's own dialog, so that question is off for this one command.
  const command = `cd ${quote(s.cwd)} && env -u ANTHROPIC_API_KEY ${resumeEnv} CLAUDE_CODE_DISABLE_ACCOUNT_DIALOG=1 claude --resume ${s.session_id} ${flags}`.trim();
  const where = copy.ok ? `The conversation is on ${target.name}` : "The conversation is still where it was";
  const byHand = (why) => ({ why: `${where}, but ${why}. Run this in the pane to get it back:`, command });

  // A shell reads keys one at a time (-icanon) only at its prompt, so this waits out a slow startup (direnv, flox).
  const shell = moved ? await getTerminal(into.terminal) : t;
  const ready = await sh('t=$(ps -o tty= -p "$1" | tr -d " "); for i in $(seq 1 360); do stty -a <"/dev/$t" 2>/dev/null | grep -q -- "-icanon" && exit 0; sleep 0.25; done; exit 1', String(shell?.pid));
  if (!ready.ok) return byHand("the pane's shell didn't get to its prompt");

  // A message left half typed in Claude still counts as a draft, and the core holds `hc send` for up to
  // 60 s to protect it. ctrl+c at the prompt clears it. `hc()` gives up after 30 s, so the send goes
  // through exec with a longer limit, in case something is typed in the meantime.
  await hc(["keys", into.terminal, "ctrl+c"]);
  const sent = await exec("hc", ["send", into.terminal, command], { timeout: 90000 }).catch(() => null);
  if (sent?.code !== 0) return byHand("Claude couldn't be started");

  const up = await sh('for i in $(seq 1 120); do for f in $(grep -l "\\"sessionId\\":\\"$2\\"" "$1"/sessions/*.json 2>/dev/null); do kill -0 "$(basename "$f" .json)" 2>/dev/null && exit 0; done; sleep 0.25; done; exit 1', copy.ok ? to : from, s.session_id);
  if (!up.ok) return byHand("Claude didn't start");
  if (!copy.ok) return no(`Couldn't copy the conversation to ${target.name} (${copy.err || "cp failed"}), so it reopened where it was.`);
  return null;
}
