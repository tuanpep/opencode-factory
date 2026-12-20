import type { QueryKey } from "@tanstack/react-query";

const ROOT = "factory";

// Keys are prefixes where the id may be missing, so `invalidateQueries` hits every child query.
export const keys = {
  root: (): QueryKey => [ROOT],
  health: (): QueryKey => [ROOT, "health"],
  board: (): QueryKey => [ROOT, "board"],
  activeRuns: (): QueryKey => [ROOT, "runs", "active"],
  runsAll: (): QueryKey => [ROOT, "runs", "list"],
  runs: (issue?: string, limit?: number): QueryKey => [
    ROOT,
    "runs",
    "list",
    { issue: issue ?? null, limit: limit ?? null },
  ],
  capacity: (): QueryKey => [ROOT, "capacity"],
  trace: (run?: string): QueryKey =>
    run ? [ROOT, "trace", run] : [ROOT, "trace"],
  epics: (): QueryKey => [ROOT, "epics"],
  epic: (id?: string): QueryKey => (id ? [ROOT, "epic", id] : [ROOT, "epic"]),
  issues: (id?: string): QueryKey =>
    id ? [ROOT, "issue", id] : [ROOT, "issue"],
  events: (issue?: string, limit?: number): QueryKey => [
    ROOT,
    "events",
    { issue: issue ?? null, limit: limit ?? null },
  ],
};
