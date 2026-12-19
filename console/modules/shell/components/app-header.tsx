"use client";

import {
  ActionIcon,
  Anchor,
  Group,
  NativeSelect,
  Text,
  ThemeIcon,
  useComputedColorScheme,
  useMantineColorScheme,
} from "@mantine/core";
import { useMounted } from "@mantine/hooks";
import { IconMoon, IconSun } from "@tabler/icons-react";
import { useLocale, useTranslations } from "next-intl";
import Link from "next/link";
import { useState, useTransition } from "react";

import { setLocale } from "@/lib/i18n/actions";

import { ConnectionIndicator } from "./connection-indicator";

export function BrandLink() {
  const t = useTranslations("App");
  return (
    <Anchor
      component={Link}
      href="/"
      underline="never"
      fw={650}
      c="var(--f-fg)"
    >
      <Group gap="xs" wrap="nowrap">
        <ThemeIcon size={28} radius="sm" color="teal" variant="filled">
          F
        </ThemeIcon>
        {t("name")}
      </Group>
    </Anchor>
  );
}

export function HeaderToolbar() {
  const t = useTranslations("App");
  const locale = useLocale();
  const [pending, startTransition] = useTransition();
  const [languageError, setLanguageError] = useState(false);
  const mounted = useMounted();
  const { toggleColorScheme } = useMantineColorScheme();
  const dark =
    useComputedColorScheme("light", { getInitialValueInEffect: true }) ===
    "dark";

  return (
    <>
      <Group gap="xs" wrap="nowrap">
        <NativeSelect
          aria-label={t("language")}
          value={locale}
          disabled={!mounted || pending}
          size="xs"
          w={110}
          data={[
            { value: "vi", label: "Tiếng Việt" },
            { value: "en", label: "English" },
          ]}
          onChange={(event) => {
            const nextLocale = event.currentTarget.value;
            setLanguageError(false);
            startTransition(async () => {
              try {
                await setLocale(nextLocale);
              } catch {
                setLanguageError(true);
              }
            });
          }}
        />
        <ActionIcon
          onClick={() => toggleColorScheme()}
          aria-label={dark ? t("lightTheme") : t("darkTheme")}
        >
          {dark ? <IconSun size={16} /> : <IconMoon size={16} />}
        </ActionIcon>
        <ConnectionIndicator />
      </Group>
      {languageError && (
        <Text role="alert" c="red" size="sm">
          {t("languageError")}
        </Text>
      )}
    </>
  );
}
