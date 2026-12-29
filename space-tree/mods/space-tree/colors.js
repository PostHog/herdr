export const PALETTE_NAME = "daifuku-delights";
export const PALETTE = [
  "#ca7fbc", "#3d636b", "#f1e4fd", "#9fb278", "#9c5864", "#a5b7e2",
  "#e7d388", "#748ab2", "#bd8269", "#5b7f6f", "#e4bbf7", "#789a73",
  "#d79dd9", "#dbb57a", "#bbd1ee", "#8f9ed5", "#f1dfc1", "#5e4f5d",
  "#ce976b", "#ad6d66", "#58778e", "#bb729f", "#ab6581", "#c3c380",
];

const DARK_INK = "#1b1b1f";
const LIGHT_INK = "#ffffff";

const channels = (hex) => [1, 3, 5].map((at) => parseInt(hex.slice(at, at + 2), 16));

function distance(a, b) {
  const [from, to] = [channels(a), channels(b)];
  return Math.hypot(...from.map((value, index) => value - to[index]));
}

export function inkOn(fill) {
  const [red, green, blue] = channels(fill);
  return 0.299 * red + 0.587 * green + 0.114 * blue > 150 ? DARK_INK : LIGHT_INK;
}

export function leastUsed(colors) {
  const uses = (color) => Object.values(colors).filter((used) => used === color).length;
  return PALETTE.reduce((best, color) => (uses(color) < uses(best) ? color : best));
}

export function toPalette(colors, order, hexOf) {
  const out = { ...colors };
  const mostDistinct = PALETTE.slice(0, order.length);
  const taken = new Set();
  for (const id of order) {
    const hex = out[id] && hexOf(out[id]);
    if (!hex) continue;
    const free = mostDistinct.filter((color) => !taken.has(color));
    out[id] = (free.length ? free : PALETTE).reduce((best, color) => (distance(color, hex) < distance(best, hex) ? color : best));
    taken.add(out[id]);
  }
  return out;
}
