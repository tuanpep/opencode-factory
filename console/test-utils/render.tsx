import { MantineProvider } from "@mantine/core";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { render as testingLibraryRender } from "@testing-library/react";
import { NextIntlClientProvider } from "next-intl";
import { NuqsTestingAdapter } from "nuqs/adapters/testing";
import type { ReactNode } from "react";

import { ApproverProvider } from "@/lib/factory/approver-context";
import { loadMessages } from "@/lib/i18n/messages";
import { cssVariablesResolver, theme } from "@/theme";

export function render(
  ui: ReactNode,
  {
    locale = "en",
    search = "",
    onUrlUpdate,
  }: {
    locale?: "en" | "vi";
    search?: string;
    onUrlUpdate?: (event: { queryString: string }) => void;
  } = {},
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
          messages={loadMessages(locale === "vi" ? "vi" : "en")}
        >
          <QueryClientProvider client={queryClient}>
            <NuqsTestingAdapter
              searchParams={search}
              {...(onUrlUpdate ? { onUrlUpdate } : {})}
            >
              <ApproverProvider>{children}</ApproverProvider>
            </NuqsTestingAdapter>
          </QueryClientProvider>
        </NextIntlClientProvider>
      </MantineProvider>
    ),
  });
}
