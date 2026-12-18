// Answers to your comments in other people's PRs: the pop-up behind the banner in Reviews. squirrel-topbar
// finds them (answers.js) into shared "squirrel.github".answers. ✅ ticks one off for good: it flashes, then
// puffs away like a little cloud. Esc or a click outside closes it and keeps the rest. Ticking the last one
// throws confetti. Its look is a pale sky with clouds drifting by (sky.js).
import { View, div } from "gpui-kit";
import { v_flex, h_flex } from "gpui-base";
import { props, closeOverlay, theme, shared, setShared, run } from "herdr";
import { clouds, skyBase, mix, rgb, sky, SKY } from "./sky.js";

const W = 660, H = 520, LEAVE_MS = 520, FOLD_FROM = 170;
const SEEN = "squirrel.answers-seen";

// One colour per reason it counts, so the eye can sort them before reading: sky for the PR's author,
// coral for an @ of you, lilac for a quote of you.
const WHY = {
  author: { label: "PR author", color: SKY },
  mention: { label: "@ you", color: [255, 150, 130] },
  quote: { label: "quoted you", color: [195, 165, 255] },
};
const css = (c, alpha = 1) => "#" + c.map((v) => Math.round(v).toString(16).padStart(2, "0")).join("") + Math.round(alpha * 255).toString(16).padStart(2, "0");

function ago(ms) {
  const m = Math.max(0, (Date.now() - ms) / 60000);
  return m < 60 ? `${Math.round(m)}m ago` : m < 1440 ? `${Math.round(m / 60)}h ago` : `${Math.round(m / 1440)}d ago`;
}

export default class SquirrelAnswers extends View {
  init(_props, cx) {
    this.handle = cx.focus_handle();
    this.handle.focus();
    this.leaving = {};
    cx.spawn(async (cx) => { for (;;) { await cx.sleep(50); cx.notify(); } });
  }

  close() { closeOverlay(props().overlay); }

  tick(a, cx) {
    if (this.leaving[a.url]) return;
    this.leaving[a.url] = Date.now();
    cx.spawn(async (cx) => {
      await cx.sleep(LEAVE_MS);
      const seen = { ...(shared(SEEN) ?? {}), [a.url]: Date.now() };
      setShared(SEEN, seen);
      delete this.leaving[a.url];
      if (!(shared("squirrel.github")?.answers ?? []).some((x) => !seen[x.url])) {
        run("mod.open", { name: "squirrel-confetti" });
        this.close();
      }
      cx.notify();
    });
  }

  // A pastel pill.
  tag(label, color, t) {
    return div().flex_none().px(8).h(18).flex().items_center().rounded(9).bg(mix(t.popover, color, 0.16))
      .text_size(10.5).font_semibold().text_color(css(color.map((c) => c + (255 - c) * 0.25))).child(label);
  }

  // Ticked: the ✅ breaks into a few puffs that drift up and fade.
  poof(out, color, t) {
    return Array.from({ length: 6 }, (_, i) => {
      const a = (i / 6) * Math.PI * 2 - Math.PI / 2, d = 6 + 22 * out, r = 5 + 7 * out;
      return div().absolute().left(17 + Math.cos(a) * d - r).top(17 + Math.sin(a) * d * 0.7 - r - 10 * out).size(2 * r).rounded(r)
        .bg(mix(t.popover, color.map((c) => c + (255 - c) * 0.6), 0.9 * (1 - out)));
    });
  }

  card(a, t, now) {
    const why = WHY[a.why] ?? WHY.author, color = why.color;
    // Each answer sits on a frosted pane over the sky, so the clouds only show faintly behind its text.
    const frost = mix(t.popover, [0, 0, 0], 0.12) + "c8", frostHover = mix(t.popover, [255, 255, 255], 0.05) + "d8";
    const soft = mix(t.foreground, rgb(t.popover), 0.22);
    const left = this.leaving[a.url], out = left ? Math.min(1, (Date.now() - left) / LEAVE_MS) : 0;
    // A short flash on the tick, then an eased fade and fold.
    const fold = Math.max(0, (out - 0.25) / 0.75), ease = fold * fold * (3 - 2 * fold);
    const name = shared("squirrel.settings")?.nicknames?.[a.who] ?? a.who;
    return h_flex().id(`answer-${a.url}`).gap(10).px(8).py(9).rounded(8).min_w(0).bg(frost)
      .when(Boolean(left), (el) => el.max_h(FOLD_FROM * (1 - ease)).overflow_hidden().opacity(1 - ease))
      .when(!left, (el) => el.hover((s) => s.bg(frostHover)))
      // The edge is the colour of why it counts.
      .child(div().w(3).flex_none().self_stretch().rounded(2).bg(css(color, 0.75)))
      .child(v_flex().flex_1().min_w(0).gap(5)
        .child(h_flex().gap(8).items_center().min_w(0)
          .child(div().flex_none().text_size(13.5).font_semibold().text_color(t.foreground).child(name))
          .child(this.tag(why.label, color, t))
          .child(div().flex_none().text_size(11).text_color(soft).child(ago(Date.parse(a.at))))
          .child(div().flex_1())
          .child(div().id(`pr-${a.url}`).flex_none().max_w(260).truncate().text_size(11.5).text_color(sky()).cursor_pointer()
            .hover((s) => s.text_color(t.foreground).underline()).tooltip(a.pr.title)
            .on_click((_e, cx) => { cx.stop_propagation(); cx.open_url(a.pr.url); })
            .child(`#${a.pr.number} ${a.pr.title}`)))
        .child(div().id(`text-${a.url}`).max_h(57).overflow_hidden().whitespace_normal().text_size(13).line_height("19px")
          .text_color(t.foreground).cursor_pointer().tooltip("Open the answer on GitHub")
          .on_click((_e, cx) => cx.open_url(a.url)).child(a.text))
        .child(h_flex().gap(6).min_w(0).pl(8).border_l(2).border_color(t.border)
          .child(div().flex_none().text_size(11).font_semibold().text_color(soft).child("You"))
          .child(div().flex_1().min_w(0).truncate().italic().text_size(11.5).text_color(soft).child(a.to.text))))
      .child(div().id(`tick-${a.url}`).relative().flex_none().size(34).flex().items_center().justify_center().rounded(17).cursor_pointer()
        .text_size(16)
        .when(!left, (el) => el.bg(mix(t.popover, color, 0.12)).hover((s) => s.bg(mix(t.popover, color, 0.28))))
        .tooltip("Seen: tick it off for good").on_click((_e, cx) => { cx.stop_propagation(); this.tick(a, cx); })
        .when(!left, (el) => el.child("✅")).when(Boolean(left), (el) => el.children(this.poof(out, color, t))));
  }

  render() {
    const t = theme(), seen = shared(SEEN) ?? {}, now = Date.now() / 1000, base = skyBase(t.popover);
    const list = (shared("squirrel.github")?.answers ?? []).filter((a) => !seen[a.url]);
    const live = list.length - Object.keys(this.leaving).length;
    const divider = () => div().h(6).flex_none();
    return v_flex().id("squirrel-answers").track_focus(this.handle).relative().overflow_hidden().w_full().h(H).bg(base).text_color(t.foreground)
      .on_key_down((e, cx) => { if (e.key === "escape") { this.close(); cx.stop_propagation(); } })
      .children(clouds(now, W, H, base))
      .child(h_flex().px(16).pt(14).pb(8).gap(10).items_center()
        .child(div().text_size(18).child("💬"))
        .child(v_flex().flex_1().min_w(0)
          .child(div().text_size(15).font_semibold().text_color(sky())
            .child(`${live} ${live === 1 ? "answer" : "answers"} to your comments`))
          .child(div().text_size(11.5).text_color(mix(t.foreground, rgb(t.popover), 0.22)).child("Replies on PRs you already reviewed. ✅ ticks one off, Esc keeps the rest.")))
        .child(div().id("close").flex_none().px(8).h(24).flex().items_center().rounded(6).cursor_pointer().text_size(11.5)
          .bg(t.raised).hover((s) => s.opacity(0.85)).on_click(() => this.close()).child("Close")))
      .child(div().h(1).mx(12).flex_none().bg(sky(0.35)))
      .child(v_flex().flex_1().min_h(0).px(10).py(6).overflow_y_scrollbar()
        .when(list.length === 0, (el) => el.child(div().p(12).text_size(12.5).text_color(mix(t.foreground, rgb(t.popover), 0.22)).child("Nothing new. You're all caught up.")))
        .children(list.flatMap((a, i) => [...(i ? [divider()] : []), this.card(a, t, now)])));
  }
}
