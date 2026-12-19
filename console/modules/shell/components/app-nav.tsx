"use client";

import { Divider, NavLink, Stack, Text } from "@mantine/core";
import {
  IconActivity,
  IconChartBar,
  IconExternalLink,
  IconGitPullRequest,
  IconHome,
  IconLayoutKanban,
  IconPlayerPlay,
  IconRoute,
  IconStack2,
  type Icon,
} from "@tabler/icons-react";
import { useTranslations } from "next-intl";
import Link from "next/link";
import { usePathname } from "next/navigation";

import {
  CLASSIC,
  DESTINATIONS,
  isActive,
  type DestinationKey,
} from "../lib/destinations";

export { isActive };

const ICONS: Record<DestinationKey | "board" | "epics", Icon> = {
  now: IconHome,
  flow: IconRoute,
  runs: IconPlayerPlay,
  ship: IconGitPullRequest,
  insights: IconChartBar,
  activity: IconActivity,
  board: IconLayoutKanban,
  epics: IconStack2,
};

export function AppNav({ onNavigate }: { onNavigate?: () => void }) {
  const t = useTranslations("Nav");
  const pathname = usePathname();
  const item = (href: string, key: keyof typeof ICONS, hint?: string) => {
    const active = isActive(pathname, href);
    const Glyph = ICONS[key];
    return (
      <NavLink
        key={href}
        component={Link}
        href={href}
        label={t(key)}
        leftSection={<Glyph size={18} stroke={1.6} />}
        rightSection={
          hint ? (
            <Text span size="xs" c="dimmed" className="mono" aria-hidden>
              {hint}
            </Text>
          ) : undefined
        }
        active={active}
        aria-current={active ? "page" : undefined}
        aria-keyshortcuts={hint ? `g ${hint}` : undefined}
        onClick={onNavigate}
      />
    );
  };
  return (
    <nav aria-label={t("label")}>
      <Stack gap={4}>
        {DESTINATIONS.map(({ href, key, chord }) => item(href, key, chord))}
        <Divider my="xs" label={t("classic")} labelPosition="left" />
        {CLASSIC.map(({ href, key }) => item(href, key))}
        <NavLink
          component="a"
          href="/open-monitor"
          target="_blank"
          rel="noopener noreferrer"
          label={t("openMonitor")}
          description={t("openMonitorHint")}
          leftSection={<IconExternalLink size={18} stroke={1.6} />}
          onClick={onNavigate}
        />
      </Stack>
    </nav>
  );
}
