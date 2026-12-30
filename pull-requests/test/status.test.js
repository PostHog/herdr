import { test } from "node:test";
import assert from "node:assert/strict";
import { queueService, statusOverview } from "../mods/prs/status.js";

const github = { name: "GitHub", level: "warn", incidents: [] };
const loggedOut = { repo: "PostHog/posthog", available: false, error: "Not logged in to Trunk on this computer. Run `trunk login` there." };

test("an unreadable merge queue raises the warning with its reason", () => {
  const { troubled, title } = statusOverview([queueService(loggedOut)]);
  assert.equal(troubled.length, 1);
  assert.equal(title, "Not logged in to Trunk");
});

test("an incident and an unreadable merge queue share the warning", () => {
  const { troubled, title } = statusOverview([github, queueService(loggedOut)]);
  assert.equal(troubled.length, 2);
  assert.equal(title, "GitHub has an incident. Not logged in to Trunk");
});

test("any other queue failure gets a short reason", () => {
  const failed = queueService({ repo: "PostHog/posthog", available: true, error: "trunk merge status failed" });
  assert.equal(statusOverview([failed]).title, "Can't read the merge queue");
});

test("a failed read raises the warning even with an earlier listing kept", () => {
  const stale = queueService({ repo: "PostHog/posthog", available: true, error: "trunk merge status failed", listing: { branch: "master", running: "Running", items: [] } });
  assert.equal(statusOverview([stale]).title, "Can't read the merge queue");
  assert.equal(stale.description, "trunk merge status failed");
});

test("turning Trunk off raises no warning", () => {
  const off = queueService({ repo: null, available: false, error: "Trunk is turned off in Settings." });
  assert.equal(statusOverview([off]).troubled.length, 0);
});
