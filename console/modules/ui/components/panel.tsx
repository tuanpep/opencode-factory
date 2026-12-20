"use client";

import { Box, Group, Title } from "@mantine/core";
import type { ReactNode } from "react";

import { Count } from "./page-title";

/**
 * One surface: a white panel with a hairline border. The header row holds a sentence-case title,
 * a count pill, and an optional aside. Bodies are flush; rows draw their own dividers.
 */
export function Panel({
  title,
  count,
  aside,
  children,
  padded = false,
  testId,
}: {
  title: ReactNode;
  count?: number | undefined;
  aside?: ReactNode;
  children: ReactNode;
  /** Pad the body, for content that is not a list or table. */
  padded?: boolean;
  testId?: string;
}) {
  return (
    <Box className="panel" data-testid={testId} style={{ minWidth: 0 }}>
      <Box className="panel-head">
        <Title order={2}>
          <Group gap="xs" component="span" wrap="nowrap">
            {title}
            {count !== undefined && <Count value={count} />}
          </Group>
        </Title>
        {aside}
      </Box>
      <Box p={padded ? "sm" : 0}>{children}</Box>
    </Box>
  );
}
