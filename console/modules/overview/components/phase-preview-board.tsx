"use client";

import { Anchor, Paper, SimpleGrid, Text } from "@mantine/core";
import { useTranslations } from "next-intl";
import Link from "next/link";
import type { Board } from "opencode-factory/api";

import { PHASE_COLUMNS } from "@/lib/factory/status";

/** Phase counts that open the full board. Overview orients; the board is the scan surface. */
export function PhasePreviewBoard({ board: data }: { board: Board }) {
  const phase = useTranslations("Status");
  return (
    <SimpleGrid cols={{ base: 2, sm: 3, md: 6 }} spacing="sm">
      {PHASE_COLUMNS.map((name) => {
        const count = data.columns[name]?.length ?? 0;
        const label = phase(name);
        return (
          <Anchor
            key={name}
            component={Link}
            href="/board"
            underline="never"
            c="inherit"
            aria-label={`${label} ${count}`}
          >
            <Paper
              withBorder
              p="md"
              radius="md"
              bg={name === "done" ? "var(--antd-color-bg-inset)" : undefined}
            >
              <Text size="xs" c="dimmed" mb={4}>
                {label}
              </Text>
              <Text
                size="xl"
                fw={600}
                lh={1.2}
                ff="tabular-nums"
                c={count === 0 ? "dimmed" : undefined}
              >
                {count}
              </Text>
            </Paper>
          </Anchor>
        );
      })}
    </SimpleGrid>
  );
}
