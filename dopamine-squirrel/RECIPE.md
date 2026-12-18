# Dopamine Squirrel

Jake Ruth's opinionated, ADHD-proof Herdr setup: one top bar and one panel that hold everything that might pull your attention (agents, review requests, your PRs, the merge queue), so nothing slips and nothing nags.
Laid out for a vertical monitor; works on a wide one too. [README.md](README.md) is the tour with screenshots; this file is the reference: setup, behaviour, settings and how it's built.

![Dopamine Squirrel](preview.png)

## Set it up

1. `./install.sh enable dopamine-squirrel`, then switch to the layout: `herdr-app do layout.switch '{"name":"Dopamine-Squirrel"}'`.
2. Merge `dopamine-squirrel/keys.json` into `~/.config/herdr-app/keys.json` by hand. Its bindings only apply while this layout shows.
3. `gh auth login`. Every GitHub view uses the gh CLI and covers every repo your login can see.
4. Optional, for context %, cost and plan limits: set Claude Code's `statusLine` to this piece's script (see [Claude status](#claude-status)).
5. Optional: personal settings in `~/.config/herdr-app/squirrel.json` (see [Settings](#settings)).

> **Not at PostHog?** Three things are PostHog-specific and fail quietly elsewhere: the review button and the standup button ask Claude to load skills from the PostHog MCP's project skill store (`explaining-prs`, `reviewing-code-deeply`, `standup`), and the merge queue table reads the Trunk bot. Point `reviewSkill`, `deepReviewSkill` and `standupSkill` at skills you have, or ignore those buttons. Everything else works anywhere.

## What it does

### Top bar (`mods/squirrel-topbar/`)

- Tabs on the left, hidden while you only have one. `+`, Changes, GitHub, standup, search, settings on the right.
- **GitHub badge**: the number of PRs waiting on your review that you haven't triaged. Click it for the Reviews view.
- **Fact-check button** (Slack icon): opens a pane below with Claude (Opus, high effort) and the fact-check request already typed in, unsent, so you paste a Slack link or screenshot and press Enter. It borrows the clipboard to type the request and puts all of it back, images included (`mods/squirrel-topbar/clipboard.js`).
- **Standup button** (megaphone): opens a pane below running Claude with your standup skill. A second click jumps to that pane.
- **Glow**: soft neon bands drifting behind the bar, 7 s per colour, with a rim of the normal bar colour. `glow.js`.
- `cmd-w` asks before closing a pane, so a stray key never kills an agent.
- Files: `main.js` (the bar), `github.js` (fetching PRs every 5 minutes, three small GraphQL queries with retries), `glow.js`, `settings.js`.

### Running agents (`mods/squirrel-panel/agents.js`)

- One card per agent, all the same height: CC or GPT badge, pane name and session cost; then status, branch and a context % bar; then a third line for background work. Click a card to focus it.
- **Background work**: Herdr reports an agent as idle while its shells, monitors or background agents still run. The panel reads Claude's footer ("· 1 shell, 1 monitor") every 10 s and shows it on the third line with a slow blue spinner.
- **Helpers**: cards group by tab. Every tab after the first starts folded into one-line pills (status, name, a blue dot for background work, context %); click its header or any pill to unfold them into cards. A helper says "helper of <parent>", its parent counts its helpers, and a tab of helpers is labelled with whose they are. The parent is the terminal that started it with `hc run`. For helpers opened another way (`herdr-app do tab.new`, `pane.split`, `terminal.open`), the panel finds the agent whose Claude transcript holds the command that launched it and labels the helper (`squirrel.parent`).
- A helper without a pane shows as "+N in background" on its parent; click it to give it a pane.
- **Plan limits strip**: one line per Claude subscription, with the same columns on each: 5-hour, week, per-model weeks such as Fable, and usage credits, each with when it resets. `usage.js` reads Claude Code's own `/usage` screen every 3 minutes: it starts a hidden Claude session in an empty folder, types `/usage`, reads the screen and closes the session. That sends nothing to the model. Between reads, the statusline keeps 5-hour and week current after every reply.
- The panel sizes itself to the rows of cards.

### Devboxes (`mods/squirrel-panel/devboxes.js`)
One row per PostHog devbox: status, instance type and region, time until it auto-stops, the folder synced to it with the panes working in that folder (click one to go to it), whether the PostHog app is up, and a Stop or Start button. The button runs `hogli devbox:stop` / `devbox:start` from your PostHog checkout in `squirrel-topbar`; while it runs the status chip counts up (`stopping 12s`), the boxes are re-read every 10 seconds, and a toast reports the result. A failure shows hogli's last line under the row. `squirrel-topbar/devboxes.js` reads the boxes every minute with `coder` and `mutagen`. `hogli devbox:setup` installs `mutagen` in `~/.hogli/bin`, and installs `coder` there only when none is on PATH, so `coder` is tried in `~/.hogli/bin`, then `/opt/homebrew/bin`, `/usr/local/bin` and PATH. Without it the tab says so.

### Reviews (`mods/squirrel-panel/reviews.js`)

- Every open PR where you or one of your teams is a requested reviewer, newest first, PRs that ask for you by name on top (`@you` tag and an accent edge).
- Columns: review status, CI, PR link (turns purple once clicked) with the author under it, title with tags (the AI tag, one chip for teammates who approved and one for those who asked for changes), WAITING (red after 48 h) with the last update under it, size, CC, ✅, 👀.
- A teammate's review clears your team's request on GitHub. Reviews keeps an AI-tagged team PR after that, until you approve it, tick it off or it closes; `mods/squirrel-topbar/github.js` (`keepTeammateReviewed`) finds them from the tags.
- Blue dot: you haven't reviewed it. Ring: new commits since your review. `mentioned`: someone @-mentioned you.
- Click a row (not the link) to unfold who it waits on and the last few human comments.
- **CC**: opens a pane below running Claude (Opus 5.5, high effort) with your review skills on that PR: a deep review, answered short, with a **Bugs** line for verified findings. A second click jumps to that pane. If you closed that pane, the click resumes the same conversation (`claude --resume`), so a PR that comes back picks up where you left off.
- **✅ (done)**: hide it for good. **👀 (watch)**: hide it until new commits, a new comment or a new request, then it comes back with an amber edge and an amber ring around its 👀. Both are drawn faint until ticked. The row shows the tick, then fades out. Ticking the last one plays confetti (`mods/squirrel-confetti/`).
- At most 10 rows show; the rest scroll under a sticky header.
- **Stacks**: a PR based on another PR's branch sits right under it, indented, with `stack 2/3`. The stack sorts where its highest-ranked PR would. A PR stacked on one that isn't in your queue shows `on #N`, which opens that PR. Branches come from the same GitHub query; the parent's number is one extra lookup.
- **Answers to your comments**: `mods/squirrel-topbar/answers.js` finds them on each refresh. It searches PRs by others where you commented or reviewed in the last 14 days, without comment text. It then fetches the text only for PRs where a person posted after your latest comment there. An answer is a later comment or review text from the PR's author, from anyone who @-mentions you, or from anyone who quotes a sentence of yours (20 characters or more). Bots, `/` commands and the author's comments that start by @-mentioning someone else don't count. A banner over Reviews opens `mods/squirrel-answers/`, and ✅ there ticks one off (`squirrel.answers-seen`, kept 30 days).
- **Merged without your review**: below the open PRs, PRs from the last week that asked for you by name and merged before you reviewed. Team requests don't count. Click a row to see who asked and who reviewed instead; its ✅ hides it. The section shows only while one is unchecked.

### My PRs (`mods/squirrel-panel/my-prs.js`)

- Three tables on one column grid: **In review** (your open PRs in any repo), **Merge queue** (where each one stands in Trunk, from the Trunk bot's comment) and **Recently merged** (the last 7 days).
- **Cloud tasks**: PRs opened by your PostHog cloud tasks (a bot authors them) join this table with a `cloud` tag that opens the task, and leave Reviews. `mods/squirrel-topbar/cloud.js` reads them from PostHog's tasks API with the key `posthog-cli login` saves; without it, nothing changes.
- The REVIEWS column counts approvals, open threads and comments from others, so non-blocking notes on an approved PR don't get missed. An outdated thread you've replied to doesn't count as open. Click an open PR's row to read them: open threads first, then the latest comments, each linking to GitHub.
- **RFR** next to a draft's chip marks it ready for review (`gh pr ready`). Every action refreshes the board.
- **CI failed** chip: opens a pane below running Claude (Opus, high effort) in the PR's checkout. It fixes what's obvious without pushing, or stops and summarises what needs your call. A second click jumps to that pane.
- **Add to queue** shows only on approved PRs whose CI isn't failing. **Add to queue** and **Remove** run `trunk merge` and `trunk merge cancel` from your PostHog checkout. Add runs at once and shows "Added ✓"; Remove asks for a second click within 4 s. Needs `trunk login` once. In repos outside `monorepos` the button is **Merge** instead: it runs `gh pr merge` with the method the repo allows (squash first) and asks for a second click.
- The empty cells of merged rows are a visualizer: two live simulations (flow fields, a spectrum analyser, warp stars, orbs, rain, fireworks, Game of Life, random walkers, plasma) with random palettes, swapping every 9 to 17 s. `visualizer.js`.

### The rest

- `mods/squirrel-pane-header/`: pane headers with the pane's name, folder, and split, zoom and close buttons.
- `mods/squirrel-rename/`: `cmd-r` names the focused pane. Herdr only names tabs, so names live in shared state.
- `mods/squirrel-error/`: clicking a failed GitHub refresh in the panel header shows the full error. Every failure is also appended to `~/.config/herdr-app/squirrel-errors.log`.
- `mods/squirrel-reopen/`: the clock in the top bar lists Claude sessions closed in the last 7 days, newest first, with how long ago each closed. A fact check shows what you pasted after "Here it is:" and the first line of Claude's first answer. Click one to resume it in a pane below the focused one, under the same account and folder. `squirrel-topbar.reopen` opens it from a key.
- `mods/squirrel-account/`: with two or more `claudeProfiles`, every Claude pane the top bar starts (`cmd-t`, `cmd-shift-d`, standup, fact-check) first asks which account: press 1, 2… or Enter for the last one used. The standup keeps `standupCommand`'s flags but runs on the account picked. A pick sets off `mods/squirrel-dragon/`, a dragon that breathes fire in that account's colour.
- `mods/squirrel-review-pick/`: CC on someone else's PR asks Grill or Soft and which account; the pick sets off `mods/squirrel-review-fx/`.
- `mods/squirrel-caffeine-menu/`: right-click on the coffee cup, for a timer. `squirrel-topbar/caffeine.js` runs `caffeinate` and keeps its pid in `~/.config/herdr-app/caffeinate.pid`.
- Moving a conversation (`squirrel-topbar/switch.js`) works whatever Claude is doing: it quits Claude, copies the conversation and types `claude --resume` into the pane once its shell is at a prompt, plus a line telling it to carry on if it was mid-task. A pane with no shell behind Claude would close, so a new pane takes its place, name and height. If the move fails, a dialog says why and has the command to run. It sets `CLAUDE_CODE_DISABLE_ACCOUNT_DIALOG=1` for that one command, because the dragon's own dialog has already asked.
- `mods/squirrel-new-menu/`: a new-pane menu. Nothing in the top bar opens it any more.
- `layouts/Dopamine-Squirrel.json`: the top bar, the panel under it (`agents-panel`), then panes with Herdr's Files and Changes column on the right. No spaces list: this setup lives in one space.

## Keys

| Key | Does |
| --- | --- |
| `cmd-1` / `cmd-2` / `cmd-3` / `cmd-4` | Running agents / Devboxes / Reviews / My PRs, showing the panel if it's hidden |
| `cmd-b` | Show or hide the panel |
| `cmd-t`, `cmd-shift-d` | New pane below, straight into Claude on the account you pick (no shell start-up); quitting Claude leaves a shell |
| `cmd-shift-t` | New tab |
| `cmd-r` | Rename the focused pane |
| `cmd-w` | Close the focused pane, after asking |

## Settings

`~/.config/herdr-app/squirrel.json` is yours: `install.sh` never touches it. Every key is optional.

```json
{
  "reviewSkill": "explaining-prs",
  "deepReviewSkill": "reviewing-code-deeply",
  "standupSkill": "standup",
  "standupCommand": ["env", "CLAUDE_CONFIG_DIR=~/.claude-personal", "claude"],
  "posthogCheckout": "~/code/posthog",
  "mergedDays": 7,
  "monorepos": ["PostHog/posthog"],
  "hiddenRepos": [],
  "sprintRepo": "PostHog/posthog",
  "claudeProfiles": [
    { "name": "work", "configDir": "~/.claude" },
    { "name": "work-2", "configDir": "~/.claude-personal" }
  ]
}
```

- `reviewSkill`, `deepReviewSkill`, `standupSkill`: project skills the CC and standup buttons ask Claude to load from the PostHog MCP. CC on Reviews loads the first two: the deep one finds bugs, the other shapes the answer. CC on My PRs loads the deep one.
- `standupCommand`: how the standup pane starts Claude. Defaults to `["claude"]`; the example uses a second Claude subscription.
- `posthogCheckout`: where `trunk` runs. Uses that checkout's flox `trunk` when there is one, else `trunk` on your PATH.
- `monorepos`: repos that live in `posthogCheckout` and merge through the Trunk queue. Others get a Merge button.
- `hiddenRepos`: repos left out of Reviews, My PRs, the count badge and the GitHub inbox, as `owner/name`.
- `sprintRepo`: where the open issue labelled `sprint` lives.
- `nicknames`: short names for GitHub logins on the teammate chips and under PR numbers, e.g. `{"octocat": "cat"}`.
- `claudeProfiles`: the Claude subscriptions the plan limits strip reads, by config folder. Defaults to `~/.claude`, named "claude". The first `/usage` read in a profile trusts the empty folder `~/.config/herdr-app/data/squirrel/usage` for it.

## Claude status

Context % and session cost come from Claude Code's statusline input, and so do live 5-hour and weekly limits between `/usage` reads. Set `statusLine` in each Claude config you use (`~/.claude/settings.json`, and any other `CLAUDE_CONFIG_DIR`):

```json
"statusLine": { "type": "command", "command": "sh ~/.config/herdr-app/mods/squirrel-panel/statusline.sh", "padding": 0 }
```

- The script saves what Claude passes in to `~/.config/herdr-app/data/squirrel/context/<terminal>.json`, prints nothing, and then runs the command in `~/.config/herdr-app/data/squirrel/next-command` if that file exists.
- To keep your own statusline, put its command in `next-command`.
- With the `claude-usage` piece: connect it after setting this script, and its wrapper runs this script for you. If you connected `claude-usage` first, put its command in `next-command`.

## For agents changing this

- Shared state keys: `squirrel.github` (PR lists, written by the top bar), `squirrel.triaged`, `squirrel.visited`, `squirrel.view`, `squirrel.pane-names`, `squirrel.review-panes`, `squirrel.review-sessions`, `squirrel.standup-pane`, `squirrel.settings`, `squirrel.clis` (whether `agy` and `codex` are installed), `squirrel.ai-triage`, `squirrel.ai-triage-feedback`, `squirrel.seen` (when you last opened each Reviews row, for the blue dot), `squirrel.answers-seen` (answers you've ticked off).
- The top bar owns fetching. The panel only reads `squirrel.github`, so a different fetcher can feed it.
- Panel views are mixins on one `View`: `agents.js`, `reviews.js`, `my-prs.js`, with `table.js` for the shared cells and `shared.js` for constants.
