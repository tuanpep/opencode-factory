"use client";

import { Box, Group, Text } from "@mantine/core";
import { useTranslations } from "next-intl";
import Link from "next/link";
import { usePathname } from "next/navigation";

import {
  DESTINATIONS,
  isActive,
  type DestinationKey,
} from "../lib/destinations";
import { AttentionPill } from "./attention-badge";

export { isActive };

/** The six destinations as horizontal tabs. Scrolls sideways on a narrow screen. */
export function AppNav() {
  const t = useTranslations("Nav");
  const pathname = usePathname();
  const item = (href: string, key: DestinationKey, chord: string) => {
    // An epic's page belongs to Flow.
    const active =
      isActive(pathname, href) ||
      (href === "/flow" && isActive(pathname, "/epics"));
    return (
      <Box
        key={href}
        component={Link}
        href={href}
        className="console-tab"
        data-active={active || undefined}
        aria-current={active ? "page" : undefined}
        aria-keyshortcuts={`g ${chord}`}
      >
        <Group gap={6} wrap="nowrap" component="span">
          <Text span inherit>
            {t(key)}
          </Text>
          {key === "now" && <AttentionPill />}
        </Group>
      </Box>
    );
  };
  return (
    <Box component="nav" aria-label={t("label")} className="console-tabs">
      {DESTINATIONS.map(({ href, key, chord }) => item(href, key, chord))}
    </Box>
  );
}
