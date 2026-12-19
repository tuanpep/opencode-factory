"use client";

import { Box } from "@mantine/core";
import type { ReactNode } from "react";

/** Bordered stack for queue rows — one enclosure, proximity between items. */
export function ListPanel({
  children,
  component = "ul",
}: {
  children: ReactNode;
  component?: "ul" | "ol";
}) {
  return (
    <Box
      component={component}
      p={0}
      m={0}
      style={{
        listStyle: "none",
        border: "1px solid var(--antd-color-border-secondary)",
        borderRadius: "var(--mantine-radius-md)",
        background: "var(--antd-color-bg-container)",
        overflow: "hidden",
      }}
    >
      {children}
    </Box>
  );
}

export function ListRow({
  children,
  component = "li",
  hot,
  divider,
}: {
  children: ReactNode;
  component?: "li" | "div";
  hot?: boolean;
  /** Top rule between rows in a panel. */
  divider?: boolean;
}) {
  return (
    <Box
      component={component}
      px="md"
      py="sm"
      bg={hot ? "var(--mantine-color-orange-light)" : undefined}
      style={
        divider
          ? { borderTop: "1px solid var(--antd-color-border-secondary)" }
          : undefined
      }
    >
      {children}
    </Box>
  );
}
