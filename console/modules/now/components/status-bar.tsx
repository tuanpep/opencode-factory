"use client";

import type { UseQueryResult } from "@tanstack/react-query";
import type { CapacityResponse } from "opencode-factory/api";

import { useStale } from "@/lib/factory/live";
import {
  ErrorNotice,
  Loading,
  StaleMarker,
} from "@/modules/ui/components/query-boundary";

import type { Today } from "../lib/today";
import { CapacityStrip, type EpicCounts } from "./capacity-strip";
import { TodayRow } from "./today-row";

/**
 * One bar: capacity, then today's numbers. A half that loaded shows its numbers; the halves that failed share one
 * inline notice at the end, with one retry for both, so a single cause (often an outdated factory serve) is said once.
 */
export function StatusBar({
  capacity,
  stats,
  today,
  epics,
}: {
  capacity: UseQueryResult<CapacityResponse>;
  stats: UseQueryResult<unknown>;
  today: Today | undefined;
  epics?: EpicCounts | undefined;
}) {
  const stale = useStale();
  const failed = [capacity, stats].filter((query) => query.isError);
  const loading =
    (!capacity.isError && !capacity.data) || (!stats.isError && !today);
  return (
    <div className="panel status-bar" data-testid="status-bar">
      {capacity.data && (
        <CapacityStrip capacity={capacity.data} epics={epics} />
      )}
      {today && <TodayRow today={today} />}
      {loading && <Loading inline />}
      {failed.length > 0 && (
        <ErrorNotice
          inline
          error={failed[0]?.error}
          onRetry={() => {
            for (const query of failed) void query.refetch();
          }}
        />
      )}
      {stale && (
        <div className="status-seg">
          <StaleMarker />
        </div>
      )}
    </div>
  );
}
