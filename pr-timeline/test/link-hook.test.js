import { test } from "node:test";
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { mkdtempSync, mkdirSync, copyFileSync, readFileSync, existsSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

// An app home with the hook in it, and a main checkout with one worktree.
function sandbox() {
  const root = mkdtempSync(join(tmpdir(), "link-hook-"));
  mkdirSync(join(root, "app/mods/pr-timeline"), { recursive: true });
  copyFileSync(new URL("../mods/pr-timeline/link-hook.sh", import.meta.url), join(root, "app/mods/pr-timeline/link-hook.sh"));
  const main = join(root, "main");
  const git = (...args) => spawnSync("git", args, { cwd: main, encoding: "utf8" });
  mkdirSync(main);
  git("init", "-q", "-b", "shared-branch");
  git("-c", "user.email=a@example.com", "-c", "user.name=a", "commit", "-q", "--allow-empty", "-m", "init");
  git("remote", "add", "origin", "git@github.com:PostHog/posthog.git");
  git("worktree", "add", "-q", "-b", "feat-x", join(root, "wt"));
  return { root, main, wt: join(root, "wt") };
}

function run(box, command, output = "") {
  const payload = JSON.stringify({ session_id: "s-1", cwd: box.main, tool_name: "Bash", tool_input: { command }, tool_response: { stdout: output } });
  spawnSync("sh", [join(box.root, "app/mods/pr-timeline/link-hook.sh")], { input: payload, encoding: "utf8" });
}

const events = (box) => {
  const file = join(box.root, "app/data/agent-links/s-1.jsonl");
  return existsSync(file) ? readFileSync(file, "utf8").trim().split("\n").map((line) => JSON.parse(line)) : [];
};

test("git work in the shared checkout notes nothing; in a worktree it notes the worktree's branch", () => {
  const box = sandbox();
  run(box, "git status");
  assert.deepEqual(events(box), []);
  run(box, `cd ${box.wt} && git log -1`);
  assert.deepEqual(events(box).map((event) => [event.kind, event.branch, event.worktree]), [["checkout", "feat-x", true]]);
  rmSync(box.root, { recursive: true, force: true });
});

test("pushes, opened PRs, gh pr and trunk merge are noted with their repo", () => {
  const box = sandbox();
  run(box, "git push -u origin HEAD", "To github.com:PostHog/posthog.git\n * [new branch]      feat-x -> feat-x\n");
  run(box, 'gh pr create --title "x"', "https://github.com/PostHog/posthog/pull/9\n");
  run(box, "gh pr checks 9 && trunk merge 9");
  assert.deepEqual(events(box).map((event) => [event.kind, event.repo, event.branch ?? event.number]), [
    ["push", "PostHog/posthog", "feat-x"],
    ["created", "PostHog/posthog", "9"],
    ["touched", "PostHog/posthog", "9"],
    ["queued", "PostHog/posthog", "9"],
  ]);
  rmSync(box.root, { recursive: true, force: true });
});
