// Dopamine Squirrel's panel under the top bar (cmd-b toggles it, cmd-1/2/3/4 pick a view).
// Views: Running agents (agents.js), Devboxes (devboxes.js), Reviews (reviews.js) and My PRs (my-prs.js). squirrel-topbar
// fetches the PR lists into shared "squirrel.github" every 5 minutes.
import { View, div } from "gpui-kit";
import { h_flex, v_flex } from "gpui-base";
import { agents, panes, terminals, run, theme, shared, setShared, openOverlay, home, hc } from "herdr";
import { VIEW, GITHUB, TRIAGED, ROW, HEADER, COLS, MAX_ROWS, CARD_W, CARD_H, GAP, ago, settings } from "./shared.js";
import { stepSim, drawSim } from "./visualizer.js";
import { readContext, readBackground, readSubagents, pruneContext, linkParents, agentsViews, usageHeight } from "./agents.js";
import { readUsage } from "./usage.js";
import { tableParts } from "./table.js";
import { reviewViews } from "./reviews.js";
import { myPrViews } from "./my-prs.js";
import { devboxViews, DEVBOXES } from "./devboxes.js";

export default class SquirrelPanel extends View {
  init(_props, cx) {
    this.context = {};
    cx.spawn(async (cx) => {
      for (;;) {
        const next = await readContext();
        this.rememberReviewSessions(next.terminals);
        const ids = agents().map((a) => panes().find((p) => p.pane === a.pane)?.terminal).filter(Boolean);
        const all = terminals();
        await pruneContext(new Set(all.filter((x) => x.state === "live").map((x) => x.address)));
        this.linkTries ??= {};
        const known = new Map(all.map((x) => [x.address, x.parent ?? x.labels?.["squirrel.parent"] ?? null]));
        const untagged = agents().map((a) => ({ id: panes().find((p) => p.pane === a.pane)?.terminal, name: (a.title ?? "").replace(/^[^\p{L}\p{N}]+/u, "").trim() }))
          .filter((u) => u.id && !known.get(u.id) && (this.linkTries[u.id] = (this.linkTries[u.id] ?? 0) + 1) <= 6);
        if (untagged.length) await linkParents(untagged, ids.map((id) => ({ id, transcript: next.terminals[id]?.transcript })));
        const bg = await readBackground(ids);
        if (JSON.stringify(bg) !== JSON.stringify(this.background ?? {})) { this.background = bg; cx.notify(); }
        if (JSON.stringify(next) !== JSON.stringify(this.context)) { this.context = next; cx.notify(); }
        // Each Claude terminal's subscription (1, 2… in claudeProfiles order), model and effort, for squirrel-pane-header.
        const norm = (d) => (d ?? "~/.claude").replace(/^~/, home()).replace(/\/$/, "");
        const order = (settings().claudeProfiles ?? []).map((p) => norm(p.configDir));
        const accountOf = {};
        for (const [id, s] of Object.entries(next.terminals)) {
          const i = order.indexOf(norm(s.configDir));
          accountOf[id] = { account: order.length > 1 && i >= 0 ? i + 1 : null, model: s.model, effort: s.effort };
        }
        if (JSON.stringify(accountOf) !== JSON.stringify(shared("squirrel.terminal-claude") ?? {})) setShared("squirrel.terminal-claude", accountOf);
        // Antigravity has no statusline hook, so its model and effort come from its own bottom line
        // ("auto · Gemini 4 Neon · high"), which also follows a /model switch.
        // Codex is the same, with its own line ("GPT-6.3-Astra high · ~/folder"). A screen that doesn't
        // show the line keeps the last reading.
        const gemini = {}, was = shared("squirrel.terminal-gemini") ?? {};
        for (const p of panes().filter((p) => p.terminal && (p.program?.key === "antigravity" || p.program?.key === "codex"))) {
          const r = await hc(["read", p.terminal, "--lines", "0"]).catch(() => null);
          const foot = (r?.stdout ?? "").trimEnd().split("\n").slice(-4).join("\n");
          const m = p.program.key === "codex"
            ? /^\s*(GPT-\S+)\s+(low|medium|high|xhigh|max|ultra)\s*·/m.exec(foot)
            : /·\s*([^·\n]+?)\s*·\s*(low|medium|high|xhigh|max)\s*$/m.exec(foot);
          // A collapsed Codex pane draws no footer, so until one is read the label comes from how it was started.
          const argv = all.find((x) => x.address === p.terminal)?.argv ?? [];
          const flag = argv[argv.findIndex((x) => x === "-m" || x === "--model") + 1];
          const asked = /^gpt-/i.test(flag ?? "") ? { model: flag.replace(/^gpt-/i, "GPT-").replace(/-([a-z])/, (_, c) => " " + c.toUpperCase()),
            effort: /model_reasoning_effort="?(\w+)/.exec(argv.join(" "))?.[1] } : null;
          if (m) gemini[p.terminal] = { model: m[1].replace(/-(?=[A-Za-z])/, " "), effort: m[2] };
          else if (was[p.terminal]) gemini[p.terminal] = was[p.terminal];
          else if (p.program.key === "codex" && asked) gemini[p.terminal] = asked;
        }
        if (JSON.stringify(gemini) !== JSON.stringify(shared("squirrel.terminal-gemini") ?? {})) setShared("squirrel.terminal-gemini", gemini);
        await cx.sleep(10000);
      }
    });
    // Sub-agents each Claude session is running, every 4 seconds (agents.js).
    cx.spawn(async (cx) => {
      for (;;) {
        const byTerm = {};
        for (const a of agents()) {
          const id = panes().find((p) => p.pane === a.pane)?.terminal;
          if (id) byTerm[id] = this.context.terminals?.[id]?.transcript ?? null;
        }
        const next = await readSubagents(byTerm).catch(() => null);
        if (next && JSON.stringify(next) !== JSON.stringify(this.subagents ?? {})) { this.subagents = next; cx.notify(); }
        await cx.sleep(4000);
      }
    });
    // /usage for each Claude subscription, every 3 minutes (usage.js).
    this.usage = {};
    cx.spawn(async (cx) => {
      for (;;) {
        const next = await readUsage().catch(() => null);
        if (next && Object.keys(next).length) { this.usage = next; cx.notify(); }
        await cx.sleep(3 * 60 * 1000);
      }
    });
    this.width = 0;
    cx.spawn(async (cx) => {
      for (;;) {
        await cx.sleep(60);
        const nowMs = Date.now(), dt = Math.min(0.1, (nowMs - (this.vizAt ?? nowMs)) / 1000);
        this.vizAt = nowMs;
        this.sims ??= {};
        // The strip in the tab bar runs in every view; the merged-rows canvases only on My PRs.
        // A scene that throws starts a fresh one instead of ending this loop, which would freeze every strip.
        try {
          if (this.headerViz) this.sims.header = stepSim(this.sims.header, ...this.headerViz, dt);
          if (this.view() === "mine" && (shared(GITHUB)?.merged ?? []).length && this.vizSize)
            for (const key of ["left", "right"]) this.sims[key] = stepSim(this.sims[key], ...this.vizSize[key], dt);
        } catch (e) {
          console.log(`squirrel-panel visualizer: ${e}`);
          this.sims = {};
        }
        const subsLive = this.view() === "agents" && Object.keys(this.subagents ?? {}).length > 0;
        if (this.headerViz || this.view() === "mine" || subsLive) cx.notify();
      }
    });
    this.starting = {};
    this.queueBusy = {};
    this.queueError = {};
    this.queueAdded = {};
    this.confirm = {};
    this.mergedNow = {};
    this.expanded = {};
    this.leaving = {};
    this.undo = [];
    this.undoMine = [];
    this.showTriaged = false;
  }

  view() { const v = shared(VIEW); return v === "reviews" || v === "mine" || v === "devboxes" ? v : "agents"; }

  // Every view sizes the panel to its content.
  fit(view, want) {
    const px = Math.round(want);
    const key = `${view}:${px}`;
    if (key === this.fitted) return;
    this.fitted = key;
    run("layout.resize", { id: "agents-panel", px });
  }

  render() {
    const t = theme();
    const view = this.view();
    // Each tab keeps its own undo list; the button shows only on the tab whose list has something.
    const undo = view === "reviews" ? this.undo : view === "mine" ? this.undoMine : null;
    const gh = shared(GITHUB) ?? {};
    const marks = shared(TRIAGED) ?? {};
    const reviewCount = (gh.prs ?? []).filter((p) => !p.draft && (!marks[p.url] || this.resurfaced(p, marks[p.url]))).length;
    const boxes = shared(DEVBOXES) ?? {};
    const boxesUp = (boxes.boxes ?? []).filter((b) => b.status === "running").length;
    const tab = (id, label) => h_flex().id(`view-${id}`).h(22).px(8).gap(5).items_center().rounded(4).text_size(11.5)
      .bg(view === id ? t.selected : t.chrome).text_color(view === id ? t.foreground : t.muted)
      .hover((s) => s.bg(t.hover)).on_click(() => setShared(VIEW, id)).child(label);

    let columns = null, body;
    if (view === "agents") {
      body = this.agentsView(t);
      // Cards wrap; size the panel to however many rows they take at this width.
      const perRow = Math.max(1, Math.floor((this.width - GAP * 2 + GAP) / (CARD_W + GAP)));
      const rows = Math.max(1, Math.ceil(agents().length / perRow));
      const strip = usageHeight(this.context.accounts ?? {}, this.usage ?? {});

      if (this.width) this.fit("agents", HEADER + strip + (this.cardsHeight ?? GAP * 2 + rows * CARD_H + (rows - 1) * GAP) + 2);
    }
    else {
      const v = view === "devboxes" ? this.devboxesView(t) : view === "reviews" ? this.reviewsView(t, gh) : this.mineView(t, gh);
      columns = v.columns; body = v.body;
      // Up to MAX_ROWS rows show before the list scrolls under the sticky header.
      this.fit(view, HEADER + COLS + Math.min(v.content, MAX_ROWS * ROW) + 6);
    }

    return v_flex().id("root").size_full().bg(t.chrome).border_b(1).border_color(t.border)
      .on_size_change((size, cx) => {
        if (Math.round(size.width) === this.width) return;
        this.width = Math.round(size.width);
        cx?.notify();
      })
      .child(h_flex().flex_none().h(HEADER).px(6).gap(4).items_center().border_b(1).border_color(t.border)
        .child(tab("agents", `Running agents (${agents().length})`))
        .child(tab("devboxes", `Devboxes (${boxesUp})`))
        .child(tab("reviews", `Reviews (${reviewCount})`))
        .child(tab("mine", `My PRs (${(gh.mine ?? []).length})`))
        .child(div().flex_1().min_w(0).h(HEADER - 8).mx(8).relative().rounded(4).overflow_hidden().bg("#00000055")
          .on_size_change((size, cx) => {
            const next = [Math.round(size.width), Math.round(size.height)];
            if (next[0] < 40) { this.headerViz = null; return; }
            if (this.headerViz?.[0] === next[0] && this.headerViz?.[1] === next[1]) return;
            this.headerViz = next;
            cx?.notify();
          })
          .children(this.headerViz ? drawSim(this.sims?.header, t.dim) : []))
        .when(view === "devboxes", (el) => el
          .child(div().text_size(10.5).text_color(t.dim).child(boxes.loading ? "refreshing…" : boxes.at ? `updated ${ago(boxes.at)} ago` : "loading…"))
          .child(div().id("devbox-refresh").h(22).px(6).flex().items_center().rounded(4).text_size(11).text_color(t.muted)
            .hover((s) => s.bg(t.hover).text_color(t.foreground)).on_click(() => run("squirrel-topbar.devbox_refresh")).child("Refresh")))
        .when(view === "reviews" || view === "mine", (el) => el
          .when(Boolean(gh.error), (el) => el.child(div().id("gh-error").max_w(320).truncate().text_size(10.5).text_color(t.ansi1).cursor_pointer().underline()
            .tooltip("Show the full error").on_click(() => openOverlay({ mod: "squirrel-error" })).child(gh.error)))
          .when(Boolean(undo), (el) => el.child(div().id("undo").h(22).px(6).mr(4).flex().items_center().rounded(4).text_size(11)
            .text_color(undo.length ? t.foreground : t.dim).when(undo.length > 0, (el) => el.hover((s) => s.bg(t.hover)))
            .tooltip(undo.length ? `Undo ${undo.at(-1).label} on #${undo.at(-1).number}` : "Nothing to undo yet")
            .on_click((_e, cx) => { undo.pop()?.restore(cx); cx?.notify(); }).child("↶ Undo")))
          .child(div().text_size(10.5).text_color(t.dim).child(gh.loading ? "refreshing…" : gh.at ? `updated ${ago(gh.at)} ago` : "loading…"))
          .child(div().id("gh-refresh").h(22).px(6).flex().items_center().rounded(4).text_size(11).text_color(t.muted)
            .hover((s) => s.bg(t.hover).text_color(t.foreground)).on_click(() => run("squirrel-topbar.gh_refresh")).child("Refresh"))))
      .when(Boolean(columns), (el) => el.child(columns))
      .child(div().id("body").flex_1().min_h(0).overflow_y_scrollbar().child(body));
  }
}

Object.assign(SquirrelPanel.prototype, agentsViews, tableParts, reviewViews, myPrViews, devboxViews);
