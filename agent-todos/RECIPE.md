# Agent to-dos

Your own to-do list for each agent, after [Over9k To-do](https://github.com/herunan/herdr-over9k/tree/main/over9k-todo): what you still have to do in that conversation, written by you.
Over9k keeps one list per project that agents fill in; this one is one list per agent, for you to remember things, and agents never touch it.

## What you see

- A panel on the right of the `space-tree` layout, 300 px wide (220 to 520), on `background` with a 1 px `border` and 10 px corners.
- A **To-do** button at the right end of the top bar shows or hides it, with how many to-dos are open across your agents; it's highlighted while the panel shows. `cmd-shift-o` does the same (merge `keys.json` into yours), and the × in the panel's header hides it.
- **Header**, 42 px: "To-do", and an outlined "N open" badge while the agent has open to-dos.
- **The agent you're in**: its name, then an add box ("Add a to-do"). Type and press Enter; the box stays ready for the next one.
- **Rows**, in the order you added them: a 16 px circle in `accent` (click to tick it: filled, with a check), and the text wrapped over as many lines as it needs. A ticked to-do stays where it is, struck through and `dim`.
- On hover, a row shows a send button (not on ticked ones) and a × that deletes it. Send types the to-do into the agent's terminal and presses Enter, with `hc send`, which waits while you're typing there. A sent to-do says "sent" on the right.
- Under the list, "Clear N done" deletes the ticked ones.
- **Other agents**: every other agent with open to-dos, its name and count. A click goes to it (its space, tab and pane). An agent whose terminal closed shows dimmed with "(closed)".
- The `space-tree` sidebar shows a check icon and the open count on each agent's row with to-dos left, beside its PR or branch.

## How it behaves

- The agent is the focused terminal when it's an agent; clicking into a plain terminal keeps the last agent.
- The lists live in Herdr's shared state, `agent-todos`: `{ [terminal address]: { name, session, items: [{ id, text, done, at, doneAt, sentAt }] } }`. Herdr keeps shared state across restarts. A list with no items is removed.
- Each list also notes the Claude session `resume-agents` puts on the terminal's labels (`resume-agents.claude.session`). Every 5 seconds, a list whose terminal is gone moves to the live terminal resuming that session, so the lists survive a restart with `resume-agents`.

## Built from

- `mods/agent-todos/main.js`, with `mod.json` set to `{ "place": "none" }`: the layout places it.
- `keys.json`: `cmd-shift-o` runs `layout.toggle:todos`.
- `space-tree`'s layout has the `todos` block in `work-body`, hidden; the tree shows it while this piece is installed. `space-tree`'s rows read `agent-todos` for their counts.
- `mods/agent-todos/icons/send.svg`: Lucide's `send` (ISC).
- `space-tree`'s layout also has a `todos-button` block (96 px) at the end of its `top-bar` row: this mod with `"props": { "button": true }`. It reads whether the panel shows from `layouts/.state/<layout>.json` every half second, because `layout()` keeps the file's `hidden`.
- herdr: `focused`, `agents`, `terminals` (labels), `shared` / `setShared`, `hc` for `send`, `readTextFile`, and `run` for `space.select`, `tab.select`, `pane.focus`, `layout.toggle` and `layout.hide`.
