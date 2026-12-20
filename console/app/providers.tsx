"use client";

import { MantineProvider, type MantineColorScheme } from "@mantine/core";
import { QueryClientProvider } from "@tanstack/react-query";
import NextTopLoader from "nextjs-toploader";
import { useState, type ReactNode } from "react";

import { NuqsAdapter } from "nuqs/adapters/next/app";

import { ApproverProvider } from "@/lib/factory/approver-context";
import { LiveProvider } from "@/lib/factory/live";
import { getQueryClient } from "@/lib/query/get-query-client";
import { ANTD_COLOR_PRIMARY, cssVariablesResolver, theme } from "@/theme";
import { createCookieColorSchemeManager } from "@/theme/scheme";

export function AppProviders({
  children,
  colorScheme = "auto",
}: {
  children: ReactNode;
  colorScheme?: MantineColorScheme;
}) {
  const queryClient = getQueryClient();
  const [schemeManager] = useState(createCookieColorSchemeManager);

  return (
    <MantineProvider
      theme={theme}
      cssVariablesResolver={cssVariablesResolver}
      defaultColorScheme={colorScheme}
      colorSchemeManager={schemeManager}
    >
      <NextTopLoader
        color={ANTD_COLOR_PRIMARY}
        height={2}
        shadow={false}
        showSpinner={false}
        showForHashAnchor={false}
      />
      <QueryClientProvider client={queryClient}>
        <NuqsAdapter>
          <LiveProvider>
            <ApproverProvider>{children}</ApproverProvider>
          </LiveProvider>
        </NuqsAdapter>
      </QueryClientProvider>
    </MantineProvider>
  );
}
