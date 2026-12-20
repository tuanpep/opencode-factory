import type { EpicSummary, ShipState } from "opencode-factory/api";

export interface ShipRow {
  epic: string;
  title: string;
  ship: ShipState;
}

/** One row per epic that has a ship state: open pull requests first, then the finished ones; newest read first. */
export function shipRows(epics: readonly EpicSummary[]): ShipRow[] {
  const done = (ship: ShipState) =>
    ship.status === "merged" || ship.status === "closed";
  return epics
    .flatMap((summary) =>
      summary.state.ship
        ? [
            {
              epic: summary.state.epic,
              title: summary.state.title,
              ship: summary.state.ship,
            },
          ]
        : [],
    )
    .sort(
      (a, b) =>
        Number(done(a.ship)) - Number(done(b.ship)) ||
        (Date.parse(b.ship.updatedAt) || 0) -
          (Date.parse(a.ship.updatedAt) || 0) ||
        a.epic.localeCompare(b.epic),
    );
}

/** A link target worth following: http or https only. A check's details URL comes from GitHub; never trust the scheme. */
export function safeHttpUrl(value: string | undefined): string | undefined {
  if (!value) return undefined;
  try {
    const url = new URL(value);
    return url.protocol === "https:" || url.protocol === "http:"
      ? url.href
      : undefined;
  } catch {
    return undefined;
  }
}

export type ChecksTone = "success" | "danger" | "warning" | "neutral";

export function checksTone(checks: ShipState["checks"]): ChecksTone {
  switch (checks) {
    case "passing":
      return "success";
    case "failing":
      return "danger";
    case "pending":
      return "warning";
    default:
      return "neutral";
  }
}
