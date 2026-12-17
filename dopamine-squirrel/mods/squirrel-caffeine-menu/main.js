// Right-click on the coffee cup: keep the Mac awake for a set time. Writes the pick to shared
// "squirrel.caffeine-for"; squirrel-topbar starts caffeinate with it. 1-5 or a click, Esc closes.
import { View, div } from "gpui-kit";
import { v_flex, h_flex } from "gpui-base";
import { props, closeOverlay, theme, setShared } from "herdr";

const CHOICES = [["1 hour", 3600], ["2 hours", 7200], ["4 hours", 14400], ["8 hours", 28800], ["Until I turn it off", null]];

export default class CaffeineMenu extends View {
  init(_props, cx) {
    this.on = Boolean(props()?.on);
    this.handle = cx.focus_handle();
    this.handle.focus();
    cx.timer.after(150, () => this.handle.focus());
  }

  pick(seconds, off = false) {
    setShared("squirrel.caffeine-for", { seconds, off, at: Date.now() });
    closeOverlay(props().overlay);
  }

  render() {
    const t = theme();
    const row = (id, label, key, action) => h_flex().id(id).h(30).px(10).gap(8).items_center().rounded(6).cursor_pointer()
      .text_size(12.5).text_color(t.foreground).hover((s) => s.bg(t.hover)).on_click(action)
      .child(div().flex_1().child(label)).child(div().text_size(11).text_color(t.dim).child(key));
    return v_flex().id("caffeine-menu").track_focus(this.handle).w_full().p(6).gap(1).bg(t.popover)
      .on_key_down((e, cx) => {
        cx.stop_propagation();
        if (e.key === "escape") return closeOverlay(props().overlay);
        const n = Number(e.key);
        if (n >= 1 && n <= CHOICES.length) this.pick(CHOICES[n - 1][1]);
        if (n === CHOICES.length + 1 && this.on) this.pick(null, true);
      })
      .child(div().px(10).py(4).text_size(11).text_color(t.dim).child("Keep the Mac awake for"))
      .children(CHOICES.map(([label, seconds], i) => row(`caffeine-${i}`, label, String(i + 1), () => this.pick(seconds))))
      .when(this.on, (el) => el.child(row("caffeine-off", "Turn off now", String(CHOICES.length + 1), () => this.pick(null, true))));
  }
}
