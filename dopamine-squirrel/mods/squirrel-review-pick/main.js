// Picks how hard a new review goes and on which subscription: Grill or Soft, times each claudeProfiles entry,
// numbered 1, 2…; a click works too, Enter for the last one used. squirrel-panel opens it from the Reviews CC
// button and waits for the pick in shared "squirrel.review-pick"; the pick also sets off squirrel-review-fx.
import { View, div } from "gpui-kit";
import { h_flex, v_flex } from "gpui-base";
import { props, closeOverlay, theme, shared, setShared, openOverlay } from "herdr";

const PICK = "squirrel.review-pick", LAST = "squirrel.review-last";
const MODES = [
  { mode: "grill", name: "GRILL", icon: "💣", mid: "#fb923c", light: "#fed7aa", deep: "#2a0d05" },
  { mode: "soft", name: "SOFT", icon: "🐑", mid: "#7dd3fc", light: "#e0f2fe", deep: "#082032" },
];
// The same account colours as squirrel-account.
const ACCOUNT = ["#4ade80", "#c084fc", "#60a5fa"];
const hexByte = (v) => Math.round(Math.max(0, Math.min(1, v)) * 255).toString(16).padStart(2, "0");

export default class SquirrelReviewPick extends View {
  init(_props, cx) {
    const p = props() ?? {};
    this.req = p.req;
    const profiles = (p.profiles ?? []).filter((x) => x.configDir);
    const accounts = profiles.length ? profiles.map((x, i) => ({ ...x, i })) : [{ name: null, configDir: null, i: 0 }];
    this.options = MODES.flatMap((m) => accounts.map((a) => ({ ...m, account: a })));
    this.cols = accounts.length;
    const last = shared(LAST), at = this.options.findIndex((o) => `${o.mode}|${o.account.configDir}` === last || (o.mode === last && o.account.i === 0));
    this.last = at >= 0 ? at : 0;
    this.handle = cx.focus_handle();
    this.handle.focus();
    cx.timer.after(150, () => this.handle.focus());
    cx.spawn(async (cx) => { for (;;) { await cx.sleep(50); cx.notify(); } });
  }

  choose(i) {
    const o = this.options[i];
    if (!o || this.done) return;
    this.done = true;
    setShared(LAST, `${o.mode}|${o.account.configDir}`);
    setShared(PICK, { req: this.req, mode: o.mode, configDir: o.account.configDir, at: Date.now() });
    openOverlay({ mod: "squirrel-review-fx", kind: "window", frame: "none", width: 1, height: 1, at: { x: 0, y: 0 }, props: { mode: o.mode } });
    closeOverlay(props().overlay);
  }

  cancel() {
    if (this.done) return;
    this.done = true;
    setShared(PICK, { req: this.req, mode: null, at: Date.now() });
    closeOverlay(props().overlay);
  }

  render() {
    const t = theme(), ms = Date.now();
    const tile = (o, i) => {
      const glow = 0.45 + 0.35 * Math.sin(ms / 260 + i * 2), tone = ACCOUNT[(o.account.tone ?? o.account.i) % ACCOUNT.length];
      return v_flex().id(`review-mode-${i}`).flex_1().h(96).p(10).gap(4).rounded(10).cursor_pointer()
        .bg(o.deep).border(2).border_color(o.mid + hexByte(i === this.last ? glow : glow * 0.45))
        .hover((s) => s.border_color(o.light))
        .on_click(() => this.choose(i))
        .child(h_flex().items_center().gap(8)
          .child(div().size(26).flex_none().flex().items_center().justify_center().rounded(6).bg(o.mid).text_color(o.deep)
            .text_size(15).font_black().child(String(i + 1)))
          .child(div().text_size(19).child(o.icon))
          .child(div().flex_1())
          .when(i === this.last, (el) => el.child(div().text_size(10.5).text_color(o.light + "aa").child("↵ last"))))
        .child(h_flex().items_baseline().gap(8)
          .child(div().text_size(19).font_black().text_color(o.light).child(o.name))
          .when(o.account.name != null, (el) => el.child(div().text_size(13).font_semibold().text_color(tone).child(o.account.name))));
    };
    const rows = MODES.map((_, r) => h_flex().gap(10).children(this.options.slice(r * this.cols, (r + 1) * this.cols).map((o, j) => tile(o, r * this.cols + j))));
    return v_flex().id("squirrel-review-pick").track_focus(this.handle).w_full().p(12).gap(10).bg(t.popover)
      .on_key_down((e, cx) => {
        cx.stop_propagation();
        if (e.key === "escape") return this.cancel();
        if (e.key === "enter") return this.choose(this.last);
        const n = Number(e.key);
        if (n >= 1 && n <= this.options.length) this.choose(n - 1);
      })
      .child(h_flex().items_center().child(div().flex_1().text_size(12.5).font_semibold().text_color(t.foreground).child("Which review?"))
        .child(div().text_size(11).text_color(t.dim).child(`${this.options.map((_, i) => i + 1).join(" / ")} · ↵ last · esc`)))
      .children(rows);
  }
}
