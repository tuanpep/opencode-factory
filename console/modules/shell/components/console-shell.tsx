"use client";

import { AppShell, Anchor, Box, Burger, Container, Group } from "@mantine/core";
import { useDisclosure } from "@mantine/hooks";
import { useTranslations } from "next-intl";
import type { ReactNode } from "react";

import { CommandPalette } from "@/modules/command/components/command-palette";
import { ReadOnlyNote } from "@/modules/ui/components/read-only-note";

import { BrandLink, HeaderToolbar } from "./app-header";
import { AppNav } from "./app-nav";
import { useGoShortcuts } from "./go-shortcuts";

const NAV_WIDTH = 232;
const HEADER_HEIGHT = 52;

export function ConsoleShell({ children }: { children: ReactNode }) {
  const t = useTranslations("App");
  const nav = useTranslations("Nav");
  const [opened, { toggle }] = useDisclosure();
  useGoShortcuts();

  return (
    <>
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
        header={{ height: HEADER_HEIGHT }}
        navbar={{
          width: NAV_WIDTH,
          breakpoint: "lg",
          collapsed: { mobile: !opened },
        }}
        padding={0}
        styles={{
          root: { height: "100dvh" },
          main: {
            display: "flex",
            flexDirection: "column",
            minHeight: 0,
            height: `calc(100dvh - ${HEADER_HEIGHT}px)`,
            overflow: "hidden",
          },
        }}
      >
        <AppShell.Header withBorder>
          <Group h="100%" px="md" justify="space-between" wrap="nowrap">
            <Group gap="sm" wrap="nowrap">
              <Burger
                opened={opened}
                onClick={toggle}
                hiddenFrom="lg"
                aria-label={nav("menuToggle")}
              />
              <BrandLink />
            </Group>
            <HeaderToolbar />
          </Group>
        </AppShell.Header>

        <AppShell.Navbar p="md" withBorder>
          <Box
            style={{ display: "flex", flexDirection: "column", height: "100%" }}
          >
            <AppNav onNavigate={() => opened && toggle()} />
            <ReadOnlyNote />
          </Box>
        </AppShell.Navbar>

        <AppShell.Main id="main-content">
          <Box
            data-page-scroll-host=""
            flex={1}
            mih={0}
            px={{ base: "md", lg: "xl" }}
            py={{ base: "md", lg: "lg" }}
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
      </AppShell>
    </>
  );
}
