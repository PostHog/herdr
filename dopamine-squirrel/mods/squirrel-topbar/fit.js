// cmd-a: the focused pane fills its column and every other pane shrinks to its header.
// cmd-s: only the panes above it shrink; the focused pane takes their space, the ones below keep their size.
// cmd-shift-s: the same for the panes below it.
// cmd-shift-a: the open panes (and the focused one) the same height; panes shrunk to their header stay so.
// The same key again within 5 seconds, on the same pane, puts the sizes back.
// Herdr can't report pane heights, so they're worked out from each terminal's rows (and the
// sizes set here last, which are exact), and the move is eased by resizing in small steps.
// Assumes the tab's panes are stacked in one column.
import { spaces, panes, run, settings, hc, terminals } from "herdr";

export const SHUT_ROWS = 3;
const HEADER = 30, PAD = 10.6, FRAMES = 12, FRAME_MS = 16, UNDO_MS = 5000;
const ease = (x) => 1 - Math.pow(1 - x, 3);
const known = {};
let busy = false, moving = false, last = null;

// The core's row count for the pane's terminal. A pane's scroll length doesn't follow its height, so an
// open pane could read as shrunk to its header and be left out.
async function rows(p) {
  if (!p.terminal) return 10;
  const core = terminals().find((t) => t.address === p.terminal);
  if (core?.rows != null) return core.rows;
  const r = await hc(["get", p.terminal]).catch(() => null);
  try { return JSON.parse(r?.stdout ?? "").rows ?? 10; } catch { return 10; }
}

function rowPx() {
  const s = settings();
  return Number(s.font_size ?? 14) * Number(s.terminal_line_height ?? 1) * 1.328;
}

async function measure(column) {
  const cell = rowPx();
  return Promise.all(column.map(async (p) => {
    const r = await rows(p), k = known[p.pane];
    // The rows read just after a resize can still be the old ones, so a remembered size only counts when it
    // agrees with the rows on whether the pane is shut.
    if (k && k.rows === r && (k.px <= HEADER + 5) === (r <= SHUT_ROWS)) return k.px;
    // A pane showing 3 lines or fewer looks shut: a laptop lid or a monitor change can nudge a pane that
    // was shrunk to its header open by a line or two. It counts as shut, and the next key puts it back to 30.
    return r <= SHUT_ROWS ? HEADER : HEADER + PAD + (r + 0.5) * cell;
  }));
}

// Eases every pane but `filler` from `from` to `to` px; `filler` takes whatever is left.
async function animate(cx, column, filler, from, to) {
  run("layout.resize", { id: column[filler].pane, weight: 1 });
  for (let f = 1; f <= FRAMES; f++) {
    const k = ease(f / FRAMES);
    column.forEach((p, i) => { if (i !== filler) run("layout.resize", { id: p.pane, px: Math.round(from[i] + (to[i] - from[i]) * k) }); });
    await cx.sleep(FRAME_MS);
  }
  // Hand every open pane a share in proportion to where it ended, so a drag afterwards works as on any
  // layout. Panes shrunk to their header stay fixed at it, so the column getting shorter (cmd-b opening
  // the panel above it) takes the space from the open panes, not from the headers.
  const total = from.reduce((a, b) => a + b, 0);
  const rest = total - to.reduce((sum, v, i) => (i === filler ? sum : sum + v), 0);
  const shut = (i) => i !== filler && to[i] <= HEADER + 5, size = (i) => (i === filler ? rest : to[i]);
  // Weights relative to the smallest open pane (weight 1), not pixel counts: a pane dragged in at a small
  // default weight would otherwise get ~1 px of a column weighted in the thousands and vanish.
  const unit = Math.max(1, Math.min(...column.map((_, i) => i).filter((i) => !shut(i)).map(size)));
  column.forEach((p, i) => run("layout.resize", shut(i) ? { id: p.pane, px: HEADER } : { id: p.pane, weight: Math.max(1, size(i)) / unit }));
  await cx.sleep(250);
  const after = await Promise.all(column.map(rows));
  column.forEach((p, i) => { known[p.pane] = { px: Math.round(i === filler ? rest : to[i]), rows: after[i] }; });
}

const shut = (px) => px <= HEADER + 5;
// Open panes get weights relative to the smallest one (see animate); shut ones stay at their header.
function setHeights(ids, px) {
  const open = px.filter((v) => !shut(v)), unit = Math.max(1, Math.min(...open));
  if (open.length) ids.forEach((id, i) => run("layout.resize", shut(px[i]) ? { id, px: HEADER } : { id, weight: Math.max(1, px[i]) / unit }));
}

// Remembers the heights in `pane`'s column. Call what it returns to put them back once another pane has taken its place.
export async function holdHeights(pane) {
  const tab = panes().find((p) => p.pane === pane)?.tab;
  const column = panes().filter((p) => p.tab === tab), px = await measure(column);
  return (instead) => setHeights(column.map((p) => (p.pane === pane ? instead : p.pane)), px);
}

// cmd-alt-shift-up / -down: the focused pane trades places with its neighbour and each keeps its own
// height. Herdr's own swap leaves the heights with the slots, so an open pane moved past a shut one shuts.
let moves = [];
export function movePane(direction, cx) {
  // Presses that land while one is still moving queue up, so a quick double tap moves two places.
  moves.push(direction);
  if (busy) { if (!moving) moves = []; return; }
  busy = moving = true;
  cx.spawn(async (cx) => {
    try {
      const tab = spaces().find((s) => s.active)?.tabs?.find((t) => t.active)?.id;
      const column = panes().filter((p) => p.tab === tab);
      let at = column.findIndex((p) => p.focused);
      if (at < 0 || column[at].zoomed) return;
      // A pane keeps its id and its height when it moves, so both are read once. panes() can still show the
      // old order for a moment after a swap, so where the pane is now is counted here, not read back.
      const me = column[at].pane, px = await measure(column);
      for (;;) {
        while (moves.length) {
          const direction = moves.shift(), to = at + (direction === "up" ? -1 : 1);
          if (to < 0 || to >= column.length) continue;
          run("pane.swap", { pane: me, direction });
          at = to;
          setHeights(column.map((p) => p.pane), px);
          await cx.sleep(30);
        }
        await cx.sleep(250);
        if (!moves.length) break;
      }
      last = null;
      const after = await Promise.all(column.map(rows));
      column.forEach((p, i) => { known[p.pane] = { px: Math.round(px[i]), rows: after[i] }; });
    } finally { busy = moving = false; moves = []; }
  });
}

export function fitPanes(mode, cx) {
  if (busy) return;
  busy = true;
  cx.spawn(async (cx) => { try { await fit(mode, cx); } finally { busy = false; } });
}

async function fit(mode, cx) {
  const tab = spaces().find((s) => s.active)?.tabs?.find((t) => t.active)?.id;
  const column = panes().filter((p) => p.tab === tab);
  const at = column.findIndex((p) => p.focused);
  if (at < 0 || column.length < 2 || column[at].zoomed) return;
  const from = await measure(column);
  const ids = column.map((p) => p.pane).join();

  if (last && last.mode === mode && last.ids === ids && last.filler === column[at].pane && Date.now() - last.at < UNDO_MS) {
    const back = last;
    last = null;
    const filler = Math.max(0, column.findIndex((p) => p.pane === back.filler));
    await animate(cx, column, filler, from, back.sizes);
    return;
  }

  const total = from.reduce((a, b) => a + b, 0);
  const collapsed = (i) => i !== at && from[i] <= HEADER + 5;
  const open = column.filter((_, i) => !collapsed(i)).length;
  const shared = (total - from.reduce((sum, v, i) => (collapsed(i) ? sum + v : sum), 0)) / open;
  const to = mode === "even" ? from.map((v, i) => (collapsed(i) ? v : shared))
    : from.map((v, i) => (i === at ? v : mode === "only" || (mode === "above" ? i < at : i > at) ? HEADER : v));
  await animate(cx, column, at, from, to);
  last = { mode, ids, at: Date.now(), sizes: from, filler: column[at].pane };
}
