import { expect, test } from "vitest";

import { activeRuns } from "@/test-utils/fixtures";

import { activityStatus, toolStatusKey } from "./run-activity";

const run = activeRuns[0]!;

test("activityStatus prefers blocked and stuck, then the live state", () => {
  expect(activityStatus(run)).toBe("stuck");
  expect(
    activityStatus({
      ...run,
      activity: { ...run.activity!, state: "blocked" },
    }),
  ).toBe("blocked");
  expect(activityStatus({ ...run, stuck: undefined })).toBe("running");
  expect(
    activityStatus({
      ...run,
      stuck: undefined,
      activity: { ...run.activity!, state: "retrying" },
    }),
  ).toBe("retrying");
});

test("toolStatusKey builds a Runs message suffix", () => {
  expect(toolStatusKey("completed")).toBe("tool_completed");
  expect(toolStatusKey("in-progress")).toBe("tool_in_progress");
});
