"use client";

import { useMantineColorScheme, useComputedColorScheme } from "@mantine/core";
import {
  Spotlight,
  spotlight,
  type SpotlightActionData,
} from "@mantine/spotlight";
import { useQueryClient } from "@tanstack/react-query";
import {
  IconBug,
  IconGitBranch,
  IconMoon,
  IconPlayerPlay,
  IconRoute,
  IconSearch,
  IconSun,
} from "@tabler/icons-react";
import type {
  ActiveRunsResponse,
  BoardResponse,
  EpicsResponse,
  RunsResponse,
} from "opencode-factory/api";
import { useTranslations } from "next-intl";
import { useRouter } from "next/navigation";
import type { ReactNode } from "react";

import { keys } from "@/lib/factory/keys";
import type { DestinationKey } from "@/modules/shell/lib/destinations";

import { buildItems, matchItems, type PaletteKind } from "../lib/items";

const ICONS: Record<PaletteKind, ReactNode> = {
  screen: <IconRoute size={18} />,
  issue: <IconBug size={18} />,
  run: <IconPlayerPlay size={18} />,
  epic: <IconGitBranch size={18} />,
};

const THEME_ID = "action:toggle-scheme";

/** Ctrl+K (or Cmd+K) opens it. It reads the board, runs, and epics already in the query cache. */
export function CommandPalette() {
  const t = useTranslations("Command");
  const nav = useTranslations("Nav");
  const router = useRouter();
  const client = useQueryClient();
  const { setColorScheme } = useMantineColorScheme();
  const computed = useComputedColorScheme("light", {
    getInitialValueInEffect: true,
  });
  const dark = computed === "dark";

  // Built when the list renders, so it always reflects the cache as it is when the palette opens or the query changes.
  const filter = (search: string): SpotlightActionData[] => {
    const runs = client
      .getQueriesData<RunsResponse>({ queryKey: keys.runsAll() })
      .flatMap(([, data]) => data ?? []);
    const items = buildItems({
      board: client.getQueryData<BoardResponse>(keys.board()),
      activeRuns: client.getQueryData<ActiveRunsResponse>(keys.activeRuns()),
      runs,
      epics: client.getQueryData<EpicsResponse>(keys.epics()),
    });
    const matched = matchItems(items, search, {
      screenLabel: (key: DestinationKey) => nav(key),
    }).map((item): SpotlightActionData => ({
      id: item.id,
      label: item.screen ? nav(item.screen) : item.title,
      description:
        item.kind === "screen"
          ? t("kind.screen")
          : `${t(`kind.${item.kind}`)} ${item.code}`,
      leftSection: ICONS[item.kind],
      onClick: () => router.push(item.href),
    }));
    const theme: SpotlightActionData = {
      id: THEME_ID,
      label: dark ? t("lightTheme") : t("darkTheme"),
      description: t("action"),
      leftSection: dark ? <IconSun size={18} /> : <IconMoon size={18} />,
      onClick: () => setColorScheme(dark ? "light" : "dark"),
    };
    const q = search.trim().toLowerCase();
    const themeMatches =
      !q ||
      `${t("lightTheme")} ${t("darkTheme")} theme`.toLowerCase().includes(q);
    return themeMatches ? [...matched, theme] : matched;
  };

  return (
    <Spotlight
      actions={[]}
      limit={30}
      shortcut={["mod + K"]}
      nothingFound={t("nothingFound")}
      searchProps={{
        leftSection: <IconSearch size={18} />,
        placeholder: t("placeholder"),
      }}
      filter={(search) => filter(search)}
    />
  );
}

export function openCommandPalette() {
  spotlight.open();
}
