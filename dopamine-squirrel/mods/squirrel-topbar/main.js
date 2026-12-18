import { View, div, svg, image } from "gpui-kit";
import { h_flex, ScrollHandle } from "gpui-base";
import { spaces, panes, run, openOverlay, theme, window, shared, setShared, layout, updates, nextCommand, home, hc, exec, appHome, notify, focused } from "herdr";
import { fetchGh, GH_EVERY_MS, myPrsChanged } from "./github.js";
import { caffeinated, setCaffeinated, left } from "./caffeine.js";
import { fetchDevboxes, devboxAction, DEVBOXES_EVERY_MS } from "./devboxes.js";
import { tagReviews } from "./triage-ai.js";
import { glow } from "./glow.js";
import { fitPanes, movePane } from "./fit.js";
import { switchAccount, otherProfile } from "./switch.js";
import { refresh as refreshReminders, addReminder, updateReminder, tickHerdr, parseReminder, readTranscript, LIST as REMINDERS } from "./reminders.js";
import { loadSettings, loadClis, squirrelSettings, CLIS } from "./settings.js";

// Antigravity on the Google AI Ultra plan: the third choice wherever a Claude pane asks which subscription.
const AGY = "agy", GEMINI_MODEL = "gemini-4-neon-high";
const AGY_PROFILE = { name: "Antigravity", configDir: AGY, sub: "Gemini 4 Neon · high", tone: 2 };
const agyBin = () => `${home()}/.local/bin/agy`;
// A new pane always starts on this model and effort. Without the flags Claude starts on whatever
// model was picked last, at the effort last used with it.
const CLAUDE_FLAGS = ["--model", "claude-opus-5-5", "--effort", "high"];
// Codex on the OpenAI plan: offered for a new pane only.
const CODEX = "codex", CODEX_MODEL = "gpt-6.3-astra", CODEX_EFFORT = "high";
const CODEX_PROFILE = { name: "Codex", configDir: CODEX, sub: "GPT-6.3 Astra · high", tone: 3 };

// A WATCH triage mark ({at, watch}) lets a PR back in on new commits, a new comment or a re-request.
function cameBack(p, mark) {
  if (!mark?.watch) return false;
  return Date.parse(p.requestedAt) > mark.at || Date.parse(p.headAt) > mark.at || p.activity.some((a) => Date.parse(a.at) > mark.at);
}

function find(node, id) {
  if (node?.id === id) return node;
  for (const child of node?.children ?? []) {
    const found = find(child, id);
    if (found) return found;
  }
  return null;
}

// A popup from the top bar opens just under it, centred on the pointer and kept inside the window,
// instead of at the pointer (over the bar).
// The env prefix that runs claude on a subscription: none for ~/.claude, Claude's default.
function accountEnv(configDir) {
  const dir = (configDir ?? "~/.claude").replace(/^~/, home()).replace(/\/$/, "");
  return dir === `${home()}/.claude` ? [] : ["env", `CLAUDE_CONFIG_DIR=${dir}`];
}

function belowBar(width) {
  const w = globalThis.window, m = w?.mouse_position?.(), vw = w?.viewport_size?.()?.width;
  if (m?.x == null || !vw) return "pointer";
  return { x: Math.round(Math.max(8, Math.min(m.x - width / 2, vw - width - 8))), y: 46 };
}

export default class SquirrelTopbar extends View {
  init(_props, cx) {
    cx.spawn(async (cx) => { for (;;) { await loadSettings().catch(() => null); await loadClis(); await fetchGh(cx); await cx.sleep(GH_EVERY_MS); } });
    // Tags new team review requests and new commits a few at a time, in parallel (triage-ai.js).
    cx.spawn(async (cx) => { for (;;) { await cx.sleep(15000); await tagReviews().catch(() => null); } });
    cx.spawn(async (cx) => { for (;;) { await fetchDevboxes().catch(() => null); await cx.sleep(DEVBOXES_EVERY_MS); } });
    cx.spawn(async (cx) => { for (;;) { await cx.sleep(60000); if (await myPrsChanged().catch(() => false)) await fetchGh(cx); } });
    // A pick in squirrel-account starts the Claude pane that asked for it (withAccount).
    cx.spawn(async (cx) => {
      for (;;) {
        await cx.sleep(60);
        const pick = shared("squirrel.account-pick");
        if (this.awaiting && pick?.req === this.awaiting.req) {
          const { launch, gemini, codex } = this.awaiting;
          this.awaiting = null;
          if (pick.configDir === AGY) gemini?.(cx); else if (pick.configDir === CODEX) codex?.(cx); else launch(accountEnv(pick.configDir), cx);
        }
      }
    });
    // Reminders: anything that came due while Herdr was closed shows at start, then every 30 seconds (reminders.js).
    cx.spawn(async (cx) => {
      await refreshReminders().catch(() => null);
      for (;;) {
        const due = await tickHerdr().catch(() => []);
        // Also picks up changes made outside Herdr (the background job, or the file edited by hand).
        if (!due.length) await refreshReminders().catch(() => null);
        // 10 minutes. With a timeout of 0 Herdr closes it at once.
        for (const r of due) notify({ title: "Reminder", body: r.task, level: "info", timeout: 600000, action: { name: "squirrel-topbar.reminders_open" } });
        await cx.sleep(30000);
      }
    });
    // squirrel.json edits show up within 30 seconds.
    cx.spawn(async (cx) => { for (;;) { await cx.sleep(30000); await loadSettings(); } });
    // The cup follows caffeinate itself, so it goes empty if the process is killed elsewhere. Only menu picks
    // made after this start count: the last one stays in shared state across restarts.
    this.caffeineAsk = shared("squirrel.caffeine-for")?.at;
    cx.spawn(async (cx) => {
      for (;;) {
        // A click while this check runs wins: its own result is newer.
        const seen = this.cupTurns ?? 0, state = await caffeinated();
        if (seen === (this.cupTurns ?? 0) && (state.on !== this.caffeine || state.until !== this.caffeineUntil)) {
          this.caffeine = state.on; this.caffeineUntil = state.until; cx.notify();
        }
        // A pick from the right-click menu (squirrel-caffeine-menu).
        const want = shared("squirrel.caffeine-for");
        if (want && want.at !== this.caffeineAsk) { this.caffeineAsk = want.at; this.toggleCup(cx, want.off ? false : true, want.seconds); }
        const ends = this.caffeineUntil ? this.caffeineUntil - Date.now() + 1500 : Infinity;
        for (let waited = 0; waited < Math.min(30000, Math.max(500, ends)); waited += 250) {
          await cx.sleep(250);
          if (shared("squirrel.caffeine-for")?.at !== this.caffeineAsk) break;
        }
      }
    });
    cx.spawn(async (cx) => { for (;;) { await cx.sleep(50); cx.notify(); } });
    // cmd-w lands here: closing a pane asks first, so a stray keypress never kills an agent.
    cx.spawn(async () => {
      for (;;) {
        const c = await nextCommand();
        if (c === "gh_refresh" || c?.name === "gh_refresh") fetchGh(cx);
        if (c === "devbox_refresh" || c?.name === "devbox_refresh") fetchDevboxes().catch(() => null);
        if (c === "devbox_stop" || c === "devbox_start") devboxAction(c.slice("devbox_".length)).catch(() => null);
        // From a key or `do`: a centred dialog, since a popup opens at the click.
        if (c === "reopen" || c?.name === "reopen") openOverlay({ mod: "squirrel-reopen", kind: "dialog", width: 460, height: 380 });
        if (c === "fact_check" || c?.name === "fact_check") this.withAccount(null, (env, cx) => this.factCheck(cx, env), (cx) => this.factCheck(cx, null));
        // cmd-t and cmd-shift-d: Claude in a pane below, on the subscription picked, then a shell when it exits.
        if (c === "new_claude" || c?.name === "new_claude")
          this.withAccount(null, (env) => run("pane.split", { direction: "down", argv: ["/bin/sh", "-c", '"$@"; exec "$SHELL" -l', "sh", ...env, "claude", ...CLAUDE_FLAGS] }), () => this.newGemini(), () => this.newCodex());
        for (const v of ["agents", "devboxes", "reviews", "mine"]) {
          if (c === `show_${v}` || c?.name === `show_${v}`) { setShared("squirrel.view", v); run("layout.show", { id: "agents-panel" }); }
        }
        if (c === "caffeine" || c?.name === "caffeine") {
          this.toggleCup(cx);
        }
        if (c === "fit_only" || c?.name === "fit_only") fitPanes("only", cx);
        if (c === "fit_above" || c?.name === "fit_above") fitPanes("above", cx);
        if (c === "fit_even" || c?.name === "fit_even") fitPanes("even", cx);
        if (c === "fit_below" || c?.name === "fit_below") fitPanes("below", cx);
        if (c === "move_up" || c?.name === "move_up") movePane("up", cx);
        if (c === "move_down" || c?.name === "move_down") movePane("down", cx);
        // A click on a pane header's dragon asks first, then moves that pane's conversation (switch.js).
        if (c === "switch_ask" || c?.name === "switch_ask") this.askSwitch();
        if (c === "switch_account" || c?.name === "switch_account") {
          const terminal = this.switchTerminal;
          this.switchTerminal = null;
          cx.spawn(async () => {
            const failed = await switchAccount(terminal, squirrelSettings().claudeProfiles ?? []).catch((e) => ({ why: String(e?.message ?? e) }));
            if (failed) this.switchFailed(failed);
          });
        }
        if (c === "remind" || c?.name === "remind") this.openRemind(cx);
        if (c === "reminders_open" || c?.name === "reminders_open") this.openReminders();
        if (c === "remind_parse" || c?.name === "remind_parse") this.remindParse(cx);
        if (c === "remind_save" || c?.name === "remind_save") {
          const r = shared("squirrel.remind-save");
          if (r) addReminder(r).catch((e) => notify({ title: "Couldn't save the reminder", body: String(e?.message ?? e), level: "error" }));
        }
        if (c === "remind_act" || c?.name === "remind_act") this.remindAct(cx);
        if (c === "close_pane" || c?.name === "close_pane") {
          openOverlay({ mod: "confirm", kind: "dialog", width: 340, height: 150,
            props: { title: "Close this pane?", detail: "Anything running in it stops.", command: { name: "pane.close" } } });
        }
      }
    });
    this.pressed = null;
    this.scroll = ScrollHandle.new();
    this.panels = JSON.parse(localStorage.getItem("panels") ?? "{}");
  }

  // The side panel is remembered per space: switching shows that space's choice
  // (closed if it never had one), and opening or closing it records it.
  syncPanel(space, panel, body, enabled) {
    if (!space || !panel) return;
    const now = panel.hidden ? null : body?.active ?? null;
    if (space.id !== this.space) {
      const first = this.space === undefined;
      this.space = space.id; this.pending = null;
      if (!(first && !(space.id in this.panels))) {
        const stored = this.panels[space.id] ?? null, want = enabled.includes(stored) ? stored : null;
        if (want !== now) {
          this.pending = { want, until: Date.now() + 1000 };
          if (want) { run("layout.select", { stack: "panel-body", child: want }); run("layout.show", { id: "panel" }); }
          else run("layout.hide", { id: "panel" });
          return;
        }
      }
    }
    // Until the restore lands (or something else won), the old state isn't a choice.
    if (this.pending) {
      if (this.pending.want !== now && Date.now() < this.pending.until) return;
      this.pending = null;
    }
    if (this.panels[space.id] === now) return;
    this.panels[space.id] = now;
    localStorage.setItem("panels", JSON.stringify(this.panels));
  }

  // GitHub icon with the count of PRs waiting on me; opens the GitHub view in the agents panel.
  // The list opens under the bell, its right edge lined up with the bell's, from a click or ⌥⌘R. The
  // bell's place is taken from the pointer whenever it passes over it (kept across restarts); before that
  // it's where it sits in this layout: the bar starts 31pt down, under the strip at the top of the window,
  // and the bell's centre is 140pt from the right edge.
  rememberBell(e) {
    if (!e?.local_position || !e.bounds) return;
    const at = { x: e.position.x - e.local_position.x, y: e.position.y - e.local_position.y, width: e.bounds.width, height: e.bounds.height };
    if (JSON.stringify(at) !== JSON.stringify(this.bellAt)) { this.bellAt = at; localStorage.setItem("bellAt", JSON.stringify(at)); }
  }

  openReminders() {
    const W = 520, vw = globalThis.window?.viewport_size?.()?.width ?? 1200;
    this.bellAt ??= JSON.parse(localStorage.getItem("bellAt") ?? "null");
    const b = this.bellAt ?? { x: vw - 160, y: 38, width: 40, height: 26 };
    const x = Math.round(Math.max(8, Math.min(b.x + b.width + 6 - W, vw - W - 8)));
    openOverlay({ mod: "squirrel-reminders", kind: "popup", width: W, height: 460, at: { x, y: Math.round(b.y + b.height + 6) } });
  }

  // Reminders (reminders.js): the count is how many have come due and wait for Start, Snooze or Dismiss.
  bell(t, stop) {
    const due = (shared(REMINDERS) ?? []).filter((r) => r.status === "due").length;
    return h_flex().id("bell").h(26).px(6).gap(4).flex_none().items_center().rounded(6).text_color(due ? t.foreground : t.dim)
      .hover((s) => s.bg(t.hover)).tooltip("Reminders ⌥⌘R · add one ⇧⌘R")
      .on_mouse_move((e) => this.rememberBell(e))
      .on_mouse_down("left", (e, cx) => { this.rememberBell(e); stop(e, cx); })
      .on_click(() => this.openReminders())
      .child(svg("mods/squirrel-topbar/bell.svg").size(15))
      .when(due > 0, (el) => el.child(div().px(5).h(16).flex().items_center().rounded(8).bg(t.blocked).text_color(t.background).text_size(10.5).font_semibold().child(String(due))));
  }

  toggleCup(cx, want = !this.caffeine, seconds = null) {
    const on = want, turn = (this.cupTurns = (this.cupTurns ?? 0) + 1);
    if (on !== Boolean(this.caffeine)) this.cupAnim = { on, at: Date.now() };
    this.caffeine = on;
    this.caffeineUntil = on && seconds ? Date.now() + seconds * 1000 : null;
    cx.spawn(async (cx) => {
      const real = await setCaffeinated(on, seconds);
      if (turn === this.cupTurns) { this.caffeine = real.on; this.caffeineUntil = real.until; }
      cx.notify();
      await cx.sleep(700);
      if (turn === this.cupTurns) this.cupAnim = null;
      cx.notify();
    });
  }

  // The coffee cup: coffee pours in with a hop when turned on, drains when turned off, and steams while on.
  // The bar already redraws every 50 ms, so this is drawn from the clock rather than with native motion.
  cup(t, stop) {
    const on = Boolean(this.caffeine), now = Date.now(), CUP = "#d6a46a", COFFEE = "#6b3d17", CREMA = "#c58b4e";
    const since = this.cupAnim ? (now - this.cupAnim.at) / 1000 : 9;
    const k = Math.min(1, since / (this.cupAnim?.on ? 0.55 : 0.35)), ease = 1 - Math.pow(1 - k, 3);
    const level = this.cupAnim ? (this.cupAnim.on ? ease : 1 - ease) : on ? 1 : 0;
    const hop = this.cupAnim?.on && since < 0.35 ? -Math.sin((since / 0.35) * Math.PI) * 3.5 : 0;
    const X = 4, Y = 3.5 + hop, fill = 5.6 * level;
    const wisps = on && level > 0.8 ? [0, 1, 2].map((i) => {
      const period = 1.5 + i * 0.25, ph = ((now / 1000 + i * 0.53) % period) / period;
      const alpha = Math.sin(ph * Math.PI) * 0.85;
      return svg("mods/squirrel-topbar/steam.svg").absolute().w(5).h(8)
        .left(X + 4.2 + i * 2.6 + Math.sin(ph * 6.3 + i) * 0.9).top(Y + 3 - ph * 7).text_color(t.foreground).opacity(alpha);
    }) : [];
    return div().id("caffeine").size(26).flex_none().relative().rounded(6).hover((s) => s.bg(t.hover))
      .tooltip(on ? (this.caffeineUntil ? `Keeping the Mac awake for ${left(this.caffeineUntil)} more. Click to let it sleep, right-click to change` : "Keeping the Mac awake. Click to let it sleep, right-click for a timer") : "Keep the Mac awake. Right-click for a timer")
      .on_mouse_down("left", stop)
      .on_mouse_down("right", (_e, cx) => { cx.stop_propagation(); openOverlay({ mod: "squirrel-caffeine-menu", kind: "popup", width: 200, height: on ? 214 : 184, props: { on } }); })
      .on_click((_e, cx) => {
        this.toggleCup(cx);
      })
      .when(fill > 0.2, (el) => el.child(div().absolute().left(X + 3.7).top(Y + 14.3 - fill).w(7.6).h(fill).rounded_b(3).bg(COFFEE)
        .child(div().w_full().h(Math.min(1.2, fill)).bg(CREMA))))
      .child(svg("mods/squirrel-topbar/cup-empty.svg").absolute().left(X).top(Y).size(18).text_color(on || level > 0 ? CUP : t.dim))
      .children(wisps)
      .when(on && Boolean(this.caffeineUntil), (el) => el.child(div().absolute().left(-6).top(Y + 15.5).w(38).flex().justify_center()
        .text_size(8.5).line_height("10px").text_color(t.dim).opacity(0.8).child(left(this.caffeineUntil).replace(" ", ""))));
  }

  ghBadge(t, stop) {
    const gh = shared("squirrel.github") ?? {};
    const triaged = shared("squirrel.triaged") ?? {};
    const count = (gh.prs ?? []).filter((p) => !p.draft && (!triaged[p.url] || cameBack(p, triaged[p.url]))).length;
    return h_flex().id("gh-badge").h(26).px(7).gap(5).flex_none().items_center().rounded(6)
      .text_size(12).text_color(gh.error ? t.blocked : count ? t.foreground : t.dim).hover(s => s.bg(t.hover))
      .on_mouse_down("left", stop)
      .on_click(() => {
        setShared("squirrel.view", "reviews");
        run("layout.show", { id: "agents-panel" });
      })
      .child(svg("icons/gh.svg").size(14))
      .when(count > 0, el => el.child(div().px(5).h(16).flex().items_center().rounded(8).bg(t.blocked).text_color(t.background).text_size(10.5).font_semibold().child(String(count))))
      .when(Boolean(gh.error), el => el.child("!"));
  }

  // cmd-shift-r: the add popup, told which Claude conversation you were in, if any, so it can pick
  // out what the reminder refers to.
  async openRemind(cx) {
    const f = focused(), pane = panes().find((p) => p.pane === f?.pane);
    const transcript = pane?.program?.agent && f?.terminal ? await readTranscript(f.terminal) : null;
    openOverlay({ mod: "squirrel-remind", kind: "dialog", width: 560, height: 430, props: { transcript, title: pane?.title ?? null } });
  }

  remindParse(cx) {
    const req = shared("squirrel.remind-req");
    if (!req) return;
    cx.spawn(async () => {
      try { setShared("squirrel.remind-res", { id: req.id, result: await parseReminder(req.text, req.transcript) }); }
      catch (e) { setShared("squirrel.remind-res", { id: req.id, error: String(e?.message ?? e) }); }
    });
  }

  remindAct(cx) {
    const act = shared("squirrel.remind-act");
    if (!act) return;
    setShared("squirrel.remind-act", null);
    const r = (shared(REMINDERS) ?? []).find((x) => x.id === act.id);
    if (!r) return;
    const fail = (e) => notify({ title: "Couldn't update the reminder", body: String(e?.message ?? e), level: "error" });
    if (act.action === "dismiss") updateReminder(r.id, { status: "dismissed", done_at: Date.now() }).catch(fail);
    if (act.action === "delete") updateReminder(r.id, { status: "deleted", done_at: Date.now() }).catch(fail);
    if (act.action === "snooze") updateReminder(r.id, { status: "upcoming", at: act.at, herdr_told: false, mac_told: false }).catch(fail);
    if (act.action === "start") {
      this.withAccount(null, (env, cx) => {
        const text = [r.task, r.context].filter(Boolean).join("\n\n");
        this.claudeWithText(cx, env, ["--model", r.model || "claude-opus-5-5", "--effort", r.effort || "high", "-n", r.task.slice(0, 60)], text);
        updateReminder(r.id, { status: "started", done_at: Date.now() }).catch(fail);
      });
    }
  }

  // Antigravity's CLI on the Google AI Ultra plan. squirrel-panel reads its model for the pane header.
  newGemini() {
    run("pane.split", { direction: "down", argv: ["/bin/sh", "-c", '"$@"; exec "$SHELL" -l', "sh", agyBin(), "--model", GEMINI_MODEL] });
  }

  newCodex() {
    run("pane.split", { direction: "down", argv: ["/bin/sh", "-c", '"$@"; exec "$SHELL" -l', "sh", `${home()}/.local/bin/codex`, "-m", CODEX_MODEL, "-c", `model_reasoning_effort="${CODEX_EFFORT}"`] });
  }

  askSwitch() {
    // Only the pane whose dragon was just clicked, never a guess at which pane was meant.
    const clicked = shared("squirrel.switch-target"), profiles = squirrelSettings().claudeProfiles ?? [];
    this.switchTerminal = clicked && Date.now() - clicked.at < 5000 ? clicked.terminal : null;
    const from = profiles[(shared("squirrel.terminal-claude")?.[this.switchTerminal]?.account ?? 0) - 1];
    const to = from && otherProfile(from.configDir, profiles);
    if (!to) return this.switchFailed({ why: "Couldn't tell which subscription this pane is on." });
    openOverlay({ mod: "confirm", kind: "dialog", width: 380, height: 250, props: {
      title: `Move this conversation to ${to.name}?`,
      detail: `Claude restarts on ${to.name} with the same history, model and effort. If it's in the middle of something, it stops and then carries on. `
        + "The whole conversation is copied to that account. Commands running in the background stop, and anything typed but not sent is lost.",
      command: { name: "squirrel-topbar.switch_account" } } });
  }

  // A dialog, not a notification: those cut the reason off after one line.
  switchFailed({ why, command }) {
    openOverlay({ mod: "squirrel-error", kind: "dialog", width: 560, height: 320, props: { title: "Couldn't move the conversation", why, command } });
  }

  // One click starts the standup: Claude (standupCommand) with the standup skill from the PostHog MCP. A second click focuses that pane.
  // Fact-check: a pane below with Claude (Opus, high effort) and the fact-check request typed into its input,
  // not sent, ending in "Here it is: " so you paste the Slack link or screenshot and press Enter.
  // Herdr can only type into a terminal by pasting, so this borrows the clipboard and puts all of it back after,
  // images included (clipboard.js).
  // Every Claude pane started here asks which subscription first (squirrel-account), unless only one is
  // set up in claudeProfiles. `at` places it under a button; a key or `do` gets a centred dialog.
  // `gemini` and `codex` (optional) launch the Antigravity and Codex versions and add them as the last choices, when installed.
  withAccount(at, launch, gemini, codex) {
    const claudes = (squirrelSettings().claudeProfiles ?? []).filter((p) => p.configDir);
    const profiles = [...claudes, ...(gemini && shared(CLIS)?.agy ? [AGY_PROFILE] : []), ...(codex && shared(CLIS)?.codex ? [CODEX_PROFILE] : [])];
    const req = `${Date.now()}-${Math.random()}`;
    this.awaiting = { req, launch, gemini, codex };
    if (profiles.length < 2) return setShared("squirrel.account-pick", { req, configDir: profiles[0]?.configDir, at: Date.now() });
    openOverlay({ mod: "squirrel-account", kind: at ? "popup" : "dialog", width: profiles.length > 3 ? 740 : profiles.length > 2 ? 560 : 400, height: 188, ...(at ? { at } : {}), props: { req, profiles } });
  }

  factCheck(cx, env = []) {
    const template = "Fact-check this before I send it. Verify each claim against the code, docs, PRs or data you can reach "
      + "(read Slack links with the Slack tools). Tell me plainly if I'm wrong, overstating, missing context, or about to look "
      + "like a retard. Verdict first, then corrected wording ready to paste into Slack: Slack formatting (*bold*, _italic_, "
      + "`code`, bullets) is fine, but no blockquote bars or other terminal-only gutter characters. Do every check yourself: open and read each "
      + "source directly, and never hand reading or checking to a subagent or another model. Only state what you read yourself, with its link "
      + "and the line you relied on; if you couldn't check something, say so. Think it through before you answer, and re-read the source before "
      + "you take anything back. Be clear, concise and direct. Here it is: ";
    // env null: Antigravity, which has no flag to turn sub-agents off or name the session.
    if (!env) this.claudeWithText(cx, [], ["--model", GEMINI_MODEL], template, agyBin(), "Fact check");
    else this.claudeWithText(cx, env, ["--model", "claude-opus-5-5", "--effort", "high", "--disallowed-tools", "Agent,Workflow", "-n", "Fact check"], template);
  }

  // Claude in a pane below with `text` typed into its input, not sent. Herdr can only type by pasting,
  // so this borrows the clipboard and puts all of it back after, images included (clipboard.js).
  claudeWithText(cx, env, flags, text, program = "claude", name = null) {
    const checkout = squirrelSettings().posthogCheckout.replace(/^~/, home());
    const clip = (mode) => exec("/bin/sh", ["-c", 'osascript -l JavaScript "$1" "$2" "${TMPDIR:-/tmp}/squirrel-clipboard" 2>/dev/null',
      "sh", `${appHome()}/mods/squirrel-topbar/clipboard.js`, mode]).catch(() => null);
    const before = new Set(panes().map((p) => p.pane));
    run("pane.split", { direction: "down", argv: ["/bin/sh", "-c", 'cd "$1" 2>/dev/null || cd; shift; exec "$@"', "sh", checkout, ...env, program, ...flags] });
    cx.spawn(async (cx) => {
      let pane = null;
      for (let i = 0; i < 50 && !pane; i++) { pane = panes().find((p) => !before.has(p.pane)); if (!pane) await cx.sleep(100); }
      if (!pane?.terminal) return;
      if (name) setShared("squirrel.pane-names", { ...(shared("squirrel.pane-names") ?? {}), [pane.pane]: name });
      // Wait for the agent's input box before pasting.
      for (let i = 0; i < 40; i++) {
        const r = await hc(["read", pane.terminal, "--lines", "0"]).catch(() => null);
        if (/auto mode|shift\+tab|\? for shortcuts|❯/.test(r?.stdout ?? "")) break;
        await cx.sleep(250);
      }
      await clip("save");
      await exec("/bin/sh", ["-c", 'printf "%s" "$1" | pbcopy', "sh", text]).catch(() => null);
      run("pane.focus", { pane: pane.pane });
      run("terminal.paste");
      await cx.sleep(400);
      await clip("restore");
    });
  }

  standup(cx) {
    const existing = panes().find((p) => p.pane === shared("squirrel.standup-pane"));
    if (existing) { run("tab.select", { id: existing.tab }); run("pane.focus", { pane: existing.pane }); return; }
    if (this.standupStarting) return;
    this.withAccount(belowBar(560), (env, cx) => this.startStandup(cx, env), (cx) => this.startStandup(cx, null));
  }

  // standupCommand's own CLAUDE_CONFIG_DIR gives way to the subscription picked; its flags stay.
  startStandup(cx, env) {
    this.standupStarting = true;
    cx.notify();
    const before = new Set(panes().map((p) => p.pane));
    const { standupCommand, standupSkill } = squirrelSettings();
    const command = standupCommand.map((a) => a.replace(/~/g, home())).filter((a) => !a.startsWith("CLAUDE_CONFIG_DIR="));
    const ask = `Load my ${standupSkill} skill from the PostHog MCP (learn project:${standupSkill}) and draft today's standup.`;
    // env null: Antigravity, which takes its first prompt through -i.
    const argv = !env ? [agyBin(), "--model", GEMINI_MODEL, "-i", ask]
      : [...env, ...(command[0] === "env" && !command[1]?.includes("=") ? command.slice(1) : command), ask];
    run("pane.split", { direction: "down", argv });
    cx.spawn(async (cx) => {
      for (let i = 0; i < 50; i++) {
        const added = panes().find((p) => !before.has(p.pane));
        if (added) {
          setShared("squirrel.standup-pane", added.pane);
          setShared("squirrel.pane-names", { ...(shared("squirrel.pane-names") ?? {}), [added.pane]: "Standup" });
          break;
        }
        await cx.sleep(100);
      }
      this.standupStarting = false;
      cx.notify();
    });
  }

  render() {
    const t = theme();
    const space = spaces().find(p => p.active);
    const shown = space?.tabs ?? [];
    const active = shown.findIndex(tab => tab.active);
    const selected = shown[active]?.id;
    if (selected !== this.selected || active !== this.selectedIndex) {
      this.selected = selected;
      this.selectedIndex = active;
      if (active >= 0) this.scroll.scroll_to_item(active);
    }
    const stop = (_e, cx) => cx.stop_propagation();
    const button = (id, label, action) => div().id(id).size(26).flex_none().flex().items_center().justify_center().rounded(6).text_color(t.dim).hover(s => s.bg(t.hover).text_color(t.foreground))
      .on_mouse_down("left", stop).on_click(action).child(label);
    const item = (c, i) => {
      const program = panes().find(p => p.tab === c.id && p.program?.agent)?.program ?? panes().find(p => p.tab === c.id)?.program;
      // An unnamed tab takes the live title of its focused pane, else its first agent's (Claude Code sets it to the session topic).
      const tabPanes = panes().filter(p => p.tab === c.id && p.terminal);
      const lead = tabPanes.find(p => p.focused) ?? tabPanes.find(p => p.program?.agent) ?? tabPanes[0];
      const live = (lead?.title ?? "").replace(/^[^\p{L}\p{N}]+/u, "").trim();
      const name = c.named ? c.name : live || program?.name || "Terminal";
      return h_flex().id(`tab-${c.id}`).h(29).px(10).gap(7).rounded(7).items_center().flex_none().text_size(12.8)
        // A rename or status dot on this or an earlier tab can push the active one out.
        .when(i <= active, el => el.on_size_change((_size, cx) => { this.scroll.scroll_to_item(active); cx.notify(); }))
        .border(1).border_color(c.active ? t.border : t.chrome).bg(c.active ? t.raised : t.chrome).text_color(c.active ? t.foreground : t.muted)
        .hover(s => s.bg(t.hover))
        .on_mouse_down("left", (e, cx) => { cx.stop_propagation(); this.pressed = i; if (e.click_count === 2) run("tab.rename", { id: c.id }); })
        .on_mouse_up("left", () => {
          const from = this.pressed; this.pressed = null;
          if (from !== null && from !== i) run("tab.move", { id: shown[from].id, index: space.tabs.findIndex(x => x.id === c.id) + 1 });
          else run("tab.select", { id: c.id });
        })
        .on_mouse_down("right", (_e, cx) => { cx.stop_propagation(); openOverlay({ mod: "menu", kind: "popup", width: 200, props: { tab: "tab", target: { id: c.id, space: space.id } } }); })
        .when(Boolean(program?.icon), el => el.child(program.tint ? svg(program.icon).size(14).text_color(t.muted) : image(program.icon).size(14)))
        .child(div().max_w(260).truncate().child(c.zoomed ? `${name} Z` : name))
        .when(c.status === "working", el => el.child(svg("mods/workspace-chrome/spinner.svg").size(12).flex_none().text_color(t.working).spin(900)))
        .when(c.status === "blocked" || c.status === "done", el => el.child(div().size(6).rounded(3).bg(t[c.status])))
        .when(c.active, el => el.child(div().id(`close-${c.id}`).text_color(t.dim).on_mouse_down("left", stop).on_click((_e, cx) => { cx.stop_propagation(); run("tab.close", { id: c.id }); }).child(svg("mods/pane/close.svg").size(12))));
    };
    // The window buttons sit in squirrel-topbar above this row, so no room is kept for them here.
    const root = layout(), w = window();
    // This is the window's top row, so it clears the macOS window buttons.
    const lights = w?.platform === "macos" && w.titlebar === "none" && !w.fullscreen && Boolean(root?.traffic_lights);
    const panel = find(root, "panel"), body = find(root, "panel-body");
    const enabled = shared("workspace.panels") ?? ["files", "changes"];
    this.syncPanel(space, panel, body, enabled);
    const panelButton = (id, label, icon) => {
      const on = panel && !panel.hidden && body?.active === id;
      return h_flex().id(`panel-${id}`).h(26).px(8).gap(5).flex_none().items_center().rounded(6)
        .text_size(12).bg(on ? t.selected : "#00000000").text_color(on ? t.foreground : t.muted)
        .hover(s => s.bg(t.hover)).on_mouse_down("left", stop)
        .on_click(() => {
          if (on) run("layout.hide", { id: "panel" });
          else { run("layout.select", { stack: "panel-body", child: id }); run("layout.show", { id: "panel" }); }
        }).child(svg(icon).size(14)).child(label);
    };
    return h_flex().size_full().min_w(0).px(10).when(Boolean(lights), el => el.pl(80)).gap(3).items_center().bg(t.chrome).border_b(1).border_color(t.border).relative()
      .on_size_change((size, cx) => { if (Math.round(size.width) !== this.barWidth) { this.barWidth = Math.round(size.width); cx.notify(); } })
      .child(glow(this.barWidth ?? 1200, 40))
      .on_mouse_up("left", () => { this.pressed = null; })
      .on_scroll_wheel(e => { if (Math.abs(e.delta.y) >= 1) run(e.delta.y > 0 ? "tab.prev" : "tab.next"); })
      .child(h_flex().id("tab-scroll").flex_1().min_w(0).h_full().items_center().gap(3).overflow_x_scrollbar().track_scroll(this.scroll)
        .on_size_change((_size, cx) => { if (active >= 0) { this.scroll.scroll_to_item(active); cx.notify(); } })
        .children(shown.length > 1 ? shown.map(item) : []))
      .when(enabled.includes("files"), el => el.child(panelButton("files", "Files", "mods/files/file.svg")))
      .when(enabled.includes("changes"), el => el.child(panelButton("changes", "Changes", "mods/changes/changes.svg")))
      .child(this.cup(t, stop))
      .child(this.ghBadge(t, stop))
      .child(div().id("fact-check").size(26).flex_none().flex().items_center().justify_center().rounded(6).text_color(t.ansi5)
        .hover(s => s.bg(t.hover)).tooltip("Fact-check something before you say it").on_mouse_down("left", stop).on_click(() => this.withAccount(belowBar(560), (env, cx) => this.factCheck(cx, env), (cx) => this.factCheck(cx, null)))
        .child(image("mods/squirrel-topbar/slack-logo.svg").size(15)))
      .child(div().id("standup").size(26).flex_none().flex().items_center().justify_center().rounded(6).text_color(t.ansi3)
        .hover(s => s.bg(t.hover)).tooltip("Start today's standup").on_mouse_down("left", stop).on_click((_e, cx) => this.standup(cx))
        .child(this.standupStarting ? svg("mods/workspace-chrome/spinner.svg").size(14).spin(900) : svg("mods/squirrel-topbar/megaphone.svg").size(15)))
      .child(this.bell(t, stop))
      .child(button("reopen", svg("mods/workspace-chrome/clock.svg").size(15), () => openOverlay({ mod: "squirrel-reopen", kind: "popup", width: 460, height: 380, at: belowBar(460) })).tooltip("Reopen a closed Claude pane"))
      .child(button("search", svg("mods/workspace-chrome/search.svg").size(15), () => run("mod.open", { name: "picker" })))
      .child(button("machine", svg("mods/workspace-chrome/server.svg").size(15), () => run("mod.open", { name: "machine-add" })))
      .child(button("settings", svg("mods/workspace-chrome/settings.svg").size(15), () => run("app.settings"))
        .when(Boolean(updates().app.ready), el => el.relative().child(div().absolute().top(4).right(4).size(6).rounded_full().bg(t.accent))))
      .when(w?.buttons, el => el.child(button("minimize", w.platform === "windows" ? svg("mods/squirrel-topbar/win-min.svg").size(16) : "−", () => run("window.minimize")))
        .child(button("maximize", w.platform === "windows" ? svg(`mods/squirrel-topbar/${w.maximized ? "win-restore" : "win-max"}.svg`).size(16) : "□", () => run("window.maximize")))
        .child(button("close-window", w.platform === "windows" ? svg("mods/squirrel-topbar/win-close.svg").size(16) : svg("mods/pane/close.svg").size(13), () => run("window.close"))));
  }
}
