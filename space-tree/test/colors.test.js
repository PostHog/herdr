import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { PALETTE, randomColor, toPalette, inkOn } from "../mods/space-tree/colors.js";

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

test("a new palette keeps the colors it has and replaces the rest with unused ones", () => {
  const moved = toPalette({ a: "ansi1", b: PALETTE[0], c: "#123456" }, () => 0);
  assert.deepEqual(moved, { a: PALETTE[1], b: PALETTE[0], c: PALETTE[2] });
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
