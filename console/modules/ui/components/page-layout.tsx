"use client";

import { Box, Group, Stack, Title } from "@mantine/core";

import type { ReactNode } from "react";
import { useEffect } from "react";

export type PageBodyMode = "scroll" | "fixed";

const scrollHostSelector = "[data-page-scroll-host]";

export function PageLayout({
  breadcrumbs,
  headerActions,
  actionRow,
  title,
  titleLines,
  sub,
  titleAside,
  belowTitle,
  body = "scroll",
  children,
}: {
  breadcrumbs?: ReactNode;
  headerActions?: ReactNode;
  /** Collection toolbar: filters and list actions below tabs. */
  actionRow?: ReactNode;
  title?: ReactNode;
  /** Maximum lines for a long page title before it ellipsizes. */
  titleLines?: number;
  sub?: ReactNode;
  /** Shown on the right of the title row (KPIs, primary actions). */
  titleAside?: ReactNode;
  /** Full-width band directly under the title block (status strip, module tabs). */
  belowTitle?: ReactNode;
  body?: PageBodyMode;
  children: ReactNode;
}) {
  useEffect(() => {
    const host = document.querySelector<HTMLElement>(scrollHostSelector);
    if (!host) return;
    const previous = host.style.overflow;
    if (body === "fixed") host.style.overflow = "hidden";
    return () => {
      host.style.overflow = previous || "auto";
    };
  }, [body]);

  const showTitleRow = title !== undefined || titleAside !== undefined;

  return (
    <Stack
      gap={0}
      flex={body === "fixed" ? 1 : undefined}
      mih={body === "fixed" ? 0 : undefined}
      style={
        body === "fixed"
          ? { display: "flex", minHeight: 0, overflow: "hidden" }
          : undefined
      }
    >
      {(breadcrumbs || headerActions) && (
        <Group
          justify="space-between"
          align="center"
          wrap="nowrap"
          gap="md"
          mb="xs"
          style={{ minHeight: 24 }}
        >
          <Box style={{ flex: 1, minWidth: 0 }}>{breadcrumbs}</Box>
          {headerActions && (
            <Group gap="xs" wrap="nowrap" style={{ flexShrink: 0 }}>
              {headerActions}
            </Group>
          )}
        </Group>
      )}

      {(showTitleRow || actionRow) && (
        <Group
          align="center"
          wrap="wrap"
          mb={belowTitle ? "xs" : "sm"}
          gap="sm"
          style={{ minHeight: 32 }}
        >
          {title !== undefined && (
            <Title order={1} lineClamp={titleLines}>
              {title}
            </Title>
          )}
          {sub && (
            <Group gap="xs" c="dimmed" wrap="wrap" fz="xs">
              {sub}
            </Group>
          )}
          {actionRow && (
            <Box style={{ flex: "1 1 auto", minWidth: 0 }}>{actionRow}</Box>
          )}
          {titleAside && (
            <Group gap="sm" wrap="wrap" ml="auto">
              {titleAside}
            </Group>
          )}
        </Group>
      )}

      {belowTitle && <Box mb="sm">{belowTitle}</Box>}

      <Box
        flex={body === "fixed" ? 1 : undefined}
        mih={body === "fixed" ? 0 : undefined}
        style={
          body === "fixed"
            ? { display: "flex", flexDirection: "column", minHeight: 0 }
            : undefined
        }
      >
        {children}
      </Box>
    </Stack>
  );
}
