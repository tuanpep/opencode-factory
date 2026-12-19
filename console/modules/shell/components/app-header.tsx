"use client";

import {
  ActionIcon,
  NativeSelect,
  Text,
  useComputedColorScheme,
  useMantineColorScheme,
} from "@mantine/core";
import { useMounted } from "@mantine/hooks";
import { IconMoon, IconSun } from "@tabler/icons-react";
import { useLocale, useTranslations } from "next-intl";
import Link from "next/link";
import { useState, useTransition } from "react";

import { setLocale } from "@/lib/i18n/actions";

import { AppNav } from "./app-nav";
import { ConnectionIndicator } from "./connection-indicator";
import classes from "./shell.module.css";

export function AppHeader() {
  const t = useTranslations("App");
  const locale = useLocale();
  const [pending, startTransition] = useTransition();
  const [languageError, setLanguageError] = useState(false);
  const mounted = useMounted();
  // The scheme follows the system, like the monitor, until the toggle pins one.
  const { toggleColorScheme } = useMantineColorScheme();
  const dark =
    useComputedColorScheme("light", { getInitialValueInEffect: true }) ===
    "dark";

  return (
    <>
      <a href="#main-content" className={classes.skip}>
        {t("skipToContent")}
      </a>
      <header className={classes.top}>
        <Link href="/" className={classes.brand}>
          <span className={classes.mark} aria-hidden>
            F
          </span>
          {t("name")}
        </Link>
        <AppNav />
        <span className={classes.spacer} />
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
      </header>
      {languageError && (
        <Text role="alert" c="red" size="sm" px="md" pt="xs">
          {t("languageError")}
        </Text>
      )}
    </>
  );
}
