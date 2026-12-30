import { test } from "node:test";
import assert from "node:assert/strict";
import { registerHooks } from "node:module";

const herdrExports = ["agents", "appHome", "closeOverlay", "exec", "focused", "hc", "knownAgents", "layout", "machines", "nextCommand", "notify", "openOverlay", "panes", "props", "readTextFile", "run", "setShared", "shared", "spaces", "theme", "window", "writeTextFile"];
const herdrStub = `data:text/javascript,${encodeURIComponent(herdrExports.map((name) => `export const ${name} = () => "";`).join(""))}`;
registerHooks({ resolve: (specifier, context, next) => (specifier === "herdr" ? { url: herdrStub, shortCircuit: true } : next(specifier, context)) });
const { step } = await import("../mods/prs/steps.js");

const pr = (over = {}) => ({ number: 1, state: "OPEN", isDraft: false, mergeable: "MERGEABLE", mergeState: "CLEAN", reviewDecision: "APPROVED", checks: { total: 3, passed: 3, failed: 0, inProgress: 0 }, threads: { total: 0 }, ...over });
const removed = { number: 1, state: "Cancelled", via: null };

test("a PR removed from the queue shows its own state and can be queued again", () => {
  for (const [over, label] of [[{}, "Ready to merge"], [{ reviewDecision: "REVIEW_REQUIRED" }, "Needs review"], [{ mergeable: "CONFLICTING" }, "Conflicts"]]) {
    const next = step(pr(over), removed, {});
    assert.equal(next.label, label);
    assert.equal(next.requeue, true);
  }
});

test("a removed PR that has since closed or merged can't be queued again", () => {
  assert.equal(step(pr({ state: "MERGED" }), removed, {}).requeue, false);
  assert.equal(step(pr({ state: "CLOSED" }), removed, {}).requeue, false);
});

test("a layer whose upper layer was removed shows its own state without a requeue", () => {
  const next = step(pr(), { ...removed, via: 2 }, {});
  assert.equal(next.label, "Ready to merge");
  assert.equal(next.requeue, false);
});
