// The top bar's empty middle, in place of Herdr's tab bar: the tree already lists every
// agent, so the bar only keeps room to drag the window (the layout sets `window_drag`).

import { View } from "gpui-kit";
import { h_flex } from "gpui-base";
import { theme } from "herdr";

export default class SpaceTreeTop extends View {
  render() {
    const t = theme();
    return h_flex().size_full().bg(t.chrome).border_b(1).border_color(t.border);
  }
}
