// Personal settings live in ~/.config/herdr-app/squirrel.json, outside the files install.sh manages,
// so updates never overwrite them. Every key is optional. This mod loads the file into shared state
// for the panel too, at start and before each GitHub refresh.
import { shared, setShared, exec } from "herdr";

export const SETTINGS = "squirrel.settings";
// Which of the other agents' programs are in ~/.local/bin: { agy, codex }. Only those are offered.
export const CLIS = "squirrel.clis";
export const DEFAULTS = {
  reviewSkill: "explaining-prs",
  standupSkill: "standup",
  standupCommand: ["claude"],
  posthogCheckout: "~/code/posthog",
  mergedDays: 7,
  // Repos that are your local monorepo checkout and go through the Trunk merge queue.
  monorepos: ["PostHog/posthog"],
  // Repos left out of Reviews, My PRs, the count badge and the GitHub inbox.
  hiddenRepos: [],
  // Where the open issue labelled "sprint" lives.
  sprintRepo: "PostHog/posthog",
};

export async function loadSettings() {
  const r = await exec("/bin/sh", ["-c", 'cat "$HOME/.config/herdr-app/squirrel.json" 2>/dev/null']).catch(() => null);
  let mine = {};
  try { mine = r?.stdout?.trim() ? JSON.parse(r.stdout) : {}; } catch { mine = { error: "squirrel.json isn't valid JSON" }; }
  if (JSON.stringify(mine) !== JSON.stringify(shared(SETTINGS) ?? {})) setShared(SETTINGS, mine);
}

export async function loadClis() {
  const r = await exec("/bin/sh", ["-c", 'for c in agy codex; do [ -x "$HOME/.local/bin/$c" ] && echo "$c"; done; true']).catch(() => null);
  if (!r) return;
  const found = r.stdout.split("\n"), clis = { agy: found.includes("agy"), codex: found.includes("codex") };
  if (JSON.stringify(clis) !== JSON.stringify(shared(CLIS) ?? {})) setShared(CLIS, clis);
}

export const squirrelSettings = () => ({ ...DEFAULTS, ...(shared(SETTINGS) ?? {}) });
