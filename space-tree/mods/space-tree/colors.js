export const PALETTE_NAME = "ex-24";
export const PALETTE = [
  "#0e634b", "#24983c", "#77ae2a", "#a1db5f", "#edf8f0", "#f5f8ad",
  "#ffe47c", "#e2a65e", "#c78043", "#b65d24", "#9e200b", "#44103f",
  "#6f207e", "#8a5fc8", "#9aa6ff", "#c7faff", "#93edf6", "#69bfd8",
  "#287f9d", "#1a4c69", "#012b34", "#747575", "#adaeae", "#c6d8d6",
];
export const MOST_DISTINCT_FIRST = [
  "#77ae2a", "#8a5fc8", "#f5f8ad", "#9e200b", "#0e634b", "#69bfd8",
  "#c78043", "#287f9d", "#a1db5f", "#93edf6", "#9aa6ff", "#e2a65e",
  "#24983c", "#b65d24", "#ffe47c", "#6f207e", "#1a4c69", "#747575",
  "#adaeae", "#edf8f0", "#c6d8d6", "#c7faff", "#44103f", "#012b34",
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

export function randomColor(colors, random = Math.random) {
  const uses = (color) => Object.values(colors).filter((used) => used === color).length;
  const fewest = Math.min(...PALETTE.map(uses));
  const open = PALETTE.filter((color) => uses(color) === fewest);
  return open[Math.floor(random() * open.length)];
}

export function toPalette(colors, order, hexOf) {
  const out = { ...colors };
  const mostDistinct = MOST_DISTINCT_FIRST.slice(0, order.length);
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
