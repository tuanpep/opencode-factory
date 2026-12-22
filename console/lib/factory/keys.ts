import type { QueryKey } from "@tanstack/react-query";

const ROOT = "factory";

// Keys are prefixes where the id may be missing, so `invalidateQueries` hits every child query.
export const keys = {
  root: (): QueryKey => [ROOT],
  health: (): QueryKey => [ROOT, "health"],
  // The attention query also serves as the invalidation prefix for the unscoped board.
  board: (): QueryKey => [ROOT, "board"],
  boardUnscoped: (): QueryKey => [ROOT, "board", "unscoped"],
  activeRuns: (): QueryKey => [ROOT, "runs", "active"],
  runsAll: (): QueryKey => [ROOT, "runs", "list"],
  runs: (issue?: string, limit?: number): QueryKey => [
    ROOT,
    "runs",
    "list",
    { issue: issue ?? null, limit: limit ?? null },
  ],
  capacity: (): QueryKey => [ROOT, "capacity"],
  approver: (): QueryKey => [ROOT, "approver"],
  trace: (run?: string): QueryKey =>
    run ? [ROOT, "trace", run] : [ROOT, "trace"],
  session: (run?: string): QueryKey =>
    run ? [ROOT, "session", run] : [ROOT, "session"],
  stats: (since?: string, by?: string): QueryKey =>
    since === undefined
      ? [ROOT, "stats"]
      : [ROOT, "stats", { since, by: by ?? "phase" }],
  epics: (): QueryKey => [ROOT, "epics"],
  openEpics: (): QueryKey => [ROOT, "open-epics"],
  epic: (id?: string): QueryKey => (id ? [ROOT, "epic", id] : [ROOT, "epic"]),
  issues: (id?: string): QueryKey =>
    id ? [ROOT, "issue", id] : [ROOT, "issue"],
  events: (issue?: string, limit?: number): QueryKey => [
    ROOT,
    "events",
    { issue: issue ?? null, limit: limit ?? null },
  ],
};
