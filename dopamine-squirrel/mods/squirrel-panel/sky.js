// A copy of squirrel-answers/sky.js (mods don't import from each other), for the answers banner in Reviews.
// The answers pop-up's own look: a pale sky with soft clouds drifting by behind the text.
// Elements take only flat colours, so a cloud is built in layers of the same shapes: two slightly larger,
// fainter copies feather its edge, then the body, a cooler underside, and lighter highlights on the
// tops of its puffs. Each layer is one solid colour (the background moved toward white-blue), so puffs
// overlap without darkening and the cloud reads as one shape. Every cloud gets its own puffs.
import { div } from "gpui-kit";

export const SKY = [150, 205, 255];
const CLOUD = [236, 243, 255], LIGHT = [255, 255, 255], SHADE = [170, 190, 225];

export const rgb = (hex) => {
  const h = (hex ?? "#000000").replace("#", ""), f = h.length <= 4 ? h.split("").map((c) => c + c).join("") : h;
  return [0, 2, 4].map((i) => parseInt(f.slice(i, i + 2), 16) || 0);
};
const hex2 = (v) => Math.round(Math.max(0, Math.min(255, v))).toString(16).padStart(2, "0");
// A solid colour: `base` (a theme colour) moved toward `to` by k.
export const mix = (base, to, k) => "#" + rgb(base).map((c, i) => hex2(c + (to[i] - c) * k)).join("");
export const sky = (alpha = 1) => "#" + SKY.map(hex2).join("") + hex2(alpha * 255);

// A fixed pseudo-random number, so every frame agrees on each cloud without keeping state.
const rnd = (i, k) => { const s = Math.sin(i * 127.1 + k * 311.7) * 43758.5453; return s - Math.floor(s); };

// One cloud's shape for a width of 1: a flat-bottomed base and a row of puffs, biggest near the middle.
const shapes = new Map();
function shape(seed) {
  if (shapes.has(seed)) return shapes.get(seed);
  const n = 5 + Math.floor(rnd(seed, 4) * 4), puffs = [];
  for (let k = 0; k < n; k++) {
    const r = (0.1 + 0.15 * Math.sin(Math.PI * (k + 0.5) / n)) * (0.8 + 0.4 * rnd(seed, 10 + k));
    const cx = 0.14 + 0.72 * (k / (n - 1)) + 0.04 * (rnd(seed, 20 + k) - 0.5);
    puffs.push({ cx, cy: 0.44 - r * 0.55 - 0.03 * rnd(seed, 30 + k), r });
  }
  const s = { puffs, base: { x: 0.06, y: 0.33, w: 0.88, h: 0.17 } };
  shapes.set(seed, s);
  return s;
}

const circle = (x, y, r, color) => div().absolute().left(x - r).top(y - r).size(2 * r).rounded(r).bg(color);
const pill = (x, y, w, h, color) => div().absolute().left(x).top(y).w(w).h(h).rounded(h / 2).bg(color);

// One cloud `w` wide at x, y over `base`, k how far toward white its body is.
export function cloud(seed, x, y, w, base, k) {
  const { puffs, base: b } = shape(seed), out = [];
  const layer = (grow, color) => {
    const g = grow * w;
    out.push(pill(x + b.x * w - g, y + b.y * w - g, b.w * w + 2 * g, b.h * w + 2 * g, color));
    for (const p of puffs) out.push(circle(x + p.cx * w, y + p.cy * w, p.r * w + g, color));
  };
  layer(0.05, mix(base, CLOUD, k * 0.3));
  layer(0.022, mix(base, CLOUD, k * 0.62));
  layer(0, mix(base, CLOUD, k));
  // The underside: a cooler band along the flat bottom.
  out.push(pill(x + (b.x + 0.04) * w, y + (b.y + b.h * 0.45) * w, (b.w - 0.08) * w, b.h * 0.55 * w, mix(base, SHADE, k * 0.75)));
  // Light on the top left of each puff.
  for (const p of puffs) out.push(circle(x + (p.cx - p.r * 0.22) * w, y + (p.cy - p.r * 0.25) * w, p.r * 0.62 * w, mix(base, LIGHT, k * 1.3)));
  return out;
}

// Clouds drifting right across a W × H box over `base`: far ones small, faint and slow, near ones bigger,
// lighter and quicker, spread down the box so they don't bunch. Thin wisps drift far behind. `now` in seconds.
export function clouds(now, W, H, base, { count = 16, min = 60, max = 220, faint = 0.04, near = 0.11, wisps = 8 } = {}) {
  const list = Array.from({ length: count }, (_, i) => {
    const depth = rnd(i, 1), w = min + (max - min) * depth, speed = 2 + 9 * depth;
    const x = ((rnd(i, 2) * (W + w) + now * speed) % (W + w)) - w;
    // A cloud is about half as tall as it's wide (0 to 0.5w down); its band down the box, jittered.
    const y = ((i + 0.2 + 0.6 * rnd(i, 3)) / count) * (H + 0.2 * w) - 0.35 * w;
    return { depth, el: cloud(i, x, y, w, base, faint + (near - faint) * depth) };
  });
  const far = Array.from({ length: wisps }, (_, i) => {
    const w = 60 + 110 * rnd(i, 7), x = ((rnd(i, 8) * (W + w) + now * 1.5) % (W + w)) - w, y = rnd(i, 9) * H;
    return [pill(x, y, w, 3 + 3 * rnd(i, 6), mix(base, CLOUD, faint * 0.8)), pill(x + w * 0.25, y - 3, w * 0.45, 3, mix(base, CLOUD, faint * 0.6))];
  }).flat();
  return [...far, ...list.sort((a, b) => a.depth - b.depth).flatMap((c) => c.el)];
}

// The sky behind the clouds: the theme colour with a little blue in it. Pass it to clouds() as `base`,
// so their feathered edges fade into it.
export const skyBase = (themeColor, k = 0.035) => mix(themeColor, SKY, k);
