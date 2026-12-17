// Full-window send-off for a review: bombs and fire for Grill, hopping sheep for Soft.
// squirrel-review-pick opens it after a pick, with props { mode }.
import { View, div, svg } from "gpui-kit";
import { props, closeOverlay } from "herdr";

const FIRE = ["#ffffff", "#fef9c3", "#fde047", "#fb923c", "#ef4444", "#b91c1c", "#450a0a", "#1c1917"];
const BOMBS = 16, EMBERS = 34, FLAMES = 360, RISERS = 44, FALL = 0.34;
const SHEEP = 9, PUFFS = 40;
const DURATION = { grill: 2.6, soft: 1.8 };
const ART = "mods/squirrel-review-fx";

const hexByte = (v) => Math.round(Math.max(0, Math.min(1, v)) * 255).toString(16).padStart(2, "0");
const ease = (x) => 1 - Math.pow(1 - Math.max(0, Math.min(1, x)), 3);
// A fixed pseudo-random sequence, so every frame agrees on each particle without storing state.
const rnd = (i, k) => { const s = Math.sin(i * 127.1 + k * 311.7) * 43758.5453; return s - Math.floor(s); };
const fire = (age, alpha) => FIRE[Math.min(FIRE.length - 1, Math.floor(age * FIRE.length))] + hexByte(alpha);
const circle = (x, y, size, color) => div().absolute().left(x - size / 2).top(y - size / 2).size(size).rounded(size / 2).bg(color);
const emoji = (text, x, y, size, alpha = 1) =>
  div().absolute().left(x - size).top(y - size * 0.7).w(size * 2).flex().justify_center().text_size(size).line_height(`${Math.round(size * 1.4)}px`).opacity(alpha).child(text);

export default class ReviewFx extends View {
  init(_props, cx) {
    this.mode = props()?.mode === "soft" ? "soft" : "grill";
    const vs = globalThis.window?.viewport_size?.();
    this.size = vs?.width ? { width: vs.width, height: vs.height } : { width: 1400, height: 900 };
    this.start = Date.now();
    cx.spawn(async (cx) => {
      while ((Date.now() - this.start) / 1000 < DURATION[this.mode]) { await cx.sleep(16); cx.notify(); }
      closeOverlay(props().overlay);
    });
  }

  title(text, s, from, until, colors, y) {
    const { width } = this.size, k = (s - from) / (until - from);
    if (k <= 0 || k >= 1) return [];
    const size = Math.min(width * 0.2, 220) * (0.7 + 0.3 * ease(k * 4)), a = k < 0.75 ? 1 : (1 - k) / 0.25;
    const layer = (dx, dy, color) => div().absolute().left(dx).top(y - size * 0.65 + dy).w(width).flex().justify_center()
      .text_size(size).font_black().text_color(color).child(text);
    return [layer(7, 7, colors[0] + hexByte(0.9 * a)), layer(-3, -3, colors[1] + hexByte(0.75 * a)), layer(0, 0, colors[2] + hexByte(a))];
  }

  grill(s) {
    const { width, height } = this.size, out = [], top = [];
    let flash = 0, quake = 0;
    const live = Math.min(1, s / 0.25) * (s > 2.25 ? Math.max(0, 1 - (s - 2.25) / 0.3) : 1);

    for (let b = 0; b < 6; b++) {
      const h = height * (0.1 + b * 0.07);
      out.push(div().absolute().left(0).top(height - h).w(width).h(h).bg(FIRE[b < 2 ? 3 : 4] + hexByte(0.1 * live)));
    }

    for (let i = 0; i < FLAMES; i++) {
      const born = 0.05 + (i / FLAMES) * 2.0, life = 0.35 + rnd(i, 1) * 0.55, age = (s - born) / life;
      if (age <= 0 || age >= 1) continue;
      const reach = (rnd(i, 3) < 0.15 ? 0.75 : 0.4) * (0.35 + rnd(i, 5) * 0.65);
      const size = (34 + rnd(i, 4) * 56) * (1 - age * 0.75);
      out.push(circle(rnd(i, 2) * width + Math.sin(age * 9 + i) * 30 * age, height - ease(age) * height * reach, size, fire(0.1 + age * 0.9, 0.9 * (1 - age * age) * live)));
    }

    const wall = (count, min, extra, key, alpha) => {
      for (let i = 0; i < count; i++) {
        const size = min + rnd(i, key) * extra;
        out.push(emoji("🔥", (i + 0.5) * (width / count) + Math.sin(s * 5 + i) * 10, height + size * 0.8 - live * size * 1.15 + Math.sin(s * 9 + i * 2.1) * 12, size, alpha));
      }
    };
    wall(Math.max(5, Math.round(width / 130)), 190, 110, 12, 0.92);
    wall(Math.max(7, Math.round(width / 85)), 110, 70, 11, 1);

    for (let i = 0; i < RISERS; i++) {
      const born = 0.15 + rnd(i, 61) * 1.7, life = 0.6 + rnd(i, 62) * 0.5, age = (s - born) / life;
      if (age <= 0 || age >= 1) continue;
      out.push(emoji("🔥", rnd(i, 64) * width + Math.sin(age * 7 + i) * 40, height - ease(age) * height * (0.35 + rnd(i, 65) * 0.55), (50 + rnd(i, 63) * 70) * (1 - age * 0.5), 1 - age * age));
    }

    for (let i = 0; i < BOMBS; i++) {
      const drop = 0.03 + i * 0.07, boomAt = drop + FALL, big = i % 4 === 0, scale = big ? 1.5 : 1;
      const bx = (0.08 + 0.84 * rnd(i, 21)) * width, by = (0.18 + 0.55 * rnd(i, 22)) * height;
      if (s > drop && s < boomAt) {
        const k = (s - drop) / FALL;
        top.push(emoji("💣", bx + (1 - k) * (rnd(i, 23) - 0.5) * 220, -140 + (by + 140) * k * k, 120 * scale));
      }
      const b = s - boomAt;
      if (b <= 0) continue;
      if (b < 0.35) { flash = Math.max(flash, (1 - b / 0.35) * (big ? 1 : 0.7)); quake = Math.max(quake, (big ? 34 : 22) * (1 - b / 0.35)); }
      for (let j = 0; j < 12; j++) {
        const n = i * 12 + j, life = 0.35 + rnd(n, 71) * 0.3, age = b / life;
        if (age >= 1) continue;
        const ang = rnd(n, 72) * Math.PI * 2, far = rnd(n, 73) * 90 * scale * ease(age);
        out.push(circle(bx + Math.cos(ang) * far, by + Math.sin(ang) * far - age * 30, (60 + rnd(n, 74) * 120) * scale * (0.4 + 0.6 * ease(age)), fire(age * 0.8, 0.9 * (1 - age * age))));
      }
      for (let j = 0; j < 5; j++) {
        const n = i * 5 + j, age = (b - 0.15) / 1.0;
        if (age <= 0 || age >= 1) continue;
        out.push(circle(bx + (rnd(n, 82) - 0.5) * 140 * scale, by - age * (60 + rnd(n, 83) * 90), (80 + rnd(n, 81) * 90) * scale * (0.6 + age * 0.6), "#1c1917" + hexByte(0.4 * (1 - age))));
      }
      if (b < 0.4) top.push(emoji("💥", bx, by, (120 + ease(b / 0.4) * 260) * scale, 1 - (b / 0.4) ** 2));
      for (const [delay, thick] of [[0, 12], [0.1, 5]]) {
        const ring = (b - delay) / 0.6;
        if (ring <= 0 || ring >= 1) continue;
        const r = ease(ring) * Math.min(width, height) * 0.4 * scale;
        out.push(div().absolute().left(bx - r).top(by - r).size(r * 2).rounded(r).border(thick).border_color(FIRE[ring < 0.3 ? 2 : 3] + hexByte(0.9 * (1 - ring))));
      }
      for (let j = 0; j < EMBERS; j++) {
        const n = i * EMBERS + j, life = 0.55 + rnd(n, 31) * 0.55, age = b / life;
        if (age >= 1) continue;
        const ang = rnd(n, 32) * Math.PI * 2, speed = (0.25 + rnd(n, 33) * 0.75) * Math.min(width, height) * 0.45 * scale, t = age * life;
        const size = (j % 5 === 0 ? 28 : 10) * (1 - age * 0.6) + 3;
        out.push(div().absolute().left(bx + Math.cos(ang) * speed * ease(age) - size / 2).top(by + Math.sin(ang) * speed * ease(age) + 300 * t * t - size / 2)
          .size(size).rounded(j % 3 === 0 ? 2 : size / 2).bg(fire(age, 1 - age * age)));
      }
    }

    if (flash > 0) out.unshift(div().absolute().left(0).top(0).w(width).h(height).bg(FIRE[3] + hexByte(0.4 * flash)));
    out.push(...top, ...this.title("GRILL", s, 0.4, 2.5, [FIRE[6], FIRE[2], FIRE[1]], height * 0.45));
    return { out, quake };
  }

  soft(s) {
    const { width, height } = this.size, out = [], total = DURATION.soft;
    const fade = Math.min(1, s / 0.2, Math.max(0, (total - s) / 0.3));
    out.push(div().absolute().left(0).top(0).w(width).h(height).bg("#bae6fd" + hexByte(0.1 * fade)));

    for (let i = 0; i < PUFFS; i++) {
      const size = 30 + rnd(i, 41) * 70;
      out.push(circle(rnd(i, 42) * width + Math.sin(s * 2 + i) * 14, (0.2 + rnd(i, 43) * 0.75) * height - s * (20 + rnd(i, 44) * 50), size, "#ffffff" + hexByte((0.1 + rnd(i, 45) * 0.14) * fade)));
    }

    out.push(...this.title("SOFT", s, -0.01, total, ["#0c4a6e", "#bae6fd", "#f0f9ff"], height * 0.38 + Math.sin(s * 6) * 8));

    // Only an svg can turn (spin), and it takes one colour: a sheep is four stacked layers on the same period.
    for (let i = 0; i < SHEEP; i++) {
      const delay = rnd(i, 51) * 0.3, trip = 1.2 + rnd(i, 52) * 0.25, p = (s - delay) / trip;
      const base = 240 + rnd(i, 53) * 160, size = base * (1 + 0.4 * Math.sin(s * 10 + i * 1.3)), hops = 3 + Math.floor(rnd(i, 54) * 3);
      const x = width + 400 - p * (width + 800);
      const y = (0.15 + rnd(i, 55) * 0.75) * height - Math.abs(Math.sin(p * Math.PI * hops)) * base * 0.7;
      const turn = 650 + Math.floor(rnd(i, 56) * 4) * 150;
      for (const [layer, color] of [["face", "#27272a"], ["wool", "#ffffff"], ["eyes", "#ffffff"], ["pupils", "#18181b"]])
        out.push(svg(`${ART}/sheep-${layer}.svg`).absolute().left(x - size / 2).top(y - size / 2).size(size).text_color(color).spin(turn));
      const from = i % 2 ? 0.2 : 0.45, k = (p - from) / 0.3;
      if (k > 0 && k < 1) {
        const text = base * 0.22 * (0.85 + 0.25 * ease(k * 4));
        out.push(div().absolute().left(x - base * 0.55).top(y - base * 0.85).px(text * 0.5).py(text * 0.2).rounded(text).bg("#ffffff")
          .border(3).border_color("#18181b").text_size(text).font_black().text_color("#18181b").opacity(k < 0.8 ? 1 : (1 - k) / 0.2).child(i % 3 ? "BAAH!" : "BAAAAH!"));
      }
    }
    return { out, quake: 0 };
  }

  render() {
    const { width, height } = this.size, s = (Date.now() - this.start) / 1000;
    const { out, quake } = this.mode === "soft" ? this.soft(s) : this.grill(s);
    const jx = quake * (rnd(Math.floor(s * 60), 9) - 0.5) * 2, jy = quake * (rnd(Math.floor(s * 60), 10) - 0.5) * 2;
    return div().id("review-fx").size_full().relative().overflow_hidden()
      .on_size_change((size) => { this.size = size; })
      .on_mouse_down("left", (_e, cx) => cx.stop_propagation())
      .on_click(() => closeOverlay(props().overlay))
      .child(div().absolute().left(jx).top(jy).w(width).h(height).children(out));
  }
}
