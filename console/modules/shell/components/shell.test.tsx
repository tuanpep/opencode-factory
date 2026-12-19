import { cleanup, render as plain, screen } from "@testing-library/react";
import { MantineProvider } from "@mantine/core";
import { NextIntlClientProvider } from "next-intl";
import { afterEach, expect, test } from "vitest";

import { loadMessages } from "@/lib/i18n/messages";
import { theme } from "@/theme";

import { isActive } from "./app-nav";
import { ConnectionBadge } from "./connection-indicator";

afterEach(cleanup);

test("the indicator names each connection state", () => {
  for (const [status, label] of [
    ["live", "Live"],
    ["reconnecting", "Reconnecting"],
    ["unreachable", "factory serve not reachable"],
  ] as const) {
    plain(
      <MantineProvider theme={theme}>
        <NextIntlClientProvider locale="en" messages={loadMessages("en")}>
          <ConnectionBadge status={status} />
        </NextIntlClientProvider>
      </MantineProvider>,
    );
    expect(screen.getByRole("status")).toHaveTextContent(label);
    cleanup();
  }
});

test("marks the active nav item", () => {
  expect(isActive("/", "/")).toBe(true);
  expect(isActive("/runs/run-1", "/")).toBe(false);
  expect(isActive("/runs/run-1", "/runs")).toBe(true);
  expect(isActive(null, "/runs")).toBe(false);
});
