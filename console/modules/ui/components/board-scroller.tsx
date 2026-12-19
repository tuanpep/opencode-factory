"use client";

import { Box } from "@mantine/core";
import type { ReactNode } from "react";

/** Horizontally scrollable phase columns. Height is bounded so each column can scroll its cards. */
export function BoardScroller({ children }: { children: ReactNode }) {
  return (
    <Box
      flex={1}
      mih={280}
      style={{
        minHeight: 0,
        height: "100%",
        overflowX: "auto",
        overflowY: "hidden",
        display: "flex",
        gap: "var(--mantine-spacing-sm)",
        alignItems: "stretch",
        paddingBottom: 6,
      }}
    >
      {children}
    </Box>
  );
}
