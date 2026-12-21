"use client";

import { AppShell, Anchor, Box, Container, Group } from "@mantine/core";
import { useTranslations } from "next-intl";
import type { ReactNode } from "react";

import { CommandPalette } from "@/modules/command/components/command-palette";

import { BrandLink, HeaderToolbar } from "./app-header";
import { AppNav } from "./app-nav";
import { AttentionProvider } from "./attention-badge";
import { ShellFooter } from "./shell-footer";
import { useGoShortcuts } from "./go-shortcuts";

const HEADER_HEIGHT = 44;
const HEADER_HEIGHT_COMPACT = 76;
const HEADER_HEIGHT_NARROW = 88;
const FOOTER_HEIGHT = 28;
const FOOTER_HEIGHT_NARROW = 48;

export function ConsoleShell({ children }: { children: ReactNode }) {
  const t = useTranslations("App");
  useGoShortcuts();

  return (
    <AttentionProvider>
      <CommandPalette />
      <Anchor
        href="#main-content"
        pos="absolute"
        left={16}
        top={8}
        fz="sm"
        px="xs"
        py={4}
        bg="var(--mantine-color-body)"
        c="var(--mantine-color-text)"
        underline="never"
        style={{
          zIndex: 1000,
          borderRadius: "var(--mantine-radius-md)",
          transform: "translateY(-200%)",
        }}
        visibleFrom="xs"
        onFocus={(event) => {
          event.currentTarget.style.transform = "translateY(0)";
        }}
        onBlur={(event) => {
          event.currentTarget.style.transform = "translateY(-200%)";
        }}
      >
        {t("skipToContent")}
      </Anchor>
      <AppShell
        header={{
          height: {
            base: HEADER_HEIGHT_NARROW,
            xs: HEADER_HEIGHT_COMPACT,
            md: HEADER_HEIGHT,
          },
        }}
        footer={{
          height: { base: FOOTER_HEIGHT_NARROW, sm: FOOTER_HEIGHT },
        }}
        padding={0}
        styles={{
          root: { height: "100dvh" },
          main: {
            display: "flex",
            flexDirection: "column",
            minHeight: 0,
            height:
              "calc(100dvh - var(--app-shell-header-height) - var(--app-shell-footer-height))",
            background: "var(--antd-color-bg-layout)",
            overflow: "hidden",
          },
        }}
      >
        <AppShell.Header withBorder>
          <Group
            className="console-header"
            h="100%"
            px="md"
            gap="md"
            wrap="nowrap"
          >
            <BrandLink />
            <AppNav />
            <Box flex={1} />
            <HeaderToolbar />
          </Group>
        </AppShell.Header>

        <AppShell.Main id="main-content">
          <Box
            data-page-scroll-host=""
            flex={1}
            mih={0}
            px={{ base: "sm", lg: "md" }}
            py="sm"
            style={{
              overflow: "auto",
              display: "flex",
              flexDirection: "column",
            }}
          >
            <Container
              fluid
              px={0}
              style={{
                flex: 1,
                display: "flex",
                flexDirection: "column",
                minHeight: 0,
                width: "100%",
              }}
            >
              {children}
            </Container>
          </Box>
        </AppShell.Main>

        <AppShell.Footer withBorder>
          <ShellFooter />
        </AppShell.Footer>
      </AppShell>
    </AttentionProvider>
  );
}
