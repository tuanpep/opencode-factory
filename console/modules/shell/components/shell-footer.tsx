"use client";

import { Group, Kbd, Text } from "@mantine/core";
import { useTranslations } from "next-intl";

import { DESTINATIONS } from "../lib/destinations";

/** One line: the read-only limit, and the keyboard chords. */
export function ShellFooter() {
  const t = useTranslations("Shell");
  return (
    <Group h="100%" px="md" justify="space-between" wrap="nowrap" gap="md">
      <Text size="xs" c="dimmed" style={{ overflowWrap: "anywhere" }}>
        {t("readOnly")}
      </Text>
      <Group gap={4} wrap="nowrap" visibleFrom="md" aria-hidden>
        <Text size="xs" c="dimmed">
          {t("chords")}
        </Text>
        {DESTINATIONS.map(({ chord }) => (
          <Kbd key={chord} size="xs">
            {chord}
          </Kbd>
        ))}
      </Group>
    </Group>
  );
}
