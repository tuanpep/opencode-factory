"use client";

import { Box } from "@mantine/core";
import type { ReactNode } from "react";

/** Search and filters below module tabs. */
export function CollectionToolbar({ children }: { children: ReactNode }) {
  return (
    <Box
      mb="md"
      pb="sm"
      style={{ borderBottom: "1px solid var(--antd-color-border-secondary)" }}
    >
      {children}
    </Box>
  );
}
