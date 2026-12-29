export const PALETTE_NAME = "perils-n-dragons-bright";
export const PALETTE = [
  "#f47c6c", "#b41c39", "#943820", "#c56129", "#ffbe98", "#dea541",
  "#e6e69c", "#8f8420", "#a9d140", "#7bba73", "#35921f", "#39996a",
  "#29655a", "#2fd3c2", "#6ab2c5", "#a8d8fc", "#316d94", "#4181c5",
  "#3d60e2", "#8b97f4", "#7b34bd", "#bd59de", "#e69de6", "#de599c",
];

const DARK_INK = "#1b1b1f";
const LIGHT_INK = "#ffffff";

const channels = (hex) => [1, 3, 5].map((at) => parseInt(hex.slice(at, at + 2), 16));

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

export function toPalette(colors, random = Math.random) {
  const out = Object.fromEntries(Object.entries(colors).filter(([, color]) => PALETTE.includes(color)));
  for (const id of Object.keys(colors)) out[id] ??= randomColor(out, random);
  return out;
}
