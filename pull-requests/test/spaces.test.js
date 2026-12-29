import { test } from "node:test";
import assert from "node:assert/strict";
import { spaceByPr, orderBySpace, moveToSpace, unsavedSpaces, findSpace } from "../mods/prs/spaces.js";

const pr = (number, headRef = `branch-${number}`) => ({ repo: "PostHog/posthog", number, headRef, baseRef: "master" });
const key = (number) => `PostHog/posthog#${number}`;
const stack = (...prs) => ({ members: prs.map((item, depth) => ({ pr: item, depth })) });
const security = { id: "security", name: "Security", branch: null };
const charts = { id: "charts", name: "Charts", branch: "chart-fix" };
const spaces = [security, charts];
const state = (foundInSpace = {}, movedToSpace = {}) => ({ foundInSpace, movedToSpace });

test("a stack belongs to the space any of its layers was found in", () => {
  const by = spaceByPr([stack(pr(1), pr(2)), stack(pr(3))], state({ [key(2)]: "security" }), spaces);
  assert.deepEqual([...by], [[key(1), "security"], [key(2), "security"], [key(3), null]]);
});

test("filtering out a layer keeps the rest of the stack in its space", () => {
  const by = spaceByPr([stack(pr(1), pr(2)), stack(pr(3))], state({ [key(2)]: "security" }), spaces);
  const [loose, visible] = [stack(pr(3)), stack(pr(1))];
  assert.deepEqual(orderBySpace([loose, visible], spaces, by), [visible, loose]);
});

test("moving a PR wins over where it was found, also to no space", () => {
  const next = state({ [key(1)]: "security" });
  moveToSpace(next, [pr(1)], "charts");
  assert.equal(spaceByPr([stack(pr(1))], next, spaces).get(key(1)), "charts");
  moveToSpace(next, [pr(1)], null);
  assert.equal(spaceByPr([stack(pr(1))], next, spaces).get(key(1)), null);
});

test("a closed space no longer holds its PRs", () => {
  assert.equal(spaceByPr([stack(pr(1))], state({ [key(1)]: "gone" }), spaces).get(key(1)), null);
  assert.equal(spaceByPr([stack(pr(1))], state({ [key(1)]: "charts" }, { [key(1)]: "gone" }), spaces).get(key(1)), "charts");
});

test("PRs follow the order of the spaces, keep their own order inside one, and come last without one", () => {
  const [a, b, c, d] = [stack(pr(1)), stack(pr(2)), stack(pr(3)), stack(pr(4))];
  const by = spaceByPr([a, b, c, d], state({ [key(1)]: "charts", [key(3)]: "security", [key(4)]: "charts" }), spaces);
  assert.deepEqual(orderBySpace([b, a, d, c], spaces, by), [c, a, d, b]);
});

test("the first open space a PR is found in sticks", () => {
  const found = { [key(1)]: "charts", [key(2)]: "charts", [key(3)]: "gone" };
  const stacks = [stack(pr(1)), stack(pr(2)), stack(pr(3))];
  assert.deepEqual(unsavedSpaces(stacks, state({ [key(1)]: "security", [key(2)]: "gone" }), found, spaces), { movedToSpace: {}, foundInSpace: { [key(2)]: "charts" } });
});

test("the rest of a stack keeps its space after the layer that was found or moved merges", () => {
  for (const [saved, found] of [[state({}), { [key(1)]: "charts" }], [state({ [key(1)]: "charts" }), {}], [state({}, { [key(1)]: "charts" }), {}]]) {
    const unsaved = unsavedSpaces([stack(pr(1), pr(2), pr(3))], saved, found, spaces);
    Object.assign(saved.movedToSpace, unsaved.movedToSpace);
    Object.assign(saved.foundInSpace, unsaved.foundInSpace);
    const after = spaceByPr([stack(pr(2), pr(3))], saved, spaces);
    assert.deepEqual([after.get(key(2)), after.get(key(3))], ["charts", "charts"]);
    assert.deepEqual(unsavedSpaces([stack(pr(1), pr(2), pr(3))], saved, found, spaces), { movedToSpace: {}, foundInSpace: {} });
  }
});

test("any layer can merge without the rest changing space, whatever each layer was found in or moved to", () => {
  const values = [undefined, "charts", "security", "gone"];
  const pick = (options, index) => Object.fromEntries([1, 2, 3].map((n, at) => [key(n), options[Math.floor(index / options.length ** at) % options.length]]).filter(([, id]) => id !== undefined));
  const layers = [pr(1), pr(2), pr(3)];
  const moves = [...values, null];
  for (let f = 0; f < values.length ** 3; f++) for (let d = 0; d < values.length ** 3; d++) for (let m = 0; m < moves.length ** 3; m += 3) {
    const saved = state(pick(values, f), pick(moves, m));
    const found = pick(values, d);
    const unsaved = unsavedSpaces([stack(...layers)], saved, found, spaces);
    Object.assign(saved.movedToSpace, unsaved.movedToSpace);
    Object.assign(saved.foundInSpace, unsaved.foundInSpace);
    const shown = spaceByPr([stack(...layers)], saved, spaces).get(key(1));
    for (const merged of layers) {
      const rest = layers.filter((layer) => layer !== merged);
      const after = spaceByPr([stack(...rest)], saved, spaces);
      for (const layer of rest) assert.equal(after.get(key(layer.number)), shown);
    }
  }
});

test("a stack moved to no space stays there", () => {
  const unsaved = unsavedSpaces([stack(pr(1), pr(2))], state({}, { [key(1)]: null }), {}, spaces);
  assert.deepEqual(unsaved.movedToSpace, { [key(2)]: null });
});

test("a PR's tab comes first, then its agent, then the one space of its repo on its branch", async () => {
  const own = pr(1, "chart-fix");
  const onBranch = (...found) => async () => found;
  assert.equal(await findSpace(own, { namedTab: "a", byAgent: { [key(1)]: "b" }, spacesOnBranch: onBranch(charts) }), "a");
  assert.equal(await findSpace(own, { namedTab: null, byAgent: { [key(1)]: "b" }, spacesOnBranch: onBranch(charts) }), "b");
  assert.equal(await findSpace(own, { namedTab: null, byAgent: {}, spacesOnBranch: onBranch(charts) }), "charts");
  assert.equal(await findSpace(own, { namedTab: null, byAgent: {}, spacesOnBranch: onBranch(charts, security) }), null);
  assert.equal(await findSpace(own, { namedTab: null, byAgent: {}, spacesOnBranch: onBranch() }), null);
});
