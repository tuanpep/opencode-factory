"use client";

import { Group, Stack, Text } from "@mantine/core";
import { useTranslations } from "next-intl";
import type { OpenEpic } from "opencode-factory/api";

import { useOpenEpics } from "@/lib/factory/queries";
import { IdLink } from "@/modules/ui/components/id-link";
import { Panel } from "@/modules/ui/components/panel";
import { QueryBoundary } from "@/modules/ui/components/query-boundary";
import { StatusBadge } from "@/modules/ui/components/status-badge";

/** Queued for epics Factory has not started; otherwise the auto state decides. */
function epicState(epic: OpenEpic): string {
  if (!epic.started) return "queued";
  if (epic.running) return "running";
  if (epic.stopped) return "stopped";
  return "waiting";
}

/** Open Beads epics, including ones still waiting for `factory auto`; each links to its wave view. */
export function OpenEpics() {
  const t = useTranslations("Flow");
  const query = useOpenEpics();
  return (
    <QueryBoundary query={query}>
      {(list) => (
        <Panel
          title={t("openEpics.title")}
          count={list.length}
          testId="open-epics"
        >
          {list.length === 0 ? (
            <Text size="sm" c="dimmed" p="md">
              {t("openEpics.empty")}
            </Text>
          ) : (
            <Stack
              gap={0}
              component="ul"
              style={{
                listStyle: "none",
                margin: 0,
                padding: 0,
                maxHeight: "min(240px, 30vh)",
                overflowY: "auto",
                overscrollBehavior: "contain",
              }}
            >
              {list.map((epic, index) => (
                <li
                  key={epic.id}
                  data-open-epic={epic.id}
                  style={
                    index > 0
                      ? {
                          borderTop:
                            "1px solid var(--antd-color-border-secondary)",
                        }
                      : undefined
                  }
                >
                  <Group gap="xs" wrap="wrap" px="md" py={8} align="center">
                    <IdLink href={`/epics/${encodeURIComponent(epic.id)}`}>
                      {epic.id}
                    </IdLink>
                    <StatusBadge status={epicState(epic)} />
                    <Text
                      size="sm"
                      flex={1}
                      lineClamp={1}
                      title={epic.title}
                      style={{ minWidth: 0, overflowWrap: "anywhere" }}
                    >
                      {epic.title}
                    </Text>
                    <Text size="xs" c="dimmed" style={{ whiteSpace: "nowrap" }}>
                      {t("openEpics.children", {
                        open: epic.openChildren,
                        total: epic.totalChildren,
                      })}
                    </Text>
                  </Group>
                </li>
              ))}
            </Stack>
          )}
        </Panel>
      )}
    </QueryBoundary>
  );
}
