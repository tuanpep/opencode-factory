"use client";

import { Anchor, Paper, SimpleGrid, Text } from "@mantine/core";
import Link from "next/link";

export type KpiItem = {
  label: string;
  value: string | number;
  hot?: boolean;
  href?: string;
  /** Accessible name when the cell navigates (required with href). */
  linkLabel?: string;
};

function KpiCell({ item }: { item: KpiItem }) {
  const body = (
    <>
      <Text size="xs" c="dimmed" mb={4}>
        {item.label}
      </Text>
      <Text
        size="xl"
        fw={600}
        lh={1.2}
        ff="tabular-nums"
        c={item.hot ? "orange" : undefined}
        data-kpi={item.label}
        component="div"
      >
        {item.value}
      </Text>
    </>
  );

  if (item.href) {
    return (
      <Anchor
        component={Link}
        href={item.href}
        underline="never"
        aria-label={item.linkLabel ?? item.label}
        display="block"
        c="inherit"
      >
        <Paper
          withBorder
          p="md"
          radius="md"
          bg={item.hot ? "var(--mantine-color-orange-light)" : undefined}
        >
          {body}
        </Paper>
      </Anchor>
    );
  }

  return (
    <Paper
      withBorder
      p="md"
      radius="md"
      bg={item.hot ? "var(--mantine-color-orange-light)" : undefined}
    >
      {body}
    </Paper>
  );
}

/** Four headline tiles. Each tile that navigates opens the list behind the number. */
export function KpiStrip({ items }: { items: KpiItem[] }) {
  return (
    <SimpleGrid cols={{ base: 2, md: 4 }} spacing="sm">
      {items.map((item) => (
        <KpiCell key={item.label} item={item} />
      ))}
    </SimpleGrid>
  );
}
