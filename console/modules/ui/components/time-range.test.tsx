import { cleanup, fireEvent, screen, waitFor } from "@testing-library/react";
import { afterEach, expect, test } from "vitest";

import { render } from "@/test-utils/render";

import { UrlTimeRange } from "./time-range";

afterEach(cleanup);

test("opens on 7 days and offers 24 hours, 7 days, and 30 days", () => {
  render(<UrlTimeRange />);
  expect(screen.getByRole("radio", { name: "7 days" })).toBeChecked();
  expect(screen.getByRole("radio", { name: "24 hours" })).not.toBeChecked();
  expect(screen.getByRole("radio", { name: "30 days" })).not.toBeChecked();
});

test("reads the range from the URL", () => {
  render(<UrlTimeRange />, { search: "range=30d" });
  expect(screen.getByRole("radio", { name: "30 days" })).toBeChecked();
});

test("keeps the choice in the URL", async () => {
  const events: { queryString: string }[] = [];
  render(<UrlTimeRange />, {
    search: "range=24h",
    onUrlUpdate: (e) => events.push(e),
  });
  fireEvent.click(screen.getByText("30 days"));
  await waitFor(() => expect(events.at(-1)?.queryString).toBe("?range=30d"));
});
