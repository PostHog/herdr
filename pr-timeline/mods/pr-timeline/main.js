import { View, div, svg, PathBuilder, Background } from "gpui-kit";
import { v_flex, h_flex } from "gpui-base";
import { theme, props, closeOverlay, shared, setShared, run, window as appWindow, exec } from "herdr";
import { demoPrs, demoAgents } from "./demo.js";
import { buildBoard, agentName, SECTIONS, joinPrs, liveAt, duration, clock, STAGE_NAMES, MIN, HOUR } from "./model.js";
import { loadPrsConfig, trunkRepo, fetchMine, readHistory, refreshHistory, historyStale, trunkForMerged, agentWork, agentFor, lastMessages, requestClaude, hookState, connectHook, disconnectHook, CACHE_KEY } from "./data.js";

const ICON = (name) => `mods/pr-timeline/icons/${name}.svg`;
const LEFT_W = 460;
const ROW_H = 56;
const COMPACT_H = 34;
const SECTION_H = 44;
const AXIS_H = 48;
const BAR_H = 22;
const PANEL_W = 360;
const MESSAGE_CHARS = 320;
const MINE_EVERY = 60000;
const AGENTS_EVERY = 10000;
const CLOCK_EVERY = 20000;
const HISTORY_CHECK_EVERY = 5 * MIN;
const SPANS = [1, 2, 3, 4, 6, 8, 12, 18, 24, 36, 48].map((hours) => hours * HOUR);
const DEFAULT_SPAN = 4;
const NOW_AT = 0.68;
// Room past the furthest forecast kept on screen, so its "live in" text fits.
const LABEL_ROOM_PX = 170;
const TICK_STEPS = [5, 10, 15, 30, 60, 120, 180, 360, 720].map((minutes) => minutes * MIN);
const MIN_TICK_PX = 64;
const CHAR_PX = 6.4;
const STATUS_W = 168;
const SUMMARY_MIN_W = 96;
const PINCH_STEP = 0.18;
const SPIN_MS = 900;
// The forecast for the stage in progress: a dither in the stage's colour that fades toward its expected end.
const DITHER_MIX = 0.75;
const DITHER_PX = 4;
// Alpha (hex) of the board colour the dither fades into at its end.
const DITHER_FADE = "d0";
// How strongly each stage's colour shows through its bar: the indigo and blue stages need more to read on a dark board.
const FILL = { waiting: 0.1, checks: 0.3, ready: 0.3, failed: 0.3, queue: 0.42, testing: 0.5, build: 0.4, deploy: 0.42 };
const GLOBE_GAP_PX = 20;
// Bars that run off either edge stop just past it, so their labels stay on screen.
const CLIP_PX = 8;
const RECT = () => PathBuilder.fill().move_to("0%", "0%").line_to("100%", "0%").line_to("100%", "100%").line_to("0%", "100%").close().build();

// ---- colour

const HEX = /^#([0-9a-f]{2})([0-9a-f]{2})([0-9a-f]{2})/i;

function mix(from, to, amount) {
  const a = HEX.exec(from ?? "");
  const b = HEX.exec(to ?? "");
  if (!a || !b) return from ?? to ?? "#808080";
  const channel = (index) => Math.round(parseInt(a[index], 16) * (1 - amount) + parseInt(b[index], 16) * amount).toString(16).padStart(2, "0");
  return `#${channel(1)}${channel(2)}${channel(3)}`;
}

function palette(t) {
  const base = t.background ?? t.surface;
  const hue = {
    checks: mix(t.dim, t.foreground, 0.25),
    failed: t.ansi1,
    ready: t.ansi2,
    waiting: mix(t.ansi4, t.ansi5, 0.4),
    queue: mix(t.ansi4, t.ansi5, 0.4),
    testing: mix(mix(t.ansi4, t.ansi5, 0.4), t.foreground, 0.2),
    merge: t.ansi5,
    build: t.ansi6,
    deploy: t.ansi4,
    merged: t.ansi5,
    slow: t.ansi3,
    ok: t.ansi2,
    bad: t.ansi1,
    warn: t.ansi3,
    dim: t.dim,
  };
  const fill = (kind, amount = 0.26) => mix(base, hue[kind] ?? t.dim, amount);
  const text = (kind) => mix(hue[kind] ?? t.muted, t.foreground, kind === "checks" ? 0.35 : 0.12);
  return { t, base, hue, fill, text, board: base, rail: mix(base, t.foreground, 0.045), line: mix(base, t.foreground, 0.1), row: mix(base, t.foreground, 0.03) };
}

// ---- small pieces

const icon = (name, size, color) => svg(ICON(name)).size(size).flex_none().text_color(color);
const stop = (_e, cx) => cx.stop_propagation();

function pill(p, id, label, onClick, { primary = false, iconName = null, tooltip = null, disabled = false, spin = false } = {}) {
  const { t } = p;
  return h_flex()
    .id(id)
    .h(28)
    .px(iconName && !label ? 0 : 11)
    .when(iconName && !label, (el) => el.w(28).justify_center())
    .gap(6)
    .items_center()
    .flex_none()
    .rounded(8)
    .text_size(12.5)
    .bg(primary ? t.solid : mix(p.base, t.foreground, 0.07))
    .text_color(primary ? t.solid_foreground : disabled ? t.dim : t.foreground)
    .when(!disabled, (el) => el.hover((s) => s.bg(primary ? mix(t.solid, t.foreground, 0.15) : mix(p.base, t.foreground, 0.12))).on_mouse_down("left", stop).on_click((e, cx) => {
      cx.stop_propagation();
      onClick(e, cx);
    }))
    .when(Boolean(tooltip), (el) => el.tooltip(tooltip))
    .when(Boolean(iconName), (el) => el.child(spin ? icon(iconName, 14, t.muted).spin(SPIN_MS) : icon(iconName, 14, primary ? t.solid_foreground : t.muted)))
    .when(Boolean(label), (el) => el.child(label));
}

// Text that opens the PR on GitHub, only as wide as the text so the rest of the row still selects it.
function prLink(p, id, url, text, { size = 13, color = null, bold = false } = {}) {
  const { t } = p;
  return div()
    .id(id)
    .min_w(0)
    .flex_shrink(1)
    .truncate()
    .cursor_pointer()
    .text_size(size)
    .text_color(color ?? t.foreground)
    .when(bold, (el) => el.font_semibold())
    .hover((s) => s.underline())
    .tooltip("Open on GitHub (o)")
    .on_mouse_down("left", stop)
    .on_click((_e, cx) => {
      cx.stop_propagation();
      exec("open", [url]);
    })
    .child(text);
}

function progressBar(p, fraction, color) {
  return div().w(64).h(4).rounded(2).bg(mix(p.base, p.t.foreground, 0.1)).flex_none().child(div().h_full().rounded(2).bg(color).w(Math.max(3, Math.round(64 * Math.min(1, Math.max(0, fraction))))));
}

const STAGE_TITLES = Object.fromEntries(SECTIONS.map((section) => [section.id, section.title]));

// The agent's program icon, as Herdr's lists draw it: tinted when it's a one-colour glyph.
function programIcon(agent, size, color) {
  const path = agent.program?.icon;
  if (!path) return icon("terminal", size, color);
  return agent.program.tint ? svg(path).size(size).flex_none().text_color(color) : svg(path).size(size).flex_none();
}

const usualText = (est) => (est.guessed ? "a guess until there is history" : `usually ${duration(est.p50)}, slow after ${duration(est.p90)}`);

export default class Timeline extends View {
  init(_props, cx) {
    this.handle = cx.focus_handle();
    this.mine = shared(CACHE_KEY) ?? null;
    this.history = shared(`${CACHE_KEY}.history`) ?? null;
    this.work = [];
    this.loading = false;
    this.error = null;
    this.selected = localStorage.getItem("selected") || null;
    this.folded = new Set(JSON.parse(localStorage.getItem("folded") ?? '["quiet"]'));
    this.span = Number(localStorage.getItem("span")) || SPANS[DEFAULT_SPAN];
    this.groupBy = localStorage.getItem("groupBy") === "agent" ? "agent" : "stage";
    this.pan = 0;
    this.trackW = 900;
    this.hovered = null;
    this.messages = {};
    this.historyBusy = false;
    this.demo = localStorage.getItem("demo") === "true";
    this.hook = null;
    this.hookAsk = null;
    this.hookBusy = false;
    this.mergedTrunk = this.history?.trunk ?? {};
    cx.spawn(async (cx) => {
      await loadPrsConfig();
      this.history = this.history ?? (await readHistory());
      this.mergedTrunk = this.history.trunk ?? {};
      cx.notify();
      this.refresh(cx);
      this.refreshAgents(cx);
      this.refreshHistory(cx);
      this.hook = await hookState().catch((error) => ({ connected: false, error: String(error?.message ?? error) }));
      cx.notify();
    });
    cx.timer.every(MINE_EVERY, (cx) => appWindow()?.visible !== false && this.refresh(cx));
    cx.timer.every(AGENTS_EVERY, (cx) => appWindow()?.visible !== false && this.refreshAgents(cx));
    cx.timer.every(HISTORY_CHECK_EVERY, (cx) => this.refreshHistory(cx));
    cx.timer.every(CLOCK_EVERY, (cx) => cx.notify());
    this.handle.focus();
  }

  // ---- data

  refresh(cx) {
    if (this.loading) return;
    this.loading = true;
    cx.notify();
    cx.spawn(async (cx) => {
      try {
        this.mine = await fetchMine();
        setShared(CACHE_KEY, this.mine);
        this.error = null;
        if (this.history && (await trunkForMerged(this.mine.prs, this.history))) this.mergedTrunk = { ...this.history.trunk };
      } catch (error) {
        this.error = String(error?.message ?? error);
      } finally {
        this.loading = false;
        cx.notify();
      }
    });
  }

  refreshAgents(cx) {
    cx.spawn(async (cx) => {
      try {
        this.work = await agentWork();
        cx.notify();
        this.loadMessages(cx);
      } catch {}
    });
  }

  refreshHistory(cx, force = false) {
    if (this.historyBusy || !this.history || (!force && !historyStale(this.history))) return;
    this.historyBusy = true;
    cx.notify();
    cx.spawn(async (cx) => {
      try {
        this.history = await refreshHistory(this.history);
        this.mergedTrunk = { ...(this.history.trunk ?? {}) };
        setShared(`${CACHE_KEY}.history`, this.history);
      } catch {}
      this.historyBusy = false;
      cx.notify();
    });
  }

  loadMessages(cx) {
    const row = this.board?.rows.find((candidate) => candidate.key === this.selected);
    const agent = row?.agent;
    if (!agent?.transcript) return;
    cx.spawn(async (cx) => {
      const messages = await lastMessages(agent, 1);
      const before = JSON.stringify(this.messages[agent.address] ?? []);
      if (JSON.stringify(messages) === before) return;
      this.messages[agent.address] = messages;
      cx.notify();
    });
  }

  // ---- actions

  close() {
    if (props()?.overlay) closeOverlay(props().overlay);
  }

  select(key, cx) {
    this.selected = this.selected === key ? null : key;
    localStorage.setItem("selected", this.selected ?? "");
    this.loadMessages(cx);
    cx.notify();
  }

  goToAgent(row) {
    if (this.demo) return;
    if (row.agent) {
      run("space.select", { id: row.agent.space });
      run("tab.select", { id: row.agent.tab });
      run("pane.focus", { terminal: row.agent.address });
    } else requestClaude(row.pr);
    this.close();
  }

  setHook(on, cx) {
    if (this.hookBusy) return;
    this.hookBusy = true;
    cx.notify();
    cx.spawn(async (cx) => {
      try {
        await (on ? connectHook() : disconnectHook());
        this.hookAsk = null;
      } catch (error) {
        this.hook = { ...(this.hook ?? {}), error: String(error?.message ?? error) };
      }
      this.hook = { ...(await hookState().catch(() => this.hook)), error: this.hook?.error && this.hookAsk ? this.hook.error : null };
      this.hookBusy = false;
      cx.notify();
    });
  }

  toggleGroup(cx) {
    this.groupBy = this.groupBy === "agent" ? "stage" : "agent";
    localStorage.setItem("groupBy", this.groupBy);
    cx.notify();
  }

  zoom(direction, cx) {
    const index = SPANS.findIndex((span) => span >= this.span);
    const next = SPANS[Math.min(SPANS.length - 1, Math.max(0, (index < 0 ? DEFAULT_SPAN : index) + direction))];
    this.span = next;
    localStorage.setItem("span", String(next));
    cx.notify();
  }

  toggleFold(id, cx) {
    if (this.folded.has(id)) this.folded.delete(id);
    else this.folded.add(id);
    localStorage.setItem("folded", JSON.stringify([...this.folded]));
    cx.notify();
  }

  move(step, cx) {
    const keys = (this.board?.sections ?? []).filter((section) => !this.folded.has(section.id)).flatMap((section) => section.rows.map((row) => row.key));
    if (!keys.length) return;
    const index = keys.indexOf(this.selected);
    this.selected = keys[index < 0 ? 0 : Math.min(keys.length - 1, Math.max(0, index + step))];
    this.loadMessages(cx);
    cx.notify();
  }

  onKey(event, cx) {
    const key = event.keystroke;
    const row = this.board?.rows.find((candidate) => candidate.key === this.selected);
    if (key === "escape") {
      if (this.selected) {
        this.selected = null;
        cx.notify();
      } else this.close();
    } else if (key === "j" || key === "down") this.move(1, cx);
    else if (key === "k" || key === "up") this.move(-1, cx);
    else if (key === "n") {
      this.pan = 0;
      cx.notify();
    } else if (key === "=" || key === "+" || key === "shift-=") this.zoom(-1, cx);
    else if (key === "-") this.zoom(1, cx);
    else if (key === "r") this.refresh(cx);
    else if (key === "g") this.toggleGroup(cx);
    else if (key === "enter" && row) this.goToAgent(row);
    else if (key === "o" && row) exec("open", [row.pr.url]);
    else if (key === "shift-d") {
      this.demo = !this.demo;
      localStorage.setItem("demo", String(this.demo));
      this.selected = null;
      cx.notify();
    }
    else return;
    cx.stop_propagation();
  }

  // ---- geometry

  geometry(board, now) {
    const furthest = Math.max(now, ...board.rows.map((row) => row.forecast?.end ?? 0));
    const perPx = this.span / Math.max(200, this.trackW);
    const want = Math.min(furthest + LABEL_ROOM_PX * perPx, now + this.span * 0.55);
    const end = Math.max(now + this.span * (1 - NOW_AT), want) + this.pan;
    const start = end - this.span;
    const width = Math.max(200, this.trackW);
    const x = (at) => ((at - start) / this.span) * width;
    return { start, end, width, x, now, nowX: x(now), perPx: this.span / width };
  }

  // ---- render

  render(cx) {
    const p = palette(theme());
    const { t } = p;
    const now = Date.now();
    const prs = this.mine?.prs ?? [];
    const joined = this.demo ? demoPrs(now) : joinPrs({ fetched: prs, mine: shared("prs.cache.mine"), trunk: shared("prs.cache.trunk"), mergedTrunk: this.mergedTrunk, deployRepo: trunkRepo() });
    const agents = this.demo ? demoAgents(joined) : Object.fromEntries(joined.map((pr) => [pr.key, agentFor(pr, this.work)]).filter(([, agent]) => agent));
    const board = buildBoard({ prs: joined, trunk: shared("prs.cache.trunk"), history: this.history, agents, now, groupBy: this.groupBy });
    this.board = board;
    const geo = this.geometry(board, now);
    const selected = board.rows.find((row) => row.key === this.selected) ?? null;

    return v_flex()
      .id("pr-timeline")
      .size_full()
      .bg(p.board)
      .text_color(t.foreground)
      .track_focus(this.handle)
      .on_key_down((event, cx) => this.onKey(event, cx))
      .child(this.topBar(p, board, now))
      .when(Boolean(this.hookAsk), (el) => el.child(this.hookStrip(p)))
      .child(
        h_flex()
          .flex_1()
          .min_h(0)
          .child(this.boardView(p, board, geo, cx))
          .when(Boolean(selected), (el) => el.child(this.panel(p, selected, now))),
      );
  }

  topBar(p, board, now) {
    const { t } = p;
    const top = board.top;
    const box = (id) => h_flex().id(id).h(36).px(12).gap(8).items_center().rounded(10).bg(mix(p.base, t.foreground, 0.05)).flex_none();
    const need = top.needYou.length;
    const est = board.est;
    const learned = Math.max(est.test.n, est.toProd.n);
    return h_flex()
      .flex_none()
      .h(56)
      .px(16)
      .gap(8)
      .items_center()
      .border_b(1)
      .border_color(p.line)
      .child(
        box("need")
          .cursor_pointer()
          .on_click((_e, cx) => need && this.select(top.needYou[0], cx))
          .child(div().size(18).rounded(9).bg(need ? p.hue.warn : mix(p.base, t.foreground, 0.12)).flex_none().items_center().justify_center().flex().child(div().text_size(11).font_semibold().text_color(p.base).child("!")))
          .child(div().text_size(15).font_semibold().text_color(need ? p.hue.warn : t.muted).child(String(need)))
          .child(div().text_size(13).font_semibold().child("need you"))
          .when(Boolean(top.needText), (el) => el.child(div().text_size(12).text_color(t.dim).truncate().max_w(300).child(top.needText))),
      )
      .child(
        box("next")
          .child(icon("globe", 15, p.hue.deploy))
          .child(div().text_size(13).font_semibold().child("Next live"))
          .child(div().text_size(11).px(6).py(1).rounded(6).bg(mix(p.base, t.foreground, 0.08)).text_color(t.dim).tooltip(this.estimateTip(est)).child(learned ? `${learned} merges` : "guessing"))
          .children(
            top.nextLive.length
              ? top.nextLive.slice(0, 3).map((item) =>
                  h_flex().id(`next-${item.key}`).gap(4).px(4).rounded(6).cursor_pointer().hover((s) => s.bg(mix(p.base, t.foreground, 0.08))).on_click((_e, cx) => this.select(item.key, cx))
                    .child(div().text_size(12.5).text_color(t.foreground).child(`#${item.number}`))
                    .child(div().text_size(12.5).text_color(t.muted).child(`in ${duration(item.in)}`)))
              : [div().text_size(12.5).text_color(t.dim).child("nothing on its way")],
          ),
      )
      .child(
        box("landed")
          .child(div().text_size(15).font_semibold().text_color(p.hue.deploy).child(String(top.landed.length)))
          .child(div().text_size(13).font_semibold().child("landed"))
          .child(div().text_size(12).text_color(t.dim).child(top.lastDeploy ? `last deploy ${clock(top.lastDeploy)}` : "today")),
      )
      .child(div().flex_1())
      .when(this.demo, (el) => el.child(div().px(8).h(24).flex().items_center().rounded(6).bg(p.fill("warn", 0.25)).text_size(12).text_color(p.hue.warn).tooltip("Invented PRs. Shift-D goes back to yours.").child("Demo")))
      .when(Boolean(this.error), (el) => el.child(div().text_size(12).text_color(p.hue.bad).truncate().max_w(320).tooltip(this.error).child(this.error)))
      .when(Boolean(this.hook), (el) => el.child(this.hook.connected
        ? pill(p, "hook", "Agents linked", (_e, cx) => { this.hookAsk = "remove"; cx.notify(); }, { iconName: "check", tooltip: "Claude Code sessions note the branches, worktrees and PRs they work on, so each PR shows its agent. Click to remove the hook." })
        : pill(p, "hook", "Link agents", (_e, cx) => { this.hookAsk = "add"; cx.notify(); }, { iconName: "bot", tooltip: "Add a Claude Code hook so each session notes the branches, worktrees and PRs it works on. Until then, sessions are matched from their transcripts." })))
      .child(pill(p, "group", this.groupBy === "agent" ? "By agent" : "By stage", (_e, cx) => this.toggleGroup(cx), { iconName: this.groupBy === "agent" ? "terminal" : "queue", tooltip: "Group PRs by where they are or by the agent on them (g)" }))
      .child(pill(p, "zoom-out", null, (_e, cx) => this.zoom(1, cx), { iconName: "minus", tooltip: "Zoom out (-)" }))
      .child(pill(p, "zoom-in", null, (_e, cx) => this.zoom(-1, cx), { iconName: "plus", tooltip: "Zoom in (+)" }))
      .child(pill(p, "now", "Now", (_e, cx) => { this.pan = 0; cx.notify(); }, { tooltip: "Back to now (n)" }))
      .child(
        pill(p, "refresh", "Refresh", (_e, cx) => {
          this.refresh(cx);
          this.refreshAgents(cx);
          this.refreshHistory(cx, true);
        }, { iconName: "refresh", spin: this.loading || this.historyBusy, tooltip: this.historyBusy ? "Reading recent merges and their Trunk runs for the estimates" : this.loading ? "Reading your PRs from GitHub" : "Refresh (r)" }),
      )
      .child(div().text_size(12).text_color(t.dim).flex_none().child(this.mine ? `as of ${clock(this.mine.at)}` : "loading"))
      .child(pill(p, "close", null, () => this.close(), { iconName: "x", tooltip: "Close (Esc)" }));
  }

  hookStrip(p) {
    const { t } = p;
    const adding = this.hookAsk === "add";
    const where = this.hook?.path ?? "~/.claude/settings.json";
    const text = adding
      ? `Adds a hook to ${where} that runs after each Bash command in Claude Code. It notes the branch and worktree the command's git work ran in, branches it pushed, and PRs it opened, queued or ran gh pr on, in Herdr's data/agent-links folder. Sessions already running pick it up on their next command.`
      : `Removes the hook from ${where}. What it noted stays, and sessions without notes are matched from their transcripts.`;
    return h_flex()
      .flex_none()
      .px(16)
      .py(10)
      .gap(12)
      .items_center()
      .border_b(1)
      .border_color(p.line)
      .bg(mix(p.base, t.foreground, 0.04))
      .child(icon("bot", 15, t.muted))
      .child(v_flex().flex_1().min_w(0).gap(3)
        .child(div().text_size(12.5).text_color(t.muted).child(text))
        .when(Boolean(this.hook?.error), (el) => el.child(div().text_size(12).text_color(p.hue.bad).child(this.hook.error))))
      .child(pill(p, "hook-cancel", "Cancel", (_e, cx) => { this.hookAsk = null; cx.notify(); }))
      .child(pill(p, "hook-go", this.hookBusy ? "Saving" : adding ? "Add the hook" : "Remove the hook", (_e, cx) => this.setHook(adding, cx), { primary: true, disabled: this.hookBusy }));
  }

  estimateTip(est) {
    const line = (name, item) => `${name}: ${item.guessed ? `about ${duration(item.p50)} (not enough history yet)` : `${duration(item.p50)} usual, ${duration(item.p90)} slow (${item.n} runs)`}`;
    return [
      "Estimates from recent PostHog/posthog merges:",
      line("PR checks", est.ci),
      line("Waiting in the queue", est.wait),
      line("Queue tests", est.test),
      line("Merge to dev", est.toDev),
      line("Merge to every prod region", est.toProd),
    ].join("\n");
  }

  // ---- the board

  boardView(p, board, geo, cx) {
    const { t } = p;
    const rows = [];
    for (const section of board.sections) {
      const folded = this.folded.has(section.id);
      rows.push(this.sectionRow(p, section, folded, geo));
      if (!folded) for (const row of section.rows) rows.push(section.compact ? this.compactRow(p, row, geo) : this.prRow(p, row, geo));
    }
    const empty = !board.rows.length;
    return v_flex()
      .id("board")
      .flex_1()
      .min_w(0)
      .h_full()
      .on_scroll_wheel((event, cx) => {
        const dx = event.modifiers.shift ? event.delta.y : event.delta.x;
        if (event.modifiers.platform && event.delta.y) {
          this.zoom(event.delta.y > 0 ? 1 : -1, cx);
          return;
        }
        if (!dx || Math.abs(dx) < Math.abs(event.delta.y)) return;
        this.pan -= dx * geo.perPx;
        cx.notify();
      })
      .on_pinch((event, cx) => {
        this.pinch = event.touch_phase === "started" ? 0 : (this.pinch ?? 0) + event.delta;
        if (Math.abs(this.pinch) < PINCH_STEP) return;
        this.zoom(this.pinch > 0 ? -1 : 1, cx);
        this.pinch = 0;
      })
      .child(this.axis(p, board, geo))
      .child(
        empty
          ? v_flex().flex_1().items_center().justify_center().gap(6).text_color(t.dim).child(div().text_size(14).child(this.mine ? "No open or recently merged PRs." : "Reading your PRs from GitHub…")).child(div().text_size(12).child(this.mine ? "Open a PR and it shows up here." : ""))
          : v_flex().id("rows").flex_1().min_h(0).overflow_y_scrollbar().pb(24).children(rows),
      );
  }

  axis(p, board, geo) {
    const { t } = p;
    const step = TICK_STEPS.find((candidate) => (candidate / geo.perPx) >= MIN_TICK_PX) ?? TICK_STEPS.at(-1);
    const ticks = [];
    const offset = new Date().getTimezoneOffset() * MIN;
    for (let at = Math.ceil((geo.start - offset) / step) * step + offset; at <= geo.end; at += step) ticks.push(at);
    const times = [...new Set([...board.top.prodDeploys, ...board.rows.map((row) => liveAt(row.pr.deploy)).filter(Boolean)])].filter((at) => at >= geo.start && at <= geo.end).sort((a, b) => a - b);
    const deploys = [];
    for (const at of times) {
      const last = deploys.at(-1);
      if (last && geo.x(at) - geo.x(last.at) < GLOBE_GAP_PX) last.times.push(at);
      else deploys.push({ at, times: [at] });
    }
    return h_flex()
      .flex_none()
      .h(AXIS_H)
      .border_b(1)
      .border_color(p.line)
      .child(div().w(LEFT_W).flex_none())
      .child(
        div()
          .id("axis")
          .relative()
          .flex_1()
          .h_full()
          .overflow_hidden()
          .on_size_change((size, cx) => {
            const width = Math.round(size.width);
            if (Math.abs(width - this.trackW) < 2) return;
            this.trackW = width;
            cx.notify();
          })
          .children(ticks.map((at) => {
            const hour = new Date(at).getMinutes() === 0;
            return div().absolute().left(geo.x(at) - 22).top(26).w(44).flex().justify_center().text_size(11.5).text_color(hour ? t.muted : t.dim).child(clock(at));
          }))
          .children(deploys.map((group, index) => div().id(`deploy-${index}`).absolute().left(geo.x(group.at) - 9).top(4).size(18).rounded(9).bg(p.fill("deploy", 0.35)).flex().items_center().justify_center()
            .tooltip(group.times.length > 1 ? `${group.times.length} production deploys: ${group.times.map(clock).join(", ")}` : `Production deploy at ${clock(group.at)}`)
            .child(icon("globe", 11, p.hue.deploy))))
          .child(div().absolute().left(geo.nowX - 26).top(22).w(52).h(20).rounded(6).bg(t.foreground).flex().items_center().justify_center().text_size(11.5).font_semibold().text_color(p.base).child(clock(geo.now)))
          .child(div().absolute().left(geo.nowX).top(42).w(1).h(6).bg(t.foreground)),
      );
  }

  trackCell(p, geo, height, content = []) {
    const { t } = p;
    const midnight = new Date(geo.now);
    midnight.setHours(0, 0, 0, 0);
    const days = [midnight.getTime(), midnight.getTime() - 24 * HOUR].filter((at) => at > geo.start && at < geo.end);
    return div()
      .relative()
      .flex_1()
      .h(height)
      .overflow_hidden()
      .children(days.map((at) => div().absolute().left(geo.x(at)).top(0).w(1).h_full().bg(p.line)))
      .child(div().absolute().left(geo.nowX).top(0).w(1).h_full().bg(mix(p.base, t.foreground, 0.35)))
      .children(content);
  }

  sectionRow(p, section, folded, geo) {
    const { t } = p;
    const color = p.hue[section.tone] ?? t.muted;
    return h_flex()
      .id(`section-${section.id}`)
      .flex_none()
      .h(SECTION_H)
      .mt(8)
      .cursor_pointer()
      .on_click((_e, cx) => this.toggleFold(section.id, cx))
      .child(
        h_flex()
          .w(LEFT_W)
          .flex_none()
          .h_full()
          .pl(16)
          .pr(14)
          .gap(10)
          .items_center()
          .child(div().size(26).rounded(8).bg(p.fill(section.tone === "checks" ? "checks" : section.tone, 0.22)).flex().items_center().justify_center().child(section.agent ? programIcon(section.agent, 14, color) : icon(section.icon, 14, color)))
          .child(div().flex_shrink(1).min_w(0).truncate().text_size(14.5).font_semibold().child(section.title))
          .child(div().flex_none().text_size(13).text_color(t.dim).child(String(section.rows.length)))
          .child(div().flex_1().min_w(SUMMARY_MIN_W).truncate().text_size(12.5).text_color(section.agent?.status === "blocked" ? p.hue.warn : t.dim).child(section.summary))
          .when(Boolean(section.agent) && !this.demo, (el) => el.child(pill(p, `go-${section.id}`, null, () => this.goToAgent(section.rows[0]), { iconName: "arrow-right", tooltip: `Go to ${section.title}` })))
          .child(icon(folded ? "chevron-right" : "chevron-down", 14, t.dim)),
      )
      .child(this.trackCell(p, geo, SECTION_H));
  }

  leftMeta(p, row) {
    const { t } = p;
    const pr = row.pr;
    const parts = [div().flex_none().child(prLink(p, `num-${row.key}`, pr.url, `#${pr.number}`, { size: 12, color: t.dim }))];
    if (this.groupBy === "agent") parts.push(div().text_size(11.5).text_color(t.dim).flex_none().child(STAGE_TITLES[row.section] ?? ""));
    else parts.push(this.agentChip(p, row));
    if (pr.stack) parts.push(h_flex().flex_none().gap(4).px(6).h(18).rounded(5).items_center().bg(p.fill("deploy", 0.2)).text_size(11).text_color(p.text("deploy")).child(icon("stack", 10, p.hue.deploy)).child(`Stack · ${pr.stack.layer}/${pr.stack.size}`));
    if (pr.threads?.human) parts.push(h_flex().flex_none().gap(3).px(5).h(18).rounded(5).items_center().bg(mix(p.base, t.foreground, 0.07)).text_size(11).text_color(t.muted).child(icon("comment", 10, t.muted)).child(String(pr.threads.human)));
    const ejected = (pr.trunk?.steps ?? []).filter((step) => step.state === "Failed").length;
    if (ejected) parts.push(h_flex().flex_none().gap(3).px(6).h(18).rounded(5).items_center().bg(p.fill("failed", 0.22)).text_size(11).text_color(p.text("failed")).child(icon("alert", 10, p.hue.failed)).child(`ejected ${ejected}×`));
    return h_flex().gap(8).items_center().min_w(0).children(parts);
  }

  agentChip(p, row) {
    const { t } = p;
    const agent = row.agent;
    const id = `agent-${row.key}`;
    if (!agent) {
      return h_flex()
        .id(id)
        .flex_none()
        .gap(4)
        .px(5)
        .h(18)
        .rounded(5)
        .items_center()
        .text_size(11.5)
        .text_color(t.dim)
        .hover((s) => s.bg(mix(p.base, t.foreground, 0.08)).text_color(t.foreground))
        .tooltip("No agent on this branch. Click to start Claude Code with this PR's context.")
        .on_mouse_down("left", stop)
        .on_click((_e, cx) => {
          cx.stop_propagation();
          this.goToAgent(row);
        })
        .child(icon("sparkles", 10, t.dim))
        .child(row.pr.state === "MERGED" ? "no agent" : "start an agent");
    }
    const working = agent.status === "working";
    const waiting = agent.status === "blocked";
    const name = agentName(agent);
    return h_flex()
      .id(id)
      .flex_shrink(1)
      .min_w(0)
      .gap(5)
      .px(5)
      .h(18)
      .rounded(5)
      .items_center()
      .text_size(11.5)
      .text_color(waiting ? p.hue.warn : working ? t.foreground : t.muted)
      .hover((s) => s.bg(mix(p.base, t.foreground, 0.08)))
      .tooltip(`${name} in ${agent.space_name}: ${waiting ? "waiting for you" : agent.status}. Click to go there.`)
      .on_mouse_down("left", stop)
      .on_click((_e, cx) => {
        cx.stop_propagation();
        this.goToAgent(row);
      })
      .child(programIcon(agent, 11, t.muted))
      .child(div().min_w(0).truncate().when(working, (el) => el.loop("opacity", { from: 0.45, to: 1, period: 1400 })).child(name));
  }

  statusCell(p, row) {
    const { t } = p;
    const status = row.status;
    const color = p.hue[status.tone] ? p.text(status.tone) : t.muted;
    return v_flex()
      .w(STATUS_W)
      .flex_none()
      .items_end()
      .gap(3)
      .child(div().text_size(12.5).font_semibold().text_color(color).truncate().child(status.label))
      .when(Boolean(status.sub) || status.progress != null, (el) =>
        el.child(
          h_flex()
            .gap(6)
            .items_center()
            .when(status.progress != null, (row) => row.child(progressBar(p, status.progress, p.hue[status.tone] ?? t.muted)))
            .when(Boolean(status.sub), (row) => row.child(div().text_size(11.5).text_color(t.dim).truncate().child(status.sub))),
        ),
      );
  }

  rowShell(p, row, height, left, geo) {
    const { t } = p;
    const selected = this.selected === row.key;
    return h_flex()
      .id(`row-${row.key}`)
      .flex_none()
      .h(height)
      .cursor_pointer()
      .when(selected, (el) => el.bg(mix(p.base, t.foreground, 0.07)))
      .when(!selected, (el) => el.hover((s) => s.bg(p.row)))
      .on_click((_e, cx) => this.select(row.key, cx))
      .child(left)
      .child(this.trackCell(p, geo, height, this.rail(p, row, geo, height)));
  }

  prIcon(p, pr, size) {
    if (pr.state === "MERGED") return icon("merged", size, p.hue.merged);
    if (pr.isDraft) return icon("pr-draft", size, p.t.dim);
    return icon("pr", size, p.hue.ready);
  }

  prRow(p, row, geo) {
    const { t } = p;
    const left = h_flex()
      .w(LEFT_W)
      .flex_none()
      .h_full()
      .pl(22)
      .pr(14)
      .gap(10)
      .items_center()
      .child(this.prIcon(p, row.pr, 15))
      .child(v_flex().flex_1().min_w(0).gap(3).child(h_flex().min_w(0).child(prLink(p, `title-${row.key}`, row.pr.url, row.pr.title))).child(this.leftMeta(p, row)))
      .child(this.statusCell(p, row));
    return this.rowShell(p, row, ROW_H, left, geo);
  }

  compactRow(p, row, geo) {
    const { t } = p;
    const left = h_flex()
      .w(LEFT_W)
      .flex_none()
      .h_full()
      .pl(22)
      .pr(14)
      .gap(10)
      .items_center()
      .child(this.prIcon(p, row.pr, 14))
      .child(h_flex().flex_1().min_w(0).child(prLink(p, `title-${row.key}`, row.pr.url, row.pr.title, { size: 12.5, color: t.muted })))
      .child(div().text_size(12).text_color(t.dim).flex_none().child(`#${row.pr.number}`))
      .child(div().w(56).flex_none().flex().justify_end().text_size(12.5).font_semibold().text_color(p.text(row.status.tone in p.hue ? row.status.tone : "dim")).child(row.status.label));
    return this.rowShell(p, row, COMPACT_H, left, geo);
  }

  // ---- the rail: stages behind, the forecast ahead, markers on top

  rail(p, row, geo, height) {
    const { t } = p;
    const top = Math.round((height - BAR_H) / 2);
    const out = [];
    const visible = (start, end) => geo.x(end) > -40 && geo.x(start) < geo.width + 40;
    const first = Math.min(...row.segments.map((segment) => segment.start), row.pr.createdAt);
    const last = row.forecast?.end ?? (row.pr.state === "OPEN" ? geo.now : Math.max(...row.segments.map((segment) => segment.end), row.pr.mergedAt ?? 0));
    const railStart = Math.max(-CLIP_PX, geo.x(first));
    if (row.section !== "shipped") out.push(div().absolute().left(railStart).top(top + 3).w(Math.max(0, Math.min(geo.width, geo.x(last)) - railStart)).h(BAR_H - 6).rounded(6).bg(p.rail));

    row.segments.forEach((segment, index) => {
      if (!visible(segment.start, segment.end)) return;
      out.push(this.segment(p, row, segment, index, geo, top));
    });
    if (row.forecast) row.forecast.parts.forEach((part, index) => out.push(this.forecastPart(p, row, part, index, geo, top)));
    for (const [index, marker] of row.markers.entries()) {
      if (marker.at < geo.start || marker.at > geo.end) continue;
      out.push(this.marker(p, row, marker, index, geo, top));
    }

    const endX = geo.x(last);
    const text = row.forecast ? { text: row.forecast.text, tone: row.forecast.slow ? "slow" : row.forecast.done === "checks" ? "checks" : row.forecast.done === "merge" ? "merge" : "deploy" } : row.action;
    if (text && endX < geo.width - 20) {
      const x = Math.max(endX, geo.nowX) + (row.forecast?.done === "deploy" ? 22 : 10);
      out.push(div().absolute().left(x).top(top).h(BAR_H).flex().items_center().text_size(12.5).font_semibold().text_color(text.tone === "dim" ? t.dim : p.text(text.tone)).whitespace_nowrap().child(text.text));
    }
    if (row.forecast?.done === "deploy") out.push(div().absolute().left(geo.x(row.forecast.end) - 1).top(top + 3).child(icon("globe", 15, p.hue.deploy)));
    return out;
  }

  label(segment, width) {
    const name = segment.label ?? STAGE_NAMES[segment.kind];
    const length = duration(segment.end - segment.start);
    const long = segment.kind === "checks" ? length : `${name} ${length}${segment.live ? " so far" : ""}`;
    if (long.length * CHAR_PX + 16 < width) return long;
    if (length.length * CHAR_PX + 12 < width) return length;
    return null;
  }

  segment(p, row, segment, index, geo, top) {
    const x0 = Math.max(-CLIP_PX, geo.x(segment.start));
    const x1 = Math.min(geo.width + CLIP_PX, geo.x(segment.end));
    const width = Math.max(3, x1 - x0);
    const kind = segment.kind;
    const text = this.label(segment, width);
    const joinsForecast = segment.live && row.forecast;
    const tip = [`${segment.label ?? STAGE_NAMES[kind]}: ${clock(segment.start)} to ${segment.live ? "now" : clock(segment.end)}, ${duration(segment.end - segment.start)}`, this.usual(kind)].filter(Boolean).join("\n");
    return h_flex()
      .id(`seg-${row.key}-${index}`)
      .absolute()
      .left(x0)
      .top(top)
      .w(width)
      .h(BAR_H)
      .when(joinsForecast, (el) => el.rounded_l(6))
      .when(!joinsForecast, (el) => el.rounded(6))
      .bg(p.fill(kind, FILL[kind] ?? 0.3))
      .when(kind === "waiting", (el) => el.border(1).border_color(p.fill("waiting", 0.5)))
      .when(kind === "failed", (el) => el.border(1).border_color(p.fill("failed", 0.65)))
      .items_center()
      .px(7)
      .overflow_hidden()
      .tooltip(tip)
      .when(Boolean(text), (el) => el.child(div().text_size(11.5).text_color(p.text(kind)).whitespace_nowrap().child(text)));
  }

  usual(kind) {
    const est = this.board?.est;
    const map = { checks: "ci", queue: "wait", testing: "test", build: "toDev" };
    return est && map[kind] ? usualText(est[map[kind]]) : null;
  }

  forecastPart(p, row, part, index, geo, top) {
    const { t } = p;
    const x0 = geo.x(part.start);
    const x1 = geo.x(part.end);
    const width = Math.max(4, x1 - x0);
    const kind = part.slow ? "slow" : part.kind;
    const color = p.hue[kind] ?? t.muted;
    const length = duration(part.end - part.start);
    const tip = `${STAGE_NAMES[part.kind] ?? part.kind}: expected ${clock(part.start)} to ${clock(part.end)} (${length})${part.slow ? "\nSlower than 9 in 10 recent runs" : ""}\n${this.usual(part.kind) ?? ""}`.trim();
    if (index === 0) {
      return div()
        .id(`fc-${row.key}-${index}`)
        .absolute()
        .left(x0)
        .top(top)
        .w(width)
        .h(BAR_H)
        .rounded_r(6)
        .overflow_hidden()
        .bg(p.fill(kind, 0.3))
        .tooltip(tip)
        .child(window.paint_path(RECT(), Background.checkerboard(mix(p.base, color, DITHER_MIX), DITHER_PX)).absolute().top(0).left(0).size_full())
        .child(window.paint_path(RECT(), Background.linear_gradient(90, Background.stop(`${p.base}00`, 0), Background.stop(`${p.base}${DITHER_FADE}`, 100))).absolute().top(0).left(0).size_full())
        .when(width > length.length * CHAR_PX + 14, (el) => el.child(div().absolute().left(0).top(0).h_full().flex().items_center().px(7).text_size(11.5).text_color(p.text(kind)).child(length)));
    }
    return div()
      .id(`fc-${row.key}-${index}`)
      .absolute()
      .left(x0 + 1)
      .top(top)
      .w(Math.max(3, width - 2))
      .h(BAR_H)
      .rounded(6)
      .border(1)
      .border_dashed()
      .border_color(mix(p.base, color, 0.85))
      .bg(p.fill(kind, 0.14))
      .tooltip(tip)
      .when(width > length.length * CHAR_PX + 18, (el) => el.flex().items_center().px(6).child(div().text_size(11).text_color(p.text(kind)).child(`+${length}`)));
  }

  marker(p, row, marker, index, geo, top) {
    const { t } = p;
    const x = geo.x(marker.at);
    const look = {
      opened: { name: "dot", color: t.dim, size: 9 },
      queued: { name: "diamond", color: p.hue.queue, size: 11 },
      ejected: { name: "diamond", color: p.hue.failed, size: 11 },
      removed: { name: "diamond", color: t.dim, size: 11 },
      merged: { name: "diamond-fill", color: p.hue.merged, size: 12 },
      live: { name: "dot", color: p.hue.deploy, size: 13 },
    }[marker.kind] ?? { name: "dot", color: t.dim, size: 9 };
    const offset = marker.kind === "opened" ? -12 : 0;
    return div()
      .id(`mk-${row.key}-${index}`)
      .absolute()
      .left(x - look.size / 2 + offset)
      .top(top + (BAR_H - look.size) / 2)
      .size(look.size)
      .tooltip(marker.tip)
      .child(icon(look.name, look.size, look.color));
  }

  // ---- the side panel: where the PR is, what it needs, when it lands, and its agent

  panel(p, row, now) {
    const { t } = p;
    const pr = row.pr;
    const tone = p.hue[row.status.tone] ?? t.muted;
    const agent = row.agent;
    const live = liveAt(pr.deploy);
    const merges = pr.mergedAt ? `Merged ${clock(pr.mergedAt)}` : row.forecast?.mergesAt ? `Merges around ${clock(row.forecast.mergesAt)}, in ${duration(row.forecast.mergesAt - now)}` : null;
    const lands = live ? `Live ${clock(live)}` : row.forecast?.done === "deploy" ? `Live around ${clock(row.forecast.end)}, in ${duration(row.forecast.end - now)}` : null;
    const message = agent ? (this.messages[agent.address] ?? []).at(-1) : null;
    const where = agent ? ({ working: "working", blocked: "waiting for you", done: "finished", idle: "idle" }[agent.status] ?? agent.status) : null;
    return v_flex()
      .id("panel")
      .w(PANEL_W)
      .flex_none()
      .h_full()
      .border_l(1)
      .border_color(p.line)
      .bg(mix(p.base, t.foreground, 0.025))
      .child(
        v_flex()
          .id("panel-scroll")
          .flex_1()
          .min_h(0)
          .overflow_y_scrollbar()
          .p(18)
          .gap(14)
          .child(
            h_flex()
              .gap(8)
              .items_center()
              .child(this.prIcon(p, pr, 15))
              .child(div().flex_1().min_w(0).text_size(13).text_color(t.dim).truncate().child(`#${pr.number} · ${pr.repo}`))
              .child(pill(p, "panel-close", null, (_e, cx) => this.select(row.key, cx), { iconName: "x", tooltip: "Close (Esc)" })),
          )
          .child(div().text_size(16).font_semibold().line_height(1.3).child(pr.title))
          .child(
            v_flex().p(12).gap(4).rounded(10).bg(mix(p.base, tone, 0.14))
              .child(div().text_size(13.5).font_semibold().text_color(mix(tone, t.foreground, 0.15)).child(row.status.label))
              .when(Boolean(row.status.sub), (el) => el.child(div().text_size(12).text_color(t.muted).child(row.status.sub)))
              .when(Boolean(row.action), (el) => el.child(div().text_size(12.5).text_color(p.text(row.action.tone in p.hue ? row.action.tone : "dim")).child(`Next: ${row.action.text}`))),
          )
          .when(Boolean(merges || lands), (el) => el.child(
            v_flex().gap(4).text_size(12.5).text_color(t.muted)
              .when(Boolean(merges), (list) => list.child(h_flex().gap(8).items_center().child(icon("diamond", 12, p.hue.merged)).child(merges)))
              .when(Boolean(lands), (list) => list.child(h_flex().gap(8).items_center().child(icon("globe", 12, p.hue.deploy)).child(lands))),
          ))
          .child(
            h_flex()
              .gap(8)
              .items_center()
              .child(pill(p, "github", "Open on GitHub", () => exec("open", [pr.url]), { primary: true, iconName: "external", tooltip: "o" }))
              .when(!this.demo, (el) => el.child(agent
                ? pill(p, "go-agent", "Go to agent", () => this.goToAgent(row), { iconName: "arrow-right", tooltip: "Enter" })
                : pr.state === "OPEN" ? pill(p, "start-agent", "Start an agent", () => this.goToAgent(row), { iconName: "sparkles", tooltip: "Starts Claude Code with this PR's context (Enter)" }) : div())),
          )
          .when(Boolean(agent), (el) => el.child(
            v_flex().gap(8)
              .child(h_flex().gap(8).items_center()
                .child(programIcon(agent, 14, t.muted))
                .child(div().flex_1().min_w(0).truncate().text_size(13).font_semibold().child(agentName(agent)))
                .child(div().text_size(12).text_color(agent.status === "blocked" ? p.hue.warn : t.dim).child(where)))
              .when(Boolean(message), (card) => card.child(
                v_flex().p(10).gap(4).rounded(10).bg(mix(p.base, t.foreground, 0.06))
                  .child(div().text_size(11.5).text_color(t.dim).child(`${message.who === "user" ? "You" : "Agent"}${message.at ? `, ${duration(Date.now() - message.at)} ago` : ""}`))
                  .child(div().text_size(12.5).line_height(1.45).child(message.text.length > MESSAGE_CHARS ? `${message.text.slice(0, MESSAGE_CHARS)}…` : message.text)),
              )),
          )),
      );
  }
}
