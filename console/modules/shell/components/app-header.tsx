"use client";

import {
  ActionIcon,
  Anchor,
  Button,
  Group,
  Kbd,
  Menu,
  Text,
  ThemeIcon,
  useComputedColorScheme,
  useMantineColorScheme,
} from "@mantine/core";
import {
  IconCheck,
  IconDots,
  IconExternalLink,
  IconMoon,
  IconSearch,
  IconSun,
} from "@tabler/icons-react";
import { useLocale, useTranslations } from "next-intl";
import Link from "next/link";
import { useState, useTransition } from "react";

import { setLocale } from "@/lib/i18n/actions";
import { openCommandPalette } from "@/modules/command/components/command-palette";

import { NotificationMenuItem } from "./attention-badge";
import { ConnectionIndicator } from "./connection-indicator";

export function BrandLink() {
  const t = useTranslations("App");
  return (
    <Anchor
      component={Link}
      href="/"
      underline="never"
      fw={600}
      c="var(--mantine-color-text)"
    >
      <Group gap="xs" wrap="nowrap">
        <ThemeIcon size={24} radius="sm" variant="light">
          F
        </ThemeIcon>
        <Text span fw={600} visibleFrom="md" inherit>
          {t("name")}
        </Text>
      </Group>
    </Anchor>
  );
}

/** The trigger for the command palette; Ctrl+K opens it too. */
export function PaletteTrigger() {
  const t = useTranslations("Nav");
  return (
    <>
      <Button
        variant="default"
        size="compact-sm"
        visibleFrom="sm"
        c="dimmed"
        fw={400}
        leftSection={<IconSearch size={14} />}
        rightSection={<Kbd size="xs">Ctrl K</Kbd>}
        onClick={() => openCommandPalette()}
      >
        {t("jump")}
      </Button>
      <ActionIcon
        variant="default"
        hiddenFrom="sm"
        aria-label={t("jump")}
        onClick={() => openCommandPalette()}
      >
        <IconSearch size={16} />
      </ActionIcon>
    </>
  );
}

const LANGUAGES = [
  { value: "vi", label: "Tiếng Việt" },
  { value: "en", label: "English" },
] as const;

/** Language, theme, notifications, and the built-in board. */
export function OverflowMenu() {
  const t = useTranslations("App");
  const nav = useTranslations("Nav");
  const locale = useLocale();
  const [pending, startTransition] = useTransition();
  const [languageError, setLanguageError] = useState(false);
  const { toggleColorScheme } = useMantineColorScheme();
  const dark =
    useComputedColorScheme("light", { getInitialValueInEffect: true }) ===
    "dark";

  const change = (next: string) => {
    if (next === locale) return;
    setLanguageError(false);
    startTransition(async () => {
      try {
        await setLocale(next);
      } catch {
        setLanguageError(true);
      }
    });
  };

  return (
    <>
      <Menu position="bottom-end" width={220} withinPortal>
        <Menu.Target>
          <ActionIcon variant="subtle" aria-label={nav("more")}>
            <IconDots size={18} />
          </ActionIcon>
        </Menu.Target>
        <Menu.Dropdown>
          <Menu.Label>{t("language")}</Menu.Label>
          {LANGUAGES.map((language) => (
            <Menu.Item
              key={language.value}
              disabled={pending}
              closeMenuOnClick={false}
              aria-current={language.value === locale ? "true" : undefined}
              rightSection={
                language.value === locale ? <IconCheck size={14} /> : null
              }
              onClick={() => change(language.value)}
            >
              {language.label}
            </Menu.Item>
          ))}
          <Menu.Divider />
          <Menu.Item
            leftSection={dark ? <IconSun size={16} /> : <IconMoon size={16} />}
            onClick={() => toggleColorScheme()}
          >
            {dark ? t("lightTheme") : t("darkTheme")}
          </Menu.Item>
          <NotificationMenuItem />
          <Menu.Divider />
          <Menu.Item
            component="a"
            href="/open-monitor"
            target="_blank"
            rel="noopener noreferrer"
            leftSection={<IconExternalLink size={16} />}
          >
            {nav("openMonitor")}
          </Menu.Item>
        </Menu.Dropdown>
      </Menu>
      {languageError && (
        <Text role="alert" c="red" size="xs">
          {t("languageError")}
        </Text>
      )}
    </>
  );
}

export function HeaderToolbar() {
  return (
    <Group gap="xs" wrap="nowrap" style={{ flexShrink: 0 }}>
      <PaletteTrigger />
      <ConnectionIndicator />
      <OverflowMenu />
    </Group>
  );
}
