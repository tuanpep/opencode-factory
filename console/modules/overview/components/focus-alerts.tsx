"use client";

import { Alert, List } from "@mantine/core";
import { useTranslations } from "next-intl";
import type { EpicSummary, RunHealth } from "opencode-factory/api";

import { IdLink } from "@/modules/ui/components/id-link";

export function FocusAlerts({
  stuck,
  stopped,
}: {
  stuck: RunHealth[];
  stopped: EpicSummary[];
}) {
  const t = useTranslations("Overview");
  if (stuck.length === 0 && stopped.length === 0) return null;

  if (stuck.length + stopped.length === 1) {
    const run = stuck[0];
    if (run) {
      return (
        <Alert
          color="orange"
          title={t("stuckRun", { issue: run.issue })}
          mb="md"
        >
          {run.stuck} <IdLink href={`/runs/${run.id}`}>{run.id}</IdLink>
        </Alert>
      );
    }
    const epic = stopped[0];
    return (
      <Alert
        color="orange"
        title={t("stoppedEpic", { epic: epic.state.epic })}
        mb="md"
      >
        <IdLink href={`/epics/${epic.state.epic}`}>{epic.state.title}</IdLink>
      </Alert>
    );
  }

  return (
    <Alert color="orange" title={t("needsAttention")} mb="md">
      <List size="sm" spacing="xs">
        {stuck.map((run) => (
          <List.Item key={run.id}>
            {t("stuckRun", { issue: run.issue })} — {run.stuck}{" "}
            <IdLink href={`/runs/${run.id}`}>{run.id}</IdLink>
          </List.Item>
        ))}
        {stopped.map((epic) => (
          <List.Item key={epic.state.epic}>
            {t("stoppedEpic", { epic: epic.state.epic })} —{" "}
            <IdLink href={`/epics/${epic.state.epic}`}>
              {epic.state.title}
            </IdLink>
          </List.Item>
        ))}
      </List>
    </Alert>
  );
}
