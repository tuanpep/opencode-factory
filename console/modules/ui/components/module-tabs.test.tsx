import { cleanup, fireEvent, screen } from "@testing-library/react";
import { afterEach, expect, test, vi } from "vitest";

import { render } from "@/test-utils/render";

import { ModuleTabs } from "./module-tabs";

afterEach(cleanup);

test("module tabs call onChange when a tab is selected", () => {
  const onChange = vi.fn();
  render(
    <ModuleTabs
      value="open"
      onChange={onChange}
      aria-label="Status"
      items={[
        { value: "open", label: "Open", count: 3 },
        { value: "closed", label: "Closed" },
      ]}
    />,
  );
  expect(screen.getByRole("tab", { name: "Open" })).toHaveAttribute(
    "aria-selected",
    "true",
  );
  fireEvent.click(screen.getByRole("tab", { name: "Closed" }));
  expect(onChange).toHaveBeenCalledWith("closed");
});
