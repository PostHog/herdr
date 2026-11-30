// Your own to-do list for each agent: what you still have to do in that conversation.
// The lists live in Herdr's shared state (`agent-todos`), keyed by terminal, so the
// space-tree sidebar can show which agents still have something open.

import { View, div, svg } from "gpui-kit";
import { v_flex, h_flex, InputState, Input } from "gpui-base";
import { theme, shared, setShared, focused, agents, terminals, run, props, hc, readTextFile, appHome } from "herdr";

const KEY = "agent-todos";
// resume-agents keeps each terminal's Claude session on this label; a list follows its
// session to the new terminal after a restart.
const SESSION_LABEL = "resume-agents.claude.session";
const REHOME_MS = 5000;
const BUTTON_MS = 500;
const ICON = (name) => `mods/workspace-chrome/${name}.svg`;

const lists = () => shared(KEY) ?? {};

// Whether a block shows: Herdr keeps that in layouts/.state/<layout>.json, while layout()
// still has the file's `hidden`.
async function shown(id) {
  const name = shared("layout");
  if (!name) return null;
  const text = await readTextFile(`${appHome()}/layouts/.state/${name}.json`).catch(() => null);
  try {
    const hidden = JSON.parse(text ?? "{}").nodes?.[id]?.hidden;
    return hidden == null ? null : !hidden;
  } catch {
    return null;
  }
}

export function agentName(agent) {
  const tab = /^\d+$/.test(agent.tab_name ?? "") ? null : agent.tab_name;
  return (agent.pane_name || tab || agent.title || agent.program?.name || "agent").replace(/^[^\p{L}\p{N}#@]+/u, "");
}

const sessionOf = (address) => terminals().find((k) => k.address === address)?.labels?.[SESSION_LABEL] ?? null;
const openCount = (list) => (list?.items ?? []).filter((item) => !item.done).length;

export default class AgentTodos extends View {
  init(_props, cx) {
    // The tab bar's To-do button, in its own block: it shows and hides the panel.
    this.button = Boolean(props()?.button);
    if (this.button) {
      this.on = false;
      cx.timer.every(BUTTON_MS, (cx) => cx.spawn(async (cx) => {
        const on = Boolean(await shown("todos"));
        if (on !== this.on) { this.on = on; cx.notify(); }
      }));
      return;
    }
    this.current = null;
    this.hovered = null;
    this.input = InputState.new({ value: "", placeholder: "Add a to-do" });
    this.input.on("submit", (_e, cx) => {
      this.add(this.input.value());
      this.input.set_value("");
      cx.notify();
    });
    cx.timer.every(REHOME_MS, () => this.rehome());
    this.rehome();
  }

  // The agent the lists are about: the focused terminal when it's an agent, else the last one.
  agent() {
    const list = agents();
    const at = focused()?.terminal;
    if (at && list.some((a) => a.address === at)) this.current = at;
    return list.find((a) => a.address === this.current) ?? null;
  }

  update(address, change) {
    const all = lists();
    const agent = agents().find((a) => a.address === address);
    const list = all[address] ?? { items: [] };
    const next = { ...list, name: agent ? agentName(agent) : list.name, session: sessionOf(address) ?? list.session ?? null, items: change(list.items) };
    const { [address]: _old, ...rest } = all;
    setShared(KEY, next.items.length ? { ...rest, [address]: next } : rest);
  }

  add(text) {
    const value = text.trim();
    if (!value || !this.current) return;
    this.update(this.current, (items) => [...items, { id: `${Date.now().toString(36)}${Math.random().toString(36).slice(2, 6)}`, text: value, done: false, at: Date.now() }]);
  }

  toggle(address, id) {
    this.update(address, (items) => items.map((item) => (item.id === id ? { ...item, done: !item.done, doneAt: item.done ? null : Date.now() } : item)));
  }

  // Types the to-do into the agent and presses Enter (hc send waits while you're typing there).
  send(address, item) {
    hc(["send", address, item.text]).catch(() => null);
    this.update(address, (items) => items.map((other) => (other.id === item.id ? { ...other, sentAt: Date.now() } : other)));
  }

  remove(address, id) {
    this.update(address, (items) => items.filter((item) => item.id !== id));
  }

  clearDone(address) {
    this.update(address, (items) => items.filter((item) => !item.done));
  }

  // A terminal that's gone hands its list to the live one resuming the same Claude session.
  rehome() {
    const all = lists();
    const live = new Set(terminals().filter((k) => k.state === "live").map((k) => k.address));
    const bySession = new Map(terminals().filter((k) => live.has(k.address) && k.labels?.[SESSION_LABEL]).map((k) => [k.labels[SESSION_LABEL], k.address]));
    let changed = false;
    const next = {};
    for (const [address, list] of Object.entries(all)) {
      const home = live.has(address) ? address : bySession.get(list.session) ?? address;
      if (home !== address) changed = true;
      next[home] = next[home] ? { ...next[home], items: [...next[home].items, ...list.items] } : list;
    }
    if (changed) setShared(KEY, next);
  }

  goTo(agent) {
    run("space.select", { id: agent.space });
    run("tab.select", { id: agent.tab });
    run("pane.focus", { terminal: agent.address });
  }

  renderButton(t) {
    const on = this.on;
    const open = Object.values(lists()).reduce((sum, list) => sum + openCount(list), 0);
    return h_flex().size_full().pr(10).items_center().justify_end().bg(t.chrome).border_b(1).border_color(t.border)
      .child(h_flex().id("todos-toggle").h(26).px(8).gap(5).flex_none().items_center().rounded(6).text_size(12)
        .bg(on ? t.selected : t.chrome).text_color(on ? t.foreground : t.muted)
        .hover((s) => s.bg(t.hover))
        .on_mouse_down("left", (_e, cx) => cx.stop_propagation())
        .tooltip(`${on ? "Hide" : "Show"} your to-dos (⌘⇧O)`)
        .on_click(() => run("layout.toggle", { id: "todos" }))
        .child(svg(ICON("circle-check")).size(14))
        .child("To-do")
        .when(open > 0, (el) => el.child(div().text_color(t.accent).child(String(open)))));
  }

  render() {
    const t = theme();
    if (this.button) return this.renderButton(t);
    const agent = this.agent();
    const all = lists();
    const list = agent ? all[agent.address] : null;
    const items = list?.items ?? [];
    const open = items.filter((item) => !item.done);
    const done = items.filter((item) => item.done);
    const live = agents();
    const others = Object.entries(all)
      .filter(([address, other]) => address !== agent?.address && openCount(other) > 0)
      .map(([address, other]) => ({ address, list: other, agent: live.find((a) => a.address === address) ?? null }))
      .sort((a, b) => Boolean(b.agent) - Boolean(a.agent) || openCount(b.list) - openCount(a.list));

    return v_flex().size_full().min_h(0).bg(t.background).rounded(10).border_1().border_color(t.border).overflow_hidden().text_size(13)
      .child(h_flex().h(42).flex_none().px(14).gap(8).items_center().border_b(1).border_color(t.border)
        .child(div().flex_none().font_semibold().child("To-do"))
        .when(open.length > 0, (el) => el.child(div().flex_none().px(6).h(18).flex().items_center().rounded(5).border_1().border_color(t.border).text_size(11).text_color(t.muted).child(`${open.length} open`)))
        .child(div().flex_1())
        .child(div().id("todos-hide").flex_none().size(24).flex().items_center().justify_center().rounded(6).text_color(t.dim)
          .hover((s) => s.bg(t.hover).text_color(t.foreground)).tooltip("Hide (⌘⇧O)")
          .on_click(() => run("layout.hide", { id: "todos" }))
          .child(svg(ICON("x")).size(13))))
      .child(v_flex().id("todos-scroll").flex_1().min_h(0).overflow_y_scrollbar().px(12).pt(12).pb(16).gap(2)
        .child(!agent
          ? div().px(2).text_size(12.5).text_color(t.muted).child("Click into an agent to see its to-dos.")
          : v_flex().gap(2)
            .child(h_flex().px(2).pb(8).gap(6).items_center().min_w(0)
              .child(div().flex_1().min_w(0).truncate().text_size(12).text_color(t.muted).child(agentName(agent))))
            .child(Input.new(this.input).h(32).px(10).mb(8).rounded(8).border_1().border_color(t.input).bg(t.raised).text_size(12.5).text_color(t.foreground))
            .children(items.map((item) => this.row(t, agent.address, item)))
            .when(items.length === 0, (el) => el.child(div().px(2).pt(4).text_size(12.5).text_color(t.dim).child("Nothing to do here yet. Type above and press Enter.")))
            .when(done.length > 0, (el) => el.child(h_flex().pt(6).child(div().id("todos-clear").px(4).py(2).rounded(5).text_size(11.5).text_color(t.dim)
              .hover((s) => s.bg(t.hover).text_color(t.foreground)).tooltip("Delete the ticked ones")
              .on_click(() => this.clearDone(agent.address))
              .child(`Clear ${done.length} done`)))))
        .when(others.length > 0, (el) => el
          .child(div().mt(18).mb(4).px(2).text_size(11.5).text_color(t.dim).child("Other agents"))
          .children(others.map(({ address, list: other, agent: elsewhere }) =>
            h_flex().id(`todos-agent-${address}`).h(28).px(6).gap(8).items_center().rounded(7)
              .when(Boolean(elsewhere), (row) => row.cursor_pointer().hover((s) => s.bg(t.hover)).on_click(() => this.goTo(elsewhere)))
              .child(svg(ICON("circle-check")).size(12).flex_none().text_color(t.accent))
              .child(div().flex_1().min_w(0).truncate().text_size(12.5).text_color(elsewhere ? t.foreground : t.dim).child(elsewhere ? agentName(elsewhere) : `${other.name ?? address} (closed)`))
              .child(div().flex_none().text_size(12).text_color(t.muted).child(String(openCount(other))))))));
  }

  row(t, address, item) {
    const id = `todo-${item.id}`;
    const hovered = this.hovered === id;
    return h_flex().id(id).min_h(30).px(2).gap(9).items_center().rounded(7)
      .hover((s) => s.bg(t.hover))
      .on_hover((over, cx) => {
        if (over) this.hovered = id;
        else if (this.hovered === id) this.hovered = null;
        cx.notify();
      })
      .child(div().id(`${id}-tick`).size(16).flex_none().flex().items_center().justify_center().rounded(8).cursor_pointer()
        .when(item.done, (el) => el.bg(t.accent).text_color(t.background).child(svg(ICON("check")).size(10)))
        .when(!item.done, (el) => el.border_1().border_color(t.accent).hover((s) => s.bg(t.selected)))
        .tooltip(item.done ? "Not done" : "Done")
        .on_click(() => this.toggle(address, item.id)))
      .child(div().flex_1().min_w(0).py(5).line_height(1.35).text_size(13)
        .when(item.done, (el) => el.line_through().text_color(t.dim))
        .child(item.text))
      .when(Boolean(item.sentAt) && !hovered, (el) => el.child(div().flex_none().text_size(11).text_color(t.dim).child("sent")))
      .when(hovered, (el) => el
        .when(!item.done, (row) => row.child(this.iconButton(t, `${id}-send`, svg(`mods/agent-todos/icons/send.svg`).size(12), "Send to this agent", () => this.send(address, item))))
        .child(this.iconButton(t, `${id}-x`, svg(ICON("x")).size(11), "Delete", () => this.remove(address, item.id))));
  }

  iconButton(t, id, glyph, tip, go) {
    return div().id(id).flex_none().size(22).flex().items_center().justify_center().rounded(6).text_color(t.dim)
      .hover((s) => s.bg(t.selected).text_color(t.foreground)).tooltip(tip)
      .on_click((_e, cx) => { cx.stop_propagation(); go(); })
      .child(glyph);
  }
}
