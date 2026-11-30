// The PRs an agent works on, from the space tree's PR chip when there's more than one.
// A click opens the PR on GitHub.

import { View, div, svg } from "gpui-kit";
import { v_flex, h_flex } from "gpui-base";
import { props, closeOverlay, theme, exec } from "herdr";

const TONES = { ok: "ansi2", bad: "ansi1", warn: "ansi3", run: "working", info: "ansi6", dim: "dim" };

export default class SpaceTreePrs extends View {
  init(_props, cx) {
    this.at = 0;
    this.handle = cx.focus_handle();
    this.handle.focus();
  }

  choose(pr) {
    if (!pr) return;
    closeOverlay(props()?.overlay);
    exec("open", [pr.url]);
  }

  render() {
    const t = theme();
    const prs = props()?.prs ?? [];
    // A popup is as tall as its content, and a scrolling list has none of its own.
    const height = props()?.height ?? 200;
    return v_flex()
      .id("prs")
      .track_focus(this.handle)
      .w_full()
      .h(height)
      .p(5)
      .bg(t.popover)
      .text_size(12.5)
      .overflow_y_scrollbar()
      .on_key_down((e, cx) => {
        if (e.key === "down") this.at = (this.at + 1) % prs.length;
        else if (e.key === "up") this.at = (this.at + prs.length - 1) % prs.length;
        else if (e.key === "enter") this.choose(prs[this.at]);
        else if (e.key === "escape") closeOverlay(props().overlay);
        else return;
        cx.notify();
      })
      .children(prs.map((pr, i) =>
        h_flex()
          .id(`pr-${i}`)
          .h(42)
          .px(8)
          .gap(9)
          .rounded(7)
          .items_center()
          .when(i === this.at, (el) => el.bg(t.selected))
          .hover((s) => s.bg(t.hover))
          .on_click(() => this.choose(pr))
          .child(svg("mods/workspace-chrome/git-compare.svg").size(13).flex_none().text_color(t[TONES[pr.tone]] ?? t.dim))
          .child(v_flex().flex_1().min_w(0).gap(1)
            .child(div().truncate().text_color(t.foreground).child(pr.title))
            .child(h_flex().gap(6).text_size(11).min_w(0)
              .child(div().flex_none().text_color(t.dim).child(`#${pr.number}`))
              .child(div().truncate().text_color(t[TONES[pr.tone]] ?? t.dim).child(pr.label))))));
  }
}
