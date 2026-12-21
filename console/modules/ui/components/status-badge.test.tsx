import { cleanup, screen } from "@testing-library/react";
import { afterEach, expect, test } from "vitest";

import { render } from "@/test-utils/render";

import { StatusBadge } from "./status-badge";
import { StatusDot } from "./status-dot";

afterEach(cleanup);

test("a status renders its icon and label", () => {
  const { container } = render(<StatusBadge status="held-retrying" />);
  expect(screen.getByText("Held, retrying")).toBeInTheDocument();
  expect(container.querySelector("svg")).not.toBeNull();
  expect(
    container.querySelector("[data-factory-status='held-retrying']"),
  ).not.toBeNull();
});

test("running spins in a badge and others do not", () => {
  const { container, rerender } = render(<StatusBadge status="running" />);
  expect(container.querySelector(".status-spin")).not.toBeNull();
  expect(container.querySelector(".status-pulse")).toBeNull();
  rerender(<StatusBadge status="failed" />);
  expect(container.querySelector(".status-spin")).toBeNull();
});

test("a running dot pulses, and a non-live dot does not", () => {
  const { container, rerender } = render(<StatusDot status="running" />);
  expect(container.querySelector(".status-pulse")).not.toBeNull();
  rerender(<StatusDot status="failed" />);
  expect(container.querySelector(".status-pulse")).toBeNull();
});

test("the icon-only variant keeps an accessible label", () => {
  render(<StatusBadge status="transient" iconOnly />);
  expect(screen.getByLabelText("Transient failure")).toBeInTheDocument();
  expect(screen.queryByText("Transient failure")).toBeNull();
});

test("a phase word stays a plain badge", () => {
  const { container } = render(<StatusBadge status="building" />);
  expect(screen.getByText("Building")).toBeInTheDocument();
  expect(container.querySelector("[data-factory-status]")).toBeNull();
});

test("labels exist in Vietnamese", () => {
  render(<StatusBadge status="interrupted" />, { locale: "vi" });
  expect(screen.getByText("Bị gián đoạn")).toBeInTheDocument();
});
