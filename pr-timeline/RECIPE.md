# PR timeline

A full-window timeline of your PRs on their way to production: checks, the Trunk merge queue, the build and each deploy, with when each should be live.

![The timeline](preview.png)

`cmd-shift-t` opens it (merge `keys.json` into yours). It needs the `pull-requests` piece, which it reads its open PRs, stacks and Trunk queue from, and which starts Claude for it.

## What you see

- One row per PR: your open PRs, and the ones merged in the last two days.
  Rows sit in sections by where the PR is: Shipping, Merge queue, Ready not queued, Checks running, Failing, In review, Agents working, Drafts, then Shipped and Quiet (folded) at the bottom.
  A click on a section's header folds it.
  "By stage" in the top bar (or `g`) switches to one section per agent instead: its name, "working now", "waiting for you" or "idle", and the PRs it's on, each with its stage, plus a "No agent" section last. The arrow on an agent's header goes to it.
- Each row's rail is the PR's life on a shared time axis.
  Its stages sit on it in their own colours: checks (grey, red when they failed), ready but not queued (green), submitted to the queue and waiting on GitHub (indigo outline), in the queue and testing (indigo), the build to dev (cyan) and the deploy to production (blue).
  Diamonds mark when it joined the queue, was ejected (red) or removed (grey), and merged (filled violet).
  A dot marks when it went live.
- What hasn't happened yet is a forecast: the stage in progress fades out in a dither up to when it should end, and the stages after it are dashed.
  The text after the rail says when it lands: "done in 9m" for checks, "live in 37m" for a queued or merged PR.
  A stage running longer than 9 in 10 recent runs turns amber.
  A PR with nothing to wait for says what it needs instead: "add to the queue", "resolve threads", "checks need a fix", "mark ready", or "lands with #N's stack" for an upper layer.
- The left side has the title, number, stack layer, open threads, how many times the queue ejected it, and the agent on the branch.
  The agent's name pulses while it works, and turns amber when it waits for you.
  On the right: where it is ("2nd in line", "Testing" with the queue run's progress, "ready for 1h 32m", "running 9m"), with the next detail under it.
- The top bar counts the PRs that need you (to queue, failing with no agent on them, with review threads), lists the next to go live, and counts what landed today.
  The "N merges" chip says how many recent merges the estimates come from; hover it for each stage's usual and slow times.
- The time axis shows production deploys as globes, and now as a pill.
  Scroll sideways (or shift-scroll) to move through time, `cmd`-scroll, pinch or `+` / `-` to zoom, and Now or `n` to come back.

## Getting back to the agent

- A PR's title or number opens it on GitHub.
- Click a PR's agent to go to its terminal: its space, its tab, and its pane.
- With no agent on it, "start an agent" asks the `pull-requests` panel for Claude on the PR. That opens the tab or worktree already on the branch if there is one, else starts Claude Code with the PR's context (its state, checks, stack and next step), as the panel's own Claude button does.
- Click elsewhere on a row for its panel: where the PR is and what it needs next, when it merges and goes live, Open on GitHub, a button to go to its agent or start one, and the agent's latest message.
- Keys: `j` / `k` or the arrows move between PRs, `Enter` goes to (or starts) the agent, `o` opens it on GitHub, `g` groups by stage or agent, `r` refreshes, `Esc` closes the panel, then the timeline.
- `shift-d` swaps your PRs for invented ones in every state, with "Demo" in the top bar, to see what each looks like. Its buttons do nothing. `shift-d` again goes back.

## Where the data comes from

- Your PRs: one GitHub GraphQL search for open PRs and one for PRs merged in the last two days, in the repos the `pull-requests` Settings name, every minute while it's open.
  Checks are the head commit's GitHub Actions runs. The bar shows their first round (runs that started within 15 minutes of the first), so a re-run days later doesn't stretch it; "ready" counts from when the last one finished.
  A run in progress counts from when its latest attempt started (`run_started_at`), since a re-run reuses its check suite.
- The merge queue: the `pull-requests` panel's Trunk cache for open PRs (`trunk merge status <pr>` has a timestamp for each state). For your merged PRs, this piece runs `trunk merge status` once and keeps the answer.
- Deploys: the `deployment-status-posthog` bot's comment, with the dev, prod-us and prod-eu rows. Live means every prod region it lists has deployed.
- Agents: `agent-links.js` decides which agent is on a PR, the same way the `space-tree` sidebar does (it carries a copy; a test keeps the two the same). Surest first:
  - a tab the `pull-requests` panel named for the PR (`PR #N`, `fix #N`, `review #N`);
  - an agent on the PR's branch or head commit in a checkout of its own: a git worktree, or the only agent in that checkout. Agents that share your main checkout all see its branch, whatever each works on, so that branch says nothing about them;
  - what a Claude Code session did: pushed the PR's branch, opened it, sent it to the queue, ran git in its worktree, or ran `gh pr` on it, from the last 3 days. Talking about a PR, or only running `gh pr` on it, isn't enough on its own. In a transcript, a PR's link that first shows within 90 seconds of the PR being opened counts as opening it, so PRs opened by a script are found too. The branch it worked on last counts most.

  Each PR goes to the agent with the most of this. A session's actions come from the link hook below; a session without its notes is read from the last 3 MB of its transcript, and of each of its sub-agents' transcripts from the last three days, up to 40 MB in all, leaving out the oldest. A scan that fails keeps what the last one found.
- **Link agents** in the top bar adds a `PostToolUse` hook for Bash to Claude Code's `settings.json` (in `$CLAUDE_CONFIG_DIR`, else `~/.claude`), after a confirmation that says what it does. The hook is `mods/pr-timeline/link-hook.sh`, plain `sh`, `grep` and `sed`, and always exits 0. After each Bash command it appends to `data/agent-links/<session id>.jsonl` under Herdr's home:
  - `checkout`: the repo, branch and folder the command's git work ran in, and whether it's a worktree, when the command `cd`'d or `-C`'d somewhere, switched branch, or ran in a worktree. Git work in a checkout other sessions share notes nothing;
  - `push`: each branch git's output says it pushed, with the repo from its `To` line;
  - `created`: the PR `gh pr create` printed;
  - `touched` and `queued`: the PR a `gh pr <verb> N` or `trunk merge N` named.

  The write follows a symlinked `settings.json` and renames a full copy into place, as `claude-usage` does, and refuses when the file changed since it was read. **Agents linked** then removes it again, keeping your other hooks. If the piece is removed, the hook's `[ -f ... ]` makes it a no-op.
- Estimates: the last 36 hours of merges in the queue's repo (up to 40, in pages of 10), read once an hour into `data/pr-timeline/history.json` under Herdr's home: how long checks took, the wait in the queue and the queue's tests from `trunk merge status`, and the time from merge to dev and to every prod region from the bot's comment. Until there are 4 of a kind, it uses fixed guesses and says so.
- It skips GitHub while the `pull-requests` panel is waiting out a rate limit.

## Built from

- `mods/pr-timeline/`: `main.js` (the view), `model.js` (stages, sections, forecasts and grouping, with no Herdr calls), `agent-links.js` (which agent is on a PR; `space-tree` has a copy), `data.js` (GitHub, Trunk, history, agents and the hook in Claude Code's settings), `link-hook.sh` (the hook), `demo.js` (the invented PRs).
- `node --test pr-timeline/test` runs the tests: the model, the hook on sample payloads in a scratch git repo, and that the two `agent-links.js` copies match.
- `pull-requests/mods/prs/main.js` answers the `prs.claude.request` shared key, so this piece can ask it for Claude on a PR.
