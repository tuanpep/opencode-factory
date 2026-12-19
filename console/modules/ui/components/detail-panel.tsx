"use client";

import { Paper } from "@mantine/core";
import type { ReactNode } from "react";

/** Grouped read-only facts or metadata — border and sunk fill, no shadow. */
export function DetailPanel({
  children,
  padding = "md",
}: {
  children: ReactNode;
  padding?: "sm" | "md" | "lg";
}) {
  return (
    <Paper
      withBorder
      p={padding}
      radius="md"
      bg="var(--antd-color-bg-inset)"
      style={{ borderColor: "var(--antd-color-border-secondary)" }}
    >
      {children}
    </Paper>
  );
}
