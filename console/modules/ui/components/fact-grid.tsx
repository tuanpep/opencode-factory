"use client";

import { SimpleGrid, Stack, Text } from "@mantine/core";
import type { ReactNode } from "react";

export function Fact({
  label,
  wide = false,
  children,
}: {
  label: string;
  wide?: boolean;
  children: ReactNode;
}) {
  return (
    <Stack gap={2} style={{ gridColumn: wide ? "1 / -1" : undefined }}>
      <Text size="xs" c="dimmed">
        {label}
      </Text>
      <Text
        component="div"
        size="sm"
        className="tnum"
        style={{ overflowWrap: "anywhere" }}
      >
        {children}
      </Text>
    </Stack>
  );
}

export function FactGrid({
  children,
  cols = { base: 1, xs: 2, sm: 3, md: 4 },
}: {
  children: ReactNode;
  cols?: { base?: number; xs?: number; sm?: number; md?: number };
}) {
  return (
    <SimpleGrid cols={cols} spacing="md" verticalSpacing="sm">
      {children}
    </SimpleGrid>
  );
}

/** Facts as one horizontal strip: a hairline panel, each fact set off by a divider. Wraps when narrow. */
export function FactStrip({ children }: { children: ReactNode }) {
  return <div className="panel fact-strip">{children}</div>;
}
