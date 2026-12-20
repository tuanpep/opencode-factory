import "@mantine/core/styles.layer.css";
import "@mantine/charts/styles.layer.css";
import "@mantine/spotlight/styles.layer.css";
import "./antd.css";
import "./status.css";

import { ColorSchemeScript, mantineHtmlProps } from "@mantine/core";
import type { Metadata } from "next";
import { cookies } from "next/headers";
import { NextIntlClientProvider } from "next-intl";
import { getLocale, getMessages } from "next-intl/server";
import { Suspense, type ReactNode } from "react";

import { colorSchemeCookie, resolveColorScheme } from "@/theme/scheme";

import { AppProviders } from "./providers";

export const metadata: Metadata = {
  title: { default: "Factory Console", template: "%s | Factory Console" },
  description:
    "Monitoring console for factory serve, with approvals decided after an unlock.",
};

export default function RootLayout({ children }: { children: ReactNode }) {
  return (
    <Suspense>
      <LocalizedDocument>{children}</LocalizedDocument>
    </Suspense>
  );
}

async function LocalizedDocument({ children }: { children: ReactNode }) {
  const locale = await getLocale();
  const messages = await getMessages();
  const colorScheme = resolveColorScheme(
    (await cookies()).get(colorSchemeCookie)?.value,
  );

  return (
    <html lang={locale} {...mantineHtmlProps}>
      <head>
        <ColorSchemeScript
          defaultColorScheme={colorScheme}
          localStorageKey="factory-color-scheme-unused"
        />
      </head>
      <body>
        <NextIntlClientProvider locale={locale} messages={messages}>
          <AppProviders colorScheme={colorScheme}>{children}</AppProviders>
        </NextIntlClientProvider>
      </body>
    </html>
  );
}
