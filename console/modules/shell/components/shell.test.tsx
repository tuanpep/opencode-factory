import { cleanup, render as plain, screen } from "@testing-library/react";
import { MantineProvider } from "@mantine/core";
import { NextIntlClientProvider } from "next-intl";
import type { ReactNode } from "react";
import { afterEach, beforeEach, expect, test, vi } from "vitest";

import { loadMessages } from "@/lib/i18n/messages";
import { theme } from "@/theme";

import {
  CLASSIC,
  DESTINATIONS,
  chordTarget,
  isActive,
  stepChord,
  type ShortcutEvent,
} from "../lib/destinations";
import { AppNav } from "./app-nav";
import { ConnectionBadge } from "./connection-indicator";

let pathname = "/";
vi.mock("next/navigation", () => ({
  usePathname: () => pathname,
  useRouter: () => ({ push: vi.fn() }),
}));

const wrap = (node: ReactNode) => (
  <MantineProvider theme={theme}>
    <NextIntlClientProvider locale="en" messages={loadMessages("en")}>
      {node}
    </NextIntlClientProvider>
  </MantineProvider>
);

beforeEach(() => {
  pathname = "/";
});
afterEach(cleanup);

test("the indicator names each connection state", () => {
  for (const [status, label] of [
    ["connecting", "Connecting"],
    ["live", "Live"],
    ["reconnecting", "Reconnecting"],
    ["unreachable", "factory serve not reachable"],
  ] as const) {
    plain(wrap(<ConnectionBadge status={status} />));
    expect(screen.getByRole("status")).toHaveTextContent(label);
    cleanup();
  }
});

test("the indicator shows the last event time, or that none arrived", () => {
  plain(wrap(<ConnectionBadge status="live" />));
  expect(screen.getByTestId("last-event")).toHaveTextContent("No events yet");
  cleanup();
  plain(
    wrap(<ConnectionBadge status="reconnecting" lastEventAt={Date.now()} />),
  );
  expect(screen.getByTestId("last-event")).toHaveTextContent("Last event");
  expect(screen.getByRole("status")).toHaveTextContent("Reconnecting");
});

test("marks the active nav item", () => {
  expect(isActive("/", "/")).toBe(true);
  expect(isActive("/runs/run-1", "/")).toBe(false);
  expect(isActive("/runs/run-1", "/runs")).toBe(true);
  expect(isActive("/flow", "/runs")).toBe(false);
  expect(isActive(null, "/runs")).toBe(false);
});

test("the nav lists the six destinations and marks the current one", () => {
  pathname = "/ship";
  plain(wrap(<AppNav />));
  const labels = ["Now", "Flow", "Runs", "Ship", "Insights", "Activity"];
  for (const label of labels) {
    expect(
      screen.getByRole("link", { name: new RegExp(`^${label}`) }),
    ).toBeInTheDocument();
  }
  expect(DESTINATIONS).toHaveLength(6);
  const current = screen
    .getAllByRole("link")
    .filter((a) => a.getAttribute("aria-current") === "page");
  expect(current).toHaveLength(1);
  expect(current[0]).toHaveTextContent("Ship");
  // Board and Epics stay reachable until Flow replaces them.
  for (const { key } of CLASSIC) {
    expect(
      screen.getByRole("link", { name: new RegExp(`^${key}`, "i") }),
    ).toBeInTheDocument();
  }
});

const press = (
  key: string,
  over: Partial<ShortcutEvent> = {},
): ShortcutEvent => ({
  key,
  ctrlKey: false,
  metaKey: false,
  altKey: false,
  target: { tagName: "BODY" },
  ...over,
});

test("g then a letter reaches each destination by keyboard", () => {
  const expected: Record<string, string> = {
    n: "/",
    f: "/flow",
    r: "/runs",
    s: "/ship",
    i: "/insights",
    a: "/activity",
  };
  for (const [letter, href] of Object.entries(expected)) {
    const armed = stepChord("idle", press("g"));
    expect(armed).toEqual({ state: "armed" });
    expect(stepChord(armed.state, press(letter))).toEqual({
      state: "idle",
      go: href,
    });
  }
  expect(chordTarget("x")).toBeUndefined();
});

test("shortcuts ignore typing, modifiers, and other keys", () => {
  expect(
    stepChord("idle", press("g", { target: { tagName: "INPUT" } })),
  ).toEqual({
    state: "idle",
  });
  expect(stepChord("idle", press("g", { ctrlKey: true }))).toEqual({
    state: "idle",
  });
  expect(stepChord("armed", press("x"))).toEqual({ state: "idle" });
  expect(stepChord("idle", press("f"))).toEqual({ state: "idle" });
  expect(
    stepChord("armed", press("f", { target: { tagName: "TEXTAREA" } })),
  ).toEqual({ state: "idle" });
});
