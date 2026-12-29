import { test } from "node:test";
import assert from "node:assert/strict";
import { projectOf, splitByProject, moveToProject, saveProject, removeProject } from "../mods/prs/projects.js";

const pr = (number, headRef, repo = "PostHog/posthog") => ({ repo, number, headRef });
const group = (...prs) => ({ members: prs.map((item, depth) => ({ pr: item, depth })) });
const renovate = { id: "renovate", name: "Renovate key", prefix: "renovate-key/" };
const player = { id: "player", name: "Player", prefix: "" };
const state = (projects = [renovate, player], projectByPr = {}) => ({ projects: [...projects], projectByPr: { ...projectByPr } });

test("a branch prefix matches in any repo", () => {
  assert.equal(projectOf(group(pr(1, "renovate-key/env")), state()), renovate);
  assert.equal(projectOf(group(pr(2, "renovate-key/env", "PostHog/charts")), state()), renovate);
  assert.equal(projectOf(group(pr(3, "other/env")), state()), null);
});

test("a project without a prefix matches nothing by itself", () => {
  assert.equal(projectOf(group(pr(1, "anything")), state([player])), null);
});

test("the longest matching prefix wins", () => {
  const nested = { id: "nested", name: "Nested", prefix: "renovate-key/ci/" };
  assert.equal(projectOf(group(pr(1, "renovate-key/ci/env")), state([renovate, nested])), nested);
});

test("moving a PR overrides its prefix, also to no project", () => {
  const own = pr(1, "renovate-key/env");
  const next = state();
  moveToProject(next, [own], "player");
  assert.equal(projectOf(group(own), next), player);
  moveToProject(next, [own], null);
  assert.equal(projectOf(group(own), next), null);
});

test("a stack follows any layer that belongs to a project", () => {
  const bottom = pr(1, "base");
  const top = pr(2, "renovate-key/top");
  assert.equal(projectOf(group(bottom, top), state()), renovate);
  assert.equal(projectOf(group(bottom, top), state(undefined, { "PostHog/posthog#1": "player" })), player);
});

test("splitting keeps group order, empty projects and loose groups", () => {
  const [a, b, c] = [group(pr(1, "renovate-key/a")), group(pr(2, "x")), group(pr(3, "renovate-key/c"))];
  assert.deepEqual(splitByProject([a, b, c], state()), {
    projects: [{ project: renovate, groups: [a, c] }, { project: player, groups: [] }],
    loose: [b],
  });
});

test("saving replaces a project in place, and deleting one forgets its PRs", () => {
  const next = state(undefined, { "PostHog/posthog#1": "renovate", "PostHog/posthog#2": "player", "PostHog/posthog#3": null });
  saveProject(next, { ...renovate, name: "Renamed" });
  assert.deepEqual(next.projects.map((project) => project.name), ["Renamed", "Player"]);
  removeProject(next, "renovate");
  assert.deepEqual(next.projects, [player]);
  assert.deepEqual(next.projectByPr, { "PostHog/posthog#2": "player", "PostHog/posthog#3": null });
});
