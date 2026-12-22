import { expect, test } from "vitest";

import {
  eventDecision,
  isReviewerRework,
  moveDestination,
  moveFindings,
} from "./event-decision";

test("a legacy approval's proposed destination is not a phase move", () => {
  const event = {
    issue: "bd-1",
    phase: "planning",
    outcome: "advance",
    to: "building",
    approval: "approval-1",
    status: "pending",
  };
  expect(eventDecision(event)).toMatchObject({
    kind: "approval",
    label: "approvalPending",
    phase: "planning",
    outcome: "advance",
    evidence: ["approval-1"],
  });
  expect(moveDestination(event)).toBeUndefined();
});

test("review rework and Auto send-backs remain moves, with recorded findings only", () => {
  const event = {
    issue: "bd-1",
    phase: "review",
    outcome: "request-changes",
    to: "building",
    source: "factory_record_review_verdict",
    blocking: ["Keep this finding", {}, " "],
    followUps: ["Do not show this as blocking"],
  };
  for (const actor of [
    { agent: "review", session: "run-1" },
    { agent: "factory-auto", session: "auto" },
  ]) {
    expect(eventDecision({ ...event, ...actor })).toBeUndefined();
    expect(moveDestination({ ...event, ...actor })).toBe("building");
    expect(moveFindings(event)).toEqual(["Keep this finding"]);
  }
  expect(
    isReviewerRework({ ...event, agent: "review", session: "run-1" }),
  ).toBe(true);
  expect(
    isReviewerRework({ ...event, agent: "factory-auto", session: "auto" }),
  ).toBe(false);
});
