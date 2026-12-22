"use client";

import { Anchor, Group, Text } from "@mantine/core";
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
import {
  StatusBadge,
  useStatusLabel,
} from "@/modules/ui/components/status-badge";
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
  "phase-wait": "held",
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
  const phaseLabel = useStatusLabel();
  if (items.length === 0) return <Empty flush>{t("attention.empty")}</Empty>;
  return (
    <ul style={{ listStyle: "none", margin: 0, padding: 0 }}>
      {items.map((item, index) => {
        const text = describeAttention(item, {
          runs,
          approvals,
          epics,
          phaseLabel,
        });
        const id = item.issue ?? item.epic ?? "";
        const reason = t(`attention.${text.key}`, text.values);
        const status =
          item.kind === "phase-wait" && item.reason === "backoff"
            ? "held-retrying"
            : KIND_STATUS[item.kind];
        const approval =
          item.kind === "approval"
            ? approvals.find((entry) => `approval:${entry.id}` === item.id)
            : undefined;
        const evidenceHref =
          item.kind === "phase-wait" && item.runId
            ? `/runs/${encodeURIComponent(item.runId)}`
            : undefined;
        return (
          <li
            key={item.id}
            className="attention-row"
            style={
              index > 0
                ? { borderTop: "1px solid var(--antd-color-border-secondary)" }
                : undefined
            }
          >
            <Link
              href={item.href}
              className="row-link attention-link"
              data-attention={item.kind}
            >
              <Group className="attention-content" gap="sm" wrap="nowrap">
                <StatusDot status={status} />
                {id && (
                  <Text
                    className="mono"
                    fz="sm"
                    fw={600}
                    c="var(--mantine-color-anchor)"
                    style={
                      item.kind === "phase-wait"
                        ? { overflowWrap: "anywhere", minWidth: 0 }
                        : { whiteSpace: "nowrap" }
                    }
                  >
                    {id}
                  </Text>
                )}
                <Text
                  className="attention-reason"
                  size="sm"
                  flex={1}
                  title={reason}
                  style={{ overflowWrap: "anywhere", minWidth: 0 }}
                >
                  {reason}
                </Text>
                <StatusBadge status={status} />
                {item.since && (
                  <RelativeTime
                    iso={item.since}
                    size="xs"
                    c="dimmed"
                    style={{ whiteSpace: "nowrap" }}
                  />
                )}
              </Group>
            </Link>
            {evidenceHref && evidenceHref !== item.href && (
              <div className="attention-actions">
                <Anchor
                  component={Link}
                  href={evidenceHref}
                  size="sm"
                  aria-label={t("attention.primaryEvidenceFor", { issue: id })}
                >
                  {t("attention.primaryEvidence")}
                </Anchor>
              </div>
            )}
            {approval && (
              <div className="attention-actions">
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
