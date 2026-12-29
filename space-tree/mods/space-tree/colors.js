const ORANGE = "#f2813a";
const PINK = "#ee6fc0";
const LIME = "#a3cf2e";
const BROWN = "#a0714f";
export const PALETTE = ["ansi6", "ansi3", "ansi4", "ansi5", "ansi2", "ansi1", ORANGE, PINK, LIME, BROWN];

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
