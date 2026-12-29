import { test } from "node:test";
import assert from "node:assert/strict";
import { spaceByPr, splitBySpace, moveToSpace, newlyFound, findSpace } from "../mods/prs/spaces.js";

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
  const by = spaceByPr([stack(pr(1), pr(2))], state({ [key(2)]: "security" }), spaces);
  const visible = stack(pr(1));
  assert.deepEqual(splitBySpace([visible], spaces, by), { spaces: [{ space: security, groups: [visible] }], loose: [] });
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

test("sections follow the order of the spaces, and empty ones are left out", () => {
  const [a, b, c] = [stack(pr(1)), stack(pr(2)), stack(pr(3))];
  const by = spaceByPr([a, b, c], state({ [key(1)]: "charts", [key(3)]: "security" }), spaces);
  assert.deepEqual(splitBySpace([a, b, c], spaces, by), { spaces: [{ space: security, groups: [c] }, { space: charts, groups: [a] }], loose: [b] });
  assert.deepEqual(splitBySpace([b], spaces, by).spaces, []);
});

test("the first open space a PR is found in sticks", () => {
  const found = { [key(1)]: "charts", [key(2)]: "charts", [key(3)]: "gone" };
  assert.deepEqual(newlyFound(state({ [key(1)]: "security", [key(2)]: "gone" }), found, spaces), [[key(2), "charts"]]);
});

test("a PR's tab comes first, then its agent, then the one space on its branch", () => {
  const own = pr(1, "chart-fix");
  assert.equal(findSpace(own, { namedTab: "a", byAgent: { [key(1)]: "b" }, spaces }), "a");
  assert.equal(findSpace(own, { namedTab: null, byAgent: { [key(1)]: "b" }, spaces }), "b");
  assert.equal(findSpace(own, { namedTab: null, byAgent: {}, spaces }), "charts");
  assert.equal(findSpace(own, { namedTab: null, byAgent: {}, spaces: [charts, { ...security, branch: "chart-fix" }] }), null);
  assert.equal(findSpace(pr(2, "master"), { namedTab: null, byAgent: {}, spaces: [{ ...charts, branch: "master" }] }), null);
});
