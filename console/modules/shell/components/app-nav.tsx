"use client";

import { NavLink, Stack } from "@mantine/core";
import {
  IconExternalLink,
  IconHome,
  IconLayoutKanban,
  IconPlayerPlay,
  IconStack2,
} from "@tabler/icons-react";
import { useTranslations } from "next-intl";
import Link from "next/link";
import { usePathname } from "next/navigation";

const ITEMS = [
  { href: "/", key: "overview", icon: IconHome },
  { href: "/board", key: "board", icon: IconLayoutKanban },
  { href: "/runs", key: "runs", icon: IconPlayerPlay },
  { href: "/epics", key: "epics", icon: IconStack2 },
] as const;

export function isActive(pathname: string | null, href: string): boolean {
  if (!pathname) return false;
  return href === "/"
    ? pathname === "/"
    : pathname === href || pathname.startsWith(`${href}/`);
}

export function AppNav({ onNavigate }: { onNavigate?: () => void }) {
  const t = useTranslations("Nav");
  const pathname = usePathname();
  return (
    <nav aria-label={t("label")}>
      <Stack gap={4}>
        {ITEMS.map(({ href, key, icon: Icon }) => {
          const active = isActive(pathname, href);
          return (
            <NavLink
              key={href}
              component={Link}
              href={href}
              label={t(key)}
              leftSection={<Icon size={18} stroke={1.6} />}
              active={active}
              aria-current={active ? "page" : undefined}
              onClick={onNavigate}
            />
          );
        })}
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
