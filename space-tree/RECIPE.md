# Space tree

The `Pull-Requests` layout with one tree in place of the spaces and agents lists: spaces, then their terminals and agents, then each agent's sub-agents.

<img src="preview.png" alt="The space tree above the PR panel, with made-up spaces and PRs" width="372">

## What you see

- With another machine added (`hc machine ls`), spaces sit under a header per machine: "This computer" first, then each machine by name, with a dot that's green while connected, its state when it isn't (loading, asleep), a `+` for a new space there, and a chevron that folds it.
  With the `coder-devbox` piece enabled, a devbox's header also gets that piece's globe and right-click menu.
  A machine with no spaces offers "New space there".
- Each space is a row with its avatar, its name and a chevron that folds it.
  The avatar is an icon picked with "Change icon" in the space's right-click menu. Without one, it's the GitHub avatar of the repo's owner (from the `origin` remote, `github.com/<owner>.png`, downloaded once a day into `data/space-tree/avatars/` under Herdr's home), else the space's first letter on its color, as in Herdr's own list. In a layout that declares Herdr's `space_marks` option, "Color" shows a small color dot instead, as Herdr's spaces list does; Space-Tree doesn't declare it.
  The picker has all 1,539 Lucide icons (downloaded the first time it opens), a hand-picked 95 first, and a search field that matches their names and Lucide's tags ("money" finds the dollar sign). Up, down and Tab move through the matches, with the highlighted icon's name under the grid; Enter or a click picks, and the first tile goes back to the default (the GitHub avatar, or the letter).
  Each space keeps its own icon, so worktrees of one repo can look different.
  Folded, it shows its most urgent agent's status.
- Under a space, one row per terminal, tab by tab: the program's icon, the tab's name or what the program says it's doing, then a branch tag and the agent's status.
  With `"props": { "agentsOnly": true }` on the `space-tree` block, the tree lists only agents, terminals with sub-agents, and the focused terminal. It's off in the shipped layout; set it in your own clone of the layout.
  A tab split into panes gets a row per pane.
- The branch tag shows only when the terminal isn't on the space's branch, or sits in a git worktree (in the theme's magenta).
  For Claude Code it follows the worktree the session moved into, read from the session's transcript, since Claude Code's process stays in the main checkout.
- In the branch tag's place, an agent on one of your open PRs (from the `pull-requests` panel) shows the PR instead, with `+N` when it's on more than one.
  Which agent is on which PR comes from `agent-links.js`, a copy of the `pr-timeline` piece's (its recipe says how it decides): a tab named for the PR, the PR's branch or head commit in a checkout of the agent's own, or what the Claude Code session did (pushed it, opened it, queued it, worked in its worktree), from the `pr-timeline` link hook's notes or the transcripts of the session and its sub-agents.
  With no PR, the tag is the branch the session last worked on (magenta for a worktree), else its checkout's branch when the checkout is its own. Agents sharing your main checkout all see its branch, whatever each works on, so that branch never shows for them. It shows as `#number`, with `+N` when more than one matches, colored by the PR's state: red for conflicts, failing checks, changes requested or a failed merge queue; blue while checks run; cyan in the merge queue; yellow waiting on review or behind its base; green ready; dim for a draft. Hover for its title and state. With one PR, a click opens it on GitHub; with more, the chip has a down arrow and a click lists them all (`space-tree-prs`), each with its title and state, and opens the one you pick.
- With the `agent-todos` piece, an agent with open to-dos shows a check icon and their count, in `accent`, before its PR or branch.
- Sub-agents (terminals an agent started with `hc run`) sit under their agent with tree lines, and fold with its chevron.
- A terminal row does what a tab does in a tab bar: click to show it, double-click to rename the tab, drag onto another row of the same space to move the tab there, right-click for the tab menu.
  Its X, shown on hover and on the focused row, closes the tab, or just that pane when the tab is split.
  A tab's zoomed pane says `Z`.
- A sub-agent row focuses its pane, or peeks at it when it has none; its X closes the pane or ends the sub-agent.
- A space row selects the space on click, moves it when dragged onto another space on the same machine, and opens its menu on right-click: Herdr's space menu plus "Change icon". On hover, its `+` opens Herdr's new-tab menu there.
- The PR page isn't part of the layout: `cmd-shift-g` and the PR panel's `⤢` open it as a dialog over most of the window, as `pr-timeline` does, and `cmd-shift-g` or Esc closes it.
- The bar above the panes has no tabs, since the tree lists them: the `back-forward` piece's arrows, then room to drag the window (`space-tree-top`), then the `agent-todos` piece's To-do button.
- `agent.next` and `agent.prev` follow the tree's order.
- The status bar at the bottom starts with your Claude limits when the `claude-usage` piece is on: the Claude icon, then `5h` and `wk`, each with a bar, the percentage used and the time until it resets ("13% · 1h 34m", "2% · 5d 10h"). Hover for the reset times; a click opens its Settings. The rest of the bar is a hint for each global key bound to a mod this repo installed (`mod.open:<mod>` or `<mod>.<command>`, read from `keys()` and `.posthog-herdr-files`), named by the mod's `mod.json` title, beside the palette's "commands" hint. A click runs it. Enabling or disabling a piece updates the hints within 5 seconds.

## Built from

- `layouts/Space-Tree.json`: `pull-requests/layouts/Pull-Requests.json` with its `spaces` and `agents` blocks replaced by one `space-tree` block, and without the `pr-center` stack: the `work` column fills the area, and the `prs` mod opens its page as a dialog. It needs the `pull-requests` piece for the PR panel and page.
  It also places a `back-forward` block left of the bar, the `claude-usage` line (370 px, `props.bar`) at the left of the status bar, the `agent-todos` panel (300 px) right of the terminals, and its To-do button at the end of the top bar; the tree shows each block while its piece's mod is installed and hides it otherwise, checking every 2 seconds, so turning a piece on or off in the piece picker shows or hides its block.
- `mods/space-tree/main.js`: reads `spaces()`, `panes()`, `terminals()` and the PR panel's `prs.cache.mine`; `git remote get-url origin` every 10 minutes per repo, and `curl` for its owner's avatar once a day, shared with the picker as `space-tree.avatars`; every 10 seconds `git rev-parse` per folder in view (each folder at most every 30 seconds), and for Claude Code `hc get`, `~/.claude/sessions/<pid>.json` and the tail of the transcript, on the terminal's own machine. A remote pane's folder comes from `terminals()` when `panes()` has none.
- `mods/space-tree/colors.js` (`space-tree-icon` has a copy, and a test fails when the two differ): the 24 colors spaces get, 15 of them from [Perils N Dragons](https://lospec.com/palette-list/perilsndragons) and nine brighter ones in place of its grays and darkest colors, in hue order, which the picker shows. A new space gets a random one that no space uses, or, once all are taken, a random one of those the fewest spaces use. The first time it runs, and when the palette changes, spaces with a color that isn't in it get a random unused one too. Icons and letters turn dark on pale colors. `node --test space-tree/test/` tests it.
- `mods/space-tree/main.js` also shares the space of each matched PR as `space-tree.prs` (`{ "owner/repo#n": space id }`), which the PR panel marks and sorts PRs by.
- `mods/space-tree-prs/main.js`: the list a PR chip opens when its agent is on several PRs.
- `mods/space-tree-menu/main.js`: the space items of Herdr's `menu` mod, plus "Change icon".
- `mods/space-tree-icon/main.js`: the picker. Two rows of swatches set the space's color at once and leave the dialog open; hovering one names the other spaces that use it. Under them are the icons, a virtual list so only the rows on screen are drawn. It keeps each space's choice in Herdr's shared state (`space-tree.icons`, space id to icon name).
- `mods/space-tree-icon/lucide.js`: the icons aren't in this repo. The first time the picker opens, it downloads `lucide-static` 0.460.0 from npm (4.7 MB, ISC), checks its SHA-256, and unpacks `icons/`, `tags.json` and `LICENSE` into `data/space-tree-icon/lucide-0.460.0/` under Herdr's home. Until then, the picker says it's downloading, and the tree shows the default for spaces with a picked icon.
- `mods/space-tree-top/main.js`: the top bar's blank middle, in the theme's `chrome` with a bottom `border`.
- `mods/space-tree-status/main.js`: the piece shortcut hints and the palette hint. It leaves out the machine, branch and agent count Herdr's `workspace-status` shows: the tree already has them.
