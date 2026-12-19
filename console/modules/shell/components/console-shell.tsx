"use client";

import { AppShell, Anchor, Burger, Container, Group } from "@mantine/core";
import { useDisclosure } from "@mantine/hooks";
import { useTranslations } from "next-intl";
import type { ReactNode } from "react";

import { BrandLink, HeaderToolbar } from "./app-header";
import { AppNav } from "./app-nav";

const NAV_WIDTH = 220;
const HEADER_HEIGHT = 52;

export function ConsoleShell({ children }: { children: ReactNode }) {
  const t = useTranslations("App");
  const nav = useTranslations("Nav");
  const [opened, { toggle }] = useDisclosure();

  return (
    <>
      <Anchor
        href="#main-content"
        pos="absolute"
        left={16}
        top={8}
        fz="sm"
        px="xs"
        py={4}
        bg="var(--f-card)"
        c="var(--f-fg)"
        underline="never"
        style={{
          zIndex: 1000,
          borderRadius: 6,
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
        padding="md"
      >
        <AppShell.Header
          withBorder
          style={{
            borderColor: "var(--f-line)",
            background: "color-mix(in srgb, var(--f-card) 88%, transparent)",
            backdropFilter: "blur(8px)",
          }}
        >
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

        <AppShell.Navbar
          p="sm"
          withBorder
          style={{ borderColor: "var(--f-line)" }}
        >
          <AppNav onNavigate={() => opened && toggle()} />
        </AppShell.Navbar>

        <AppShell.Main id="main-content">
          <Container size={1560} px={0}>
            {children}
          </Container>
        </AppShell.Main>
      </AppShell>
    </>
  );
}
