import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { PALETTE, MOST_DISTINCT_FIRST, randomColor, toPalette, inkOn } from "../mods/space-tree/colors.js";

test("a new space gets any color no space uses", () => {
  const colors = { a: PALETTE[0], b: PALETTE[2] };
  assert.equal(randomColor(colors, () => 0), PALETTE[1]);
  assert.equal(randomColor(colors, () => 0.999), PALETTE.at(-1));
});

test("colors repeat only once every one is used", () => {
  const colors = {};
  for (let id = 0; id < PALETTE.length; id++) colors[id] = randomColor(colors);
  assert.equal(new Set(Object.values(colors)).size, PALETTE.length);
  assert.ok(PALETTE.includes(randomColor(colors)));
});

test("spaces move to the closest of the most distinct colors, one each", () => {
  const [, , third, fourth] = MOST_DISTINCT_FIRST;
  const theme = { ansi1: fourth };
  const firstFour = MOST_DISTINCT_FIRST.slice(0, 4);
  const hexOf = (color) => theme[color] ?? (color.startsWith("#") ? color : undefined);
  const moved = toPalette({ a: "ansi1", b: fourth, c: third, d: "unknown" }, ["a", "b", "c", "d"], hexOf);
  assert.equal(moved.a, fourth);
  assert.equal(new Set([moved.a, moved.b, moved.c]).size, 3);
  assert.ok([moved.a, moved.b, moved.c].every((color) => firstFour.includes(color)));
  assert.equal(moved.d, "unknown");
});

test("a space past the end of the palette shares its closest color", () => {
  const colors = Object.fromEntries([...PALETTE, PALETTE[0]].map((color, id) => [`s${id}`, color]));
  assert.deepEqual(toPalette(colors, Object.keys(colors), (color) => color), colors);
});

test("both orders hold the same colors", () => {
  assert.deepEqual([...MOST_DISTINCT_FIRST].sort(), [...PALETTE].sort());
});

test("ink is dark on pale colors and light on deep ones", () => {
  assert.equal(inkOn("#f1e4ff"), "#1b1b1f");
  assert.equal(inkOn("#5c4c59"), "#ffffff");
});

test("the picker's copy of colors.js matches the tree's", () => {
  const tree = readFileSync(new URL("../mods/space-tree/colors.js", import.meta.url), "utf8");
  const picker = readFileSync(new URL("../mods/space-tree-icon/colors.js", import.meta.url), "utf8");
  assert.equal(picker, tree, "Copy space-tree/mods/space-tree/colors.js over space-tree-icon's");
});
