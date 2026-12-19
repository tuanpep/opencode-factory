"use client";

import { useTranslations } from "next-intl";
import type { RunHealth } from "opencode-factory/api";

import { formatDuration } from "@/lib/factory/format";
import { CompactRunRow } from "@/modules/ui/components/compact-run-row";
import { ListPanel, ListRow } from "@/modules/ui/components/list-panel";
import { Empty } from "@/modules/ui/components/query-boundary";

/** Bordered compact list of active runs for overview-style hubs. */
export function CompactActiveRunsList({
  runs,
  max = 5,
}: {
  runs: RunHealth[];
  max?: number;
}) {
  const t = useTranslations("Overview");
  const tRuns = useTranslations("Runs");

  if (runs.length === 0) return <Empty>{tRuns("noneActive")}</Empty>;

  const visible = runs.slice(0, max);

  return (
    <ListPanel>
      {visible.map((run, index) => (
        <ListRow key={run.id} divider={index > 0} hot={!!run.stuck}>
          <CompactRunRow
            run={run}
            idleText={
              run.idleSeconds != null
                ? `${t("runIdle")} ${formatDuration(run.idleSeconds)}`
                : undefined
            }
          />
        </ListRow>
      ))}
    </ListPanel>
  );
}
