import { expect, test } from "vitest";

import { toolStatusKey } from "./run-activity";

test("toolStatusKey builds a Runs message suffix", () => {
  expect(toolStatusKey("completed")).toBe("tool_completed");
  expect(toolStatusKey("in-progress")).toBe("tool_in_progress");
});
