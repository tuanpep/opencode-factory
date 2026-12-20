"use client";

import { Group, Text } from "@mantine/core";
import { useTranslations } from "next-intl";
import Link from "next/link";
import type {
  BoardResponse,
  EpicSummary,
  RunHealth,
} from "opencode-factory/api";

import type { AttentionItem, AttentionKind } from "@/lib/factory/attention";
import type { FactoryStatus } from "@/lib/factory/status";
import { DecideButtons } from "@/modules/approvals/components/decide-buttons";
import { Empty } from "@/modules/ui/components/query-boundary";
import { RelativeTime } from "@/modules/ui/components/relative-time";
import { StatusBadge } from "@/modules/ui/components/status-badge";
import { StatusDot } from "@/modules/ui/components/status-dot";

import { describeAttention } from "../lib/attention-text";

const KIND_STATUS: Record<AttentionKind, FactoryStatus> = {
  permission: "permission",
  stuck: "stuck",
  "epic-stopped": "stuck",
  approval: "awaiting",
  "hold-failure": "held",
  "hold-approval": "held",
  ship: "failed",
  "hold-retry": "held-retrying",
};

/** The ranked queue, one line per item: dot, ID, reason, kind, age. The whole row links to where the item lives. */
export function AttentionQueue({
  items,
  runs,
  approvals,
  epics,
}: {
  items: readonly AttentionItem[];
  runs: readonly RunHealth[];
  approvals: BoardResponse["approvals"];
  epics: readonly EpicSummary[];
}) {
  const t = useTranslations("Now");
  if (items.length === 0) return <Empty flush>{t("attention.empty")}</Empty>;
  return (
    <ul style={{ listStyle: "none", margin: 0, padding: 0 }}>
      {items.map((item, index) => {
        const text = describeAttention(item, { runs, approvals, epics });
        const id = item.issue ?? item.epic ?? "";
        const reason = t(`attention.${text.key}`, text.values);
        const approval =
          item.kind === "approval"
            ? approvals.find((entry) => `approval:${entry.id}` === item.id)
            : undefined;
        return (
          <li
            key={item.id}
            style={{
              display: "flex",
              alignItems: "center",
              ...(index > 0
                ? { borderTop: "1px solid var(--antd-color-border-secondary)" }
                : {}),
            }}
          >
            <Link
              href={item.href}
              className="row-link"
              data-attention={item.kind}
              style={{
                padding: "6px var(--mantine-spacing-md)",
                flex: 1,
                minWidth: 0,
              }}
            >
              <Group gap="sm" wrap="nowrap">
                <StatusDot status={KIND_STATUS[item.kind]} />
                {id && (
                  <Text
                    className="mono"
                    fz="sm"
                    fw={600}
                    c="var(--mantine-color-anchor)"
                  >
                    {id}
                  </Text>
                )}
                <Text size="sm" className="truncate" title={reason} flex={1}>
                  {reason}
                </Text>
                <StatusBadge status={KIND_STATUS[item.kind]} />
                {item.since && (
                  <RelativeTime iso={item.since} size="xs" c="dimmed" />
                )}
              </Group>
            </Link>
            {approval && (
              <div style={{ paddingRight: "var(--mantine-spacing-md)" }}>
                <DecideButtons
                  approval={approval}
                  runActive={runs.some((run) => run.issue === item.issue)}
                />
              </div>
            )}
          </li>
        );
      })}
    </ul>
  );
}
