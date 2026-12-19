import { MantineProvider } from "@mantine/core";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { render as testingLibraryRender } from "@testing-library/react";
import { NextIntlClientProvider } from "next-intl";
import { NuqsTestingAdapter } from "nuqs/adapters/testing";
import type { ReactNode } from "react";

import en from "@/messages/en.json";
import vi from "@/messages/vi.json";
import { cssVariablesResolver, theme } from "@/theme";

export function render(
  ui: ReactNode,
  {
    locale = "en",
    search = "",
  }: { locale?: "en" | "vi"; search?: string } = {},
) {
  const queryClient = new QueryClient({
    defaultOptions: {
      queries: { retry: false },
    },
  });

  return testingLibraryRender(ui, {
    wrapper: ({ children }) => (
      <MantineProvider
        theme={theme}
        cssVariablesResolver={cssVariablesResolver}
        defaultColorScheme="light"
      >
        <NextIntlClientProvider
          locale={locale}
          messages={locale === "vi" ? vi : en}
        >
          <QueryClientProvider client={queryClient}>
            <NuqsTestingAdapter searchParams={search}>
              {children}
            </NuqsTestingAdapter>
          </QueryClientProvider>
        </NextIntlClientProvider>
      </MantineProvider>
    ),
  });
}
