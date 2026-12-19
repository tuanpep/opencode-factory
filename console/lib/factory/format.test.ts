import { expect, test } from "vitest";

import { formatRelativeTime } from "./format";

const locale = "en-US";
const now = Date.parse("2026-12-20T12:00:00.000Z");

test("formatRelativeTime uses short labels like the built-in monitor", () => {
  expect(formatRelativeTime("2026-12-20T11:59:30.000Z", now, locale)).toMatch(
    /now/i,
  );
  expect(formatRelativeTime("2026-12-20T11:45:00.000Z", now, locale)).toMatch(
    /15 minutes ago/,
  );
  expect(formatRelativeTime("2026-12-20T09:00:00.000Z", now, locale)).toMatch(
    /3 hours ago/,
  );
});

test("formatRelativeTime falls back to a full timestamp after a day", () => {
  const label = formatRelativeTime("2026-12-18T12:00:00.000Z", now, locale);
  expect(label).toContain("2026");
  expect(label).not.toBe("-");
});
