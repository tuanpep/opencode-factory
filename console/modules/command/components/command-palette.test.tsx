import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { MantineProvider } from "@mantine/core";
import { spotlight } from "@mantine/spotlight";
import {
  act,
  cleanup,
  fireEvent,
  render,
  screen,
} from "@testing-library/react";
import { NextIntlClientProvider } from "next-intl";
import { afterEach, expect, test, vi } from "vitest";

import { keys } from "@/lib/factory/keys";
import { loadMessages } from "@/lib/i18n/messages";
import { board } from "@/test-utils/fixtures";
import { theme } from "@/theme";

import { CommandPalette } from "./command-palette";

const push = vi.fn();
vi.mock("next/navigation", () => ({ useRouter: () => ({ push }) }));

afterEach(() => {
  act(() => spotlight.close());
  cleanup();
  push.mockClear();
});

function setup() {
  const client = new QueryClient();
  client.setQueryData(keys.board(), board);
  render(
    <MantineProvider theme={theme}>
      <NextIntlClientProvider locale="en" messages={loadMessages("en")}>
        <QueryClientProvider client={client}>
          <CommandPalette />
        </QueryClientProvider>
      </NextIntlClientProvider>
    </MantineProvider>,
  );
}

test("typing an issue ID and choosing it opens its page", async () => {
  setup();
  act(() => spotlight.open());
  const input = await screen.findByPlaceholderText(
    "Jump to an issue, run, epic, or screen",
  );
  const id = Object.values(board.columns).flat()[0]?.id ?? "";
  fireEvent.change(input, { target: { value: id } });
  const option = await screen.findByText(new RegExp(`Issue ${id}$`));
  expect(option).toBeInTheDocument();
  fireEvent.click(option);
  expect(push).toHaveBeenCalledWith(`/issues/${encodeURIComponent(id)}`);
});

test("offers screens and the dark mode toggle", async () => {
  setup();
  act(() => spotlight.open());
  expect(await screen.findByText("Insights")).toBeInTheDocument();
  expect(screen.getByText("Switch to dark mode")).toBeInTheDocument();
});
