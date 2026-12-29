const THEME_COLORS = ["ansi6", "ansi3", "ansi4", "ansi5", "ansi2", "ansi1"];
const FIXED_COLORS = [
  "#f2813a", "#ee6fc0", "#a3cf2e", "#a0714f", "#124efb", "#9e16bf",
  "#269d30", "#067396", "#cf025e", "#717df7", "#855489", "#e11cda",
  "#a79701", "#fd2e1c", "#617209", "#659889", "#00daa7", "#b23b19",
];
export const PALETTE = [...THEME_COLORS, ...FIXED_COLORS];

export function leastUsed(colors) {
  const uses = (color) => Object.values(colors).filter((used) => used === color).length;
  return PALETTE.reduce((best, color) => (uses(color) < uses(best) ? color : best));
}

export function withoutRepeats(colors, order) {
  const out = { ...colors };
  const seen = new Set();
  for (const id of order) {
    if (!out[id]) continue;
    if (seen.has(out[id])) {
      const free = PALETTE.find((color) => !Object.values(out).includes(color));
      if (free) out[id] = free;
    }
    seen.add(out[id]);
  }
  return out;
}
