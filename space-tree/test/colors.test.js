import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { PALETTE, leastUsed, withoutRepeats } from "../mods/space-tree/colors.js";

test("every space gets its own color until the palette runs out", () => {
  const colors = {};
  for (let id = 0; id < PALETTE.length; id++) colors[id] = leastUsed(colors);
  assert.equal(new Set(Object.values(colors)).size, PALETTE.length);
  assert.equal(leastUsed(colors), PALETTE[0]);
});

test("the first space keeps a repeated color and later ones get a free one", () => {
  const colors = { a: "ansi6", b: "ansi3", c: "ansi3", d: "ansi6", e: "#123456" };
  assert.deepEqual(withoutRepeats(colors, ["a", "b", "c", "d", "e"]), { a: "ansi6", b: "ansi3", c: "ansi4", d: "ansi5", e: "#123456" });
});

test("repeats stay when no color is free", () => {
  const colors = Object.fromEntries([...PALETTE, PALETTE[0]].map((color, id) => [`s${id}`, color]));
  assert.deepEqual(withoutRepeats(colors, Object.keys(colors)), colors);
});

test("the picker's copy of colors.js matches the tree's", () => {
  const tree = readFileSync(new URL("../mods/space-tree/colors.js", import.meta.url), "utf8");
  const picker = readFileSync(new URL("../mods/space-tree-icon/colors.js", import.meta.url), "utf8");
  assert.equal(picker, tree, "Copy space-tree/mods/space-tree/colors.js over space-tree-icon's");
});
