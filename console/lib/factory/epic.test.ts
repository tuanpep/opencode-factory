import { expect, test } from "vitest";

import { epic, epics } from "@/test-utils/fixtures";

import { epicStatus, epicViewStatus } from "./epic";

test("epicStatus uses stopped, running, finished, then idle", () => {
  expect(epicStatus(epics[0]!)).toBe("stopped");
  expect(
    epicStatus({
      ...epics[0]!,
      stopped: false,
      running: true,
    }),
  ).toBe("running");
  expect(
    epicStatus({
      ...epics[0]!,
      stopped: false,
      running: false,
      state: { ...epics[0]!.state, status: "finished" },
    }),
  ).toBe("finished");
  expect(
    epicStatus({
      ...epics[0]!,
      stopped: false,
      running: false,
    }),
  ).toBe("idle");
});

test("epicViewStatus marks an epic with no state as not approved", () => {
  expect(epicViewStatus(epic)).toBe("stopped");
  expect(epicViewStatus({ ...epic, stopped: false, state: undefined })).toBe(
    "not approved",
  );
});
