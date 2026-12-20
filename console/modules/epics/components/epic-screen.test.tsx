import { cleanup, screen } from "@testing-library/react";
import { afterEach, expect, test, vi } from "vitest";

import { epic } from "@/test-utils/fixtures";
import { render } from "@/test-utils/render";

import { EpicDetails } from "./epic-screen";

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

test("epic detail groups children by wave and shows holds and problems", () => {
  vi.stubGlobal(
    "EventSource",
    class {
      onopen = null;
      onmessage = null;
      onerror = null;
      addEventListener() {}
      close() {}
    },
  );
  render(<EpicDetails view={epic} />);
  expect(screen.getByRole("group", { name: "Wave 1" })).toBeInTheDocument();
  expect(screen.getByRole("group", { name: "Wave 2" })).toBeInTheDocument();
  expect(screen.getByText(/Touches a guarded path/)).toBeInTheDocument();
  expect(screen.getByText("Child bd-102 has no plan")).toBeInTheDocument();
  expect(screen.getByText("After bd-101")).toBeInTheDocument();
  expect(screen.getByText("Stopped")).toBeInTheDocument();
  expect(screen.getByRole("heading", { name: "Auto log" })).toBeInTheDocument();
});
