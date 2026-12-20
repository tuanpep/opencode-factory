import { cleanup, screen } from "@testing-library/react";
import { afterEach, expect, test, vi } from "vitest";

import { epic, epics } from "@/test-utils/fixtures";
import { mockFactory } from "@/test-utils/mock-factory";
import { render } from "@/test-utils/render";

import { EpicDetails } from "./epic-screen";
import { EpicsScreen } from "./epics-screen";

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

test("lists epics with merged counts and holds", async () => {
  mockFactory({ epics });
  render(<EpicsScreen />);
  expect(await screen.findByRole("link", { name: "bd-100" })).toHaveAttribute(
    "href",
    "/epics/bd-100",
  );
  expect(screen.getByText("0 / 1 (2 planned)")).toBeInTheDocument();
  expect(screen.getByText("Stopped")).toBeInTheDocument();
});

test("shows an empty state", async () => {
  mockFactory({ epics: [] });
  render(<EpicsScreen />);
  expect(await screen.findByText("No epics have started.")).toBeInTheDocument();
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
