# Dopamine Squirrel 🐿️

Jake Ruth's opinionated, ADHD-proof Herdr setup: one top bar and one panel for everything that pulls your attention. Built for a vertical monitor, fine on a wide one. Always growing; take the parts you like.

```sh
./install.sh enable dopamine-squirrel
```

## Top bar

![Top bar](screenshots/top-bar.gif)

Review count, a fact-check button (paste a Slack link or screenshot, Claude checks it before you hit send), one-click standup, the reminders bell, recently closed Claude panes, and a slow neon glow (sped up here).

The clock lists Claude panes you closed in the last 7 days. Click one to resume it in the same folder, account and model. A fact check shows what you checked and the first line of the verdict.

A bell for reminders: `cmd-shift-r`, type "monday 8am review the deploy PR" and Claude reads the time and task. Tick "Use this conversation" and it pulls what the task needs from the Claude pane you're in. Nothing saves until you confirm. When one comes due you get a toast and a Mac notification, and Start opens Claude with the task typed in. Reminders are in `data/squirrel/reminders.json`, so a force quit can't lose them.

The coffee cup keeps your Mac awake: click it on and off, right-click for a timer (macOS `caffeinate`).

## Pane headers

![Pane headers](screenshots/pane-headers.png)

Each Claude pane shows its account's dragon, model and effort. Click the dragon to move that conversation to your other account, same history. If Claude is mid-task it stops, then carries on there. It asks first, because the whole conversation is copied to that account. Antigravity (blue) and Codex (orange) panes get a dragon too, but can't move. A collapsed pane with a reply you haven't opened gets a glowing Unread chip. Work Claude left running in the background shows as quiet text ("1 shell in background"), so the spinner only means it's replying.

<img src="screenshots/switch-dialog.png" alt="Move this conversation to work-2?" width="418">

## New pane · `cmd-t`

![Which agent?](screenshots/new-pane.png)

Pick an account with 1, 2… or Enter for the last one.

## Running agents · `cmd-1`

![Running agents](screenshots/agents.png)

Every agent with its cost, context %, and what it's running in the background (shells, monitors, helpers), grouped by tab. Helpers say whose they are. On top, your Claude plan limits (5h, week, Fable, credits) for each subscription.

## Devboxes · `cmd-2`

Your PostHog devboxes: running or stopped, when each auto-stops, which folder is synced to it and which panes work in that folder, with Stop and Start. Needs `hogli devbox:setup`.

## Reviews · `cmd-3`

![Reviews](screenshots/reviews.png)

![Which review?](screenshots/review-pick.png)

PRs waiting on you. ✅ hides one for good, 👀 hides it until it changes; both stay faint until you click them, and a watched PR that comes back gets an amber ring around its 👀. **CC** opens Claude on the PR for a deep review with a short answer: what it does, what it means for you, and any bugs it checked against the code. It asks **Grill** (the deep one) or **Soft** (a quick read) and which account first. A second click resumes your last review of it. Clear the queue for confetti.

A PR that asked you or your team stays here after you comment or request changes, until you approve it. It gets `↻ new commits` when the author pushes after your review. A team PR also stays after a teammate reviews it, until you approve it, tick it off or it closes.

Each row shows the author under the PR number and when it was last updated under the waiting time. A blue dot means comments you haven't seen: newer than your review, and newer than the last time you opened the row or the PR. **✓ sam** means a teammate approved, **✗ sam** that one asked for changes; click it to open that review. **Blocked on us** means GitHub won't merge it until you or your team approve as code owners.

Stacked PRs stay together in Reviews, bottom of the stack first, children indented with **stack 2/3**. A PR stacked on one that isn't in your queue shows **on #N**; click it to open that PR, which comes first.

Team review requests get an AI tag: **You care** or **Not important**. Click a tag to flip it, and expand the row to add a note on why. The tagger reads your rules, `~/.config/herdr-app/review-triage.md` (copy `mods/squirrel-topbar/review-triage.md` to start), which only you edit, plus every PR you've flipped or noted, word for word, as examples that outrank the rules. A new flip or note re-tags the open PRs. Tagging runs `claude -p` with no tools on your default Claude login.

Below them, PRs that asked for you by name, or team PRs tagged You care, that merged without your review, to glance at and tick off.

![Answers to your comments](screenshots/answers-banner.png)

<img src="screenshots/answers.png" alt="Answers to your comments" width="726">

When someone answers a comment you left in another person's PR, a banner with drifting clouds appears at the top of Reviews, even if you already ticked that PR off. It covers comments in the PR's main conversation and the text of your reviews, not comments on code lines. An answer is a later comment from the PR's author, or from anyone who @-mentions you or quotes you. Bots and commands like `/trunk merge` don't count. Click the banner to read who answered, what they said and what you'd written. ✅ ticks an answer off for good, and Esc keeps the rest for later. It looks back 14 days.

## My PRs · `cmd-4`

![My PRs](screenshots/my-prs.gif)

Your open PRs in any repo, the Trunk merge queue, and what merged this week, with a visualizer for the wins. Click a row to read its comments. **CC** works through reviewers' comments: it fixes lint, typos and obvious test breaks locally, drafts a reply per comment, and pushes or posts only when you say so.

## Keys

| | |
| --- | --- |
| `cmd-1` `cmd-2` `cmd-3` `cmd-4` | Running agents, Devboxes, Reviews, My PRs |
| `cmd-b` | Show or hide the panel |
| `cmd-t` `cmd-shift-d` | New pane, straight into Claude on the account you pick (1, 2, Enter for the last); quit it to get a shell |
| `cmd-shift-t` | New tab |
| `cmd-r` | Rename a pane |
| `cmd-w` | Close a pane (asks first) |
| `cmd-a` | The selected pane fills its column; the others shrink to their header |
| `cmd-s` / `cmd-shift-s` | Only the panes above / below shrink; the selected pane takes their space |
| `cmd-alt-shift-up` / `cmd-alt-shift-down` | Move the selected pane up or down; every pane keeps its height |
| `cmd-shift-a` | Open panes (and the selected one) get equal heights. A pane showing 3 lines or fewer counts as shrunk |
| Same key within 5 s | Undo the last of those four |
| `cmd-shift-r` | Add a reminder in plain words |
| `cmd-alt-r` | Show reminders (the bell) |

## Heads up: some of this is Jake's

These assume Jake's setup. Change them in `~/.config/herdr-app/squirrel.json`, or skip them.

- **Standup button:** Jake's `standup` skill from the PostHog MCP, in his second Claude subscription.
- **CC review button:** Jake's `explaining-prs` and `reviewing-code-deeply` skills from the PostHog MCP.
- **Merge queue:** PostHog's Trunk queue and a `PostHog/posthog` checkout.
- **Plan limits:** Jake's two Claude subscriptions, plus Antigravity and Codex when they're in `~/.local/bin`. New panes offer those two only when they're installed.
- **Sprint plan row in Reviews:** the open issue labelled `sprint` in `sprintRepo`, until someone on your team comments on it.
- **Cloud-task PRs in My PRs:** PostHog cloud tasks, read with your `posthog-cli login`.

---

## For agents

Setting this up or taking a part of it? [RECIPE.md](RECIPE.md) has setup, every setting, the Claude statusline and how the pieces talk to each other.

| Part | Files |
| --- | --- |
| Top bar | `mods/squirrel-topbar/main.js` |
| GitHub fetching (every 5 min, all repos) | `mods/squirrel-topbar/github.js` |
| PRs from PostHog cloud tasks | `mods/squirrel-topbar/cloud.js` |
| Coffee cup | `mods/squirrel-topbar/caffeine.js`, `mods/squirrel-caffeine-menu/` |
| Grill or Soft | `mods/squirrel-review-pick/`, `mods/squirrel-review-fx/` |
| Neon glow | `mods/squirrel-topbar/glow.js` |
| Agent cards, context %, cost | `mods/squirrel-panel/agents.js`, `statusline.sh` |
| Plan limits (`/usage` every 3 min) | `mods/squirrel-panel/usage.js` |
| Reviews, triage, CC button | `mods/squirrel-panel/reviews.js`, `table.js` |
| AI review tags | `mods/squirrel-topbar/triage-ai.js`, `review-triage.md` |
| Answers to your comments | `mods/squirrel-topbar/answers.js`, `mods/squirrel-answers/` |
| My PRs, merge queue | `mods/squirrel-panel/my-prs.js` |
| Devboxes | `mods/squirrel-panel/devboxes.js`, `mods/squirrel-topbar/devboxes.js` |
| Visualizer | `mods/squirrel-panel/visualizer.js` |
| Confetti | `mods/squirrel-confetti/` |
| GitHub refresh error popup | `mods/squirrel-error/` |
| Reopen a closed Claude pane | `mods/squirrel-reopen/` |
| Pick the Claude account for a new pane | `mods/squirrel-account/`, `mods/squirrel-dragon/` |
| Pane headers, rename | `mods/squirrel-pane-header/`, `mods/squirrel-rename/` |
| Pane resize keys | `mods/squirrel-topbar/fit.js` |
| Move a conversation to the other account (click the dragon) | `mods/squirrel-topbar/switch.js` |
| Reminders: add, bell, firing, Mac notifications | `mods/squirrel-remind/`, `mods/squirrel-reminders/`, `mods/squirrel-topbar/reminders.js`, `reminders.py`, `recent-talk.py`, `com.squirrel.reminders.plist` |
| Layout, keys | `layouts/Dopamine-Squirrel.json`, `keys.json` |

What changes colour, since screenshots can't show it:
- Status chips: green when approved or passing, yellow when waiting or running, red when failing or changes are requested.
- Context % and plan limit bars: green, yellow from 50%, red from 80%.
- WAITING turns red after 48 hours. Clicked PR links turn purple.
- A watched PR that comes back gets an amber edge and an amber ring around its 👀.
- Teammate chips: green ✓ approved, red ✗ asked for changes.
- Remove turns red while waiting for its confirming click.
