"use client";

import { Box, Group, Stack, Title } from "@mantine/core";

import { CollectionToolbar } from "@/modules/ui/components/collection-toolbar";
import type { ReactNode } from "react";
import { useEffect } from "react";

export type PageBodyMode = "scroll" | "fixed";

const scrollHostSelector = "[data-page-scroll-host]";

export function PageLayout({
  breadcrumbs,
  headerActions,
  actionRow,
  title,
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
          mb="sm"
          style={{ minHeight: 28 }}
        >
          <Box style={{ flex: 1, minWidth: 0 }}>{breadcrumbs}</Box>
          {headerActions && (
            <Group gap="xs" wrap="nowrap" style={{ flexShrink: 0 }}>
              {headerActions}
            </Group>
          )}
        </Group>
      )}

      {showTitleRow && (
        <Group
          justify="space-between"
          align="flex-end"
          wrap="wrap"
          mb={belowTitle ? "sm" : "lg"}
          gap="md"
        >
          <Stack gap={6}>
            {title !== undefined && <Title order={1}>{title}</Title>}
            {sub && (
              <Group gap="sm" c="dimmed" wrap="wrap">
                {sub}
              </Group>
            )}
          </Stack>
          {titleAside}
        </Group>
      )}

      {belowTitle && <Box mb="md">{belowTitle}</Box>}

      {actionRow && <CollectionToolbar>{actionRow}</CollectionToolbar>}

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
