import type {
  BoardResponse,
  ChildState,
  EpicSummary,
  RunHealth,
} from "opencode-factory/api";

import { epicHasActiveRun, epicOfIssue } from "./epic";

/**
 * What needs a person, in the order to look at it. One pure function: the Now
 * screen, the tab badge, and notifications all read it. Runs may carry the
 * optional `permission` and `retry` activity fields; nothing here needs them.
 */
type ExistingKind =
  | "permission"
  | "stuck"
  | "epic-stopped"
  | "approval"
  | "hold-failure"
  | "hold-approval"
  | "ship"
  | "hold-retry";

export type AttentionKind = ExistingKind | "phase-wait";

/** Lower comes first. A retry hold is last: Factory clears it itself. */
const ORDER: Record<AttentionKind, number> = {
  permission: 0,
  stuck: 1,
  "epic-stopped": 2,
  approval: 3,
  "hold-failure": 4,
  "hold-approval": 5,
  ship: 6,
  "phase-wait": 7,
  "hold-retry": 8,
};

type PhaseWait = NonNullable<BoardResponse["attention"]>[number];

interface AttentionRow {
  /** Stable key, unique across kinds. */
  id: string;
  issue?: string;
  epic?: string;
  /** ISO time the item began waiting, when known. */
  since?: string;
  href: string;
}

export type AttentionItem = AttentionRow &
  (
    | {
        kind: ExistingKind;
        /** Text from runs, holds, and checks is untrusted: render it as text. */
        reason: string;
      }
    | ({ kind: "phase-wait" } & Pick<
        PhaseWait,
        "issue" | "phase" | "reason" | "action" | "cause" | "runId"
      >)
  );

export interface AttentionInput {
  board?: Pick<BoardResponse, "approvals" | "attention"> | undefined;
  runs?: readonly RunHealth[] | undefined;
  epics?: readonly EpicSummary[] | undefined;
  /** `autoApprove` in the committed config: Factory decides approvals and fixes pull requests itself. */
  autoApprove?: boolean | undefined;
}

const time = (value: string | undefined): number => {
  const parsed = value ? Date.parse(value) : NaN;
  return Number.isFinite(parsed) ? parsed : Number.POSITIVE_INFINITY;
};

const issueHref = (id: string) => `/issues/${encodeURIComponent(id)}`;
const runHref = (id: string) => `/runs/${encodeURIComponent(id)}`;
const epicHref = (id: string) => `/epics/${encodeURIComponent(id)}`;

function runItems(runs: readonly RunHealth[]): AttentionItem[] {
  return runs.flatMap((run): AttentionItem[] => {
    const activity = run.activity;
    if (activity?.permission || activity?.state === "blocked") {
      const action = activity.permission?.action ?? "request";
      return [
        {
          id: `permission:${run.id}`,
          kind: "permission",
          issue: run.issue,
          reason: `Waiting on permission ${action}; a headless run cannot answer it`,
          since: activity.permission?.at ?? activity.updatedAt,
          href: runHref(run.id),
        },
      ];
    }
    if (run.stuck) {
      return [
        {
          id: `stuck:${run.id}`,
          kind: "stuck",
          issue: run.issue,
          reason: run.stuck,
          since: run.startedAt,
          href: runHref(run.id),
        },
      ];
    }
    return [];
  });
}

function approvalItems(approvals: BoardResponse["approvals"]): AttentionItem[] {
  return approvals
    .filter((approval) => approval.status === "pending")
    .map((approval) => {
      const { issue, phase, to, reason } = approval.report;
      return {
        id: `approval:${approval.id}`,
        kind: "approval" as const,
        issue,
        reason: reason
          ? `Approval for ${phase} to ${to}: ${reason}`
          : `Approval for ${phase} to ${to}`,
        since: approval.requestedAt,
        href: issueHref(issue),
      };
    });
}

function holdKind(child: ChildState): ExistingKind {
  if (child.holdRetry) return "hold-retry";
  return child.holdKind === "approval" ? "hold-approval" : "hold-failure";
}

function epicItems(
  epics: readonly EpicSummary[],
  autoApprove: boolean,
  runs: readonly RunHealth[],
): AttentionItem[] {
  const items: AttentionItem[] = [];
  for (const summary of epics) {
    const { state } = summary;
    const epic = state.epic;
    // A child run in flight means work is happening even when no auto process holds the epic.
    const active = epicHasActiveRun(summary, runs);
    if (summary.stopped && !active) {
      items.push({
        id: `epic-stopped:${epic}`,
        kind: "epic-stopped",
        epic,
        reason: "Epic stopped: no process runs it",
        href: epicHref(epic),
      });
    }
    for (const child of Object.values(state.children)) {
      if (!child.hold || child.merged || child.dropped) continue;
      const kind = holdKind(child);
      // A decision autoApprove makes on its own does not need a person.
      if (kind === "hold-approval" && autoApprove) continue;
      const item: AttentionItem = {
        id: `hold:${epic}:${child.issue}`,
        kind,
        issue: child.issue,
        epic,
        reason: child.hold,
        href: issueHref(child.issue),
      };
      if (child.heldAt) item.since = child.heldAt;
      items.push(item);
    }
    const ship = state.ship;
    const fixing =
      ship?.status === "fixing" ||
      (ship?.fixIssue !== undefined &&
        runs.some((run) => run.issue === ship.fixIssue));
    if (
      ship &&
      !autoApprove &&
      !fixing &&
      ship.status !== "merged" &&
      ship.status !== "closed" &&
      (ship.checks === "failing" || ship.conflict || ship.baseCheck)
    ) {
      const parts: string[] = [];
      if (ship.checks === "failing") {
        const names = (ship.failing ?? []).map((check) => check.name);
        parts.push(
          names.length
            ? `checks failing: ${names.join(", ")}`
            : "checks failing",
        );
      }
      if (ship.conflict) parts.push("conflicts with its base");
      if (ship.baseCheck) parts.push("fails after merging its base");
      const item: AttentionItem = {
        id: `ship:${epic}`,
        kind: "ship",
        epic,
        reason: `Pull request ${parts.join("; ")}`,
        href: epicHref(epic),
      };
      if (ship.updatedAt) item.since = ship.updatedAt;
      items.push(item);
    }
  }
  return items;
}

/** Ranked attention items. Same input gives the same output; ties break by wait time, then id. */
export function rankAttention(
  input: AttentionInput,
  nowMs = Date.now(),
): AttentionItem[] {
  const runs = input.runs ?? [];
  const items = [
    ...runItems(runs),
    ...epicItems(input.epics ?? [], input.autoApprove ?? false, runs),
    ...approvalItems(input.board?.approvals ?? []),
  ];
  const waits = input.board?.attention ?? [];
  if (waits.length > 0) {
    // The queries refresh independently. Prefer existing rows and suppress waits while a run is active.
    const covered = new Set(runs.map((run) => run.issue));
    const genericHolds = new Map<string, number>();
    items.forEach((item, index) => {
      const key = item.issue ?? item.epic;
      // Legacy Auto records have no typed retry-limit hold; match only the scheduler's generic copy.
      if (
        item.issue &&
        item.kind === "hold-failure" &&
        /^\d+ (building|review) run\(s\) ended without an outcome; see factory status for logs\.$/.test(
          item.reason,
        )
      ) {
        genericHolds.set(item.issue, index);
      } else if (key) {
        covered.add(key);
      }
    });
    const epicByIssue = epicOfIssue(input.epics);
    for (const {
      issue,
      phase,
      reason,
      action,
      cause,
      retryAt,
      runId,
    } of waits) {
      if (covered.has(issue)) continue;
      if (reason === "backoff" && !(retryAt && Date.parse(retryAt) > nowMs))
        continue;
      const index = genericHolds.get(issue);
      const hold = index === undefined ? undefined : items[index];
      if (hold && (action !== "inspect-epic" || reason === "backoff")) continue;
      const epic =
        action === "inspect-epic"
          ? (hold?.epic ?? epicByIssue.get(issue))
          : undefined;
      // Only use evidence selected by the server; do not infer it from run history or session text.
      const row: AttentionItem = {
        id: hold?.id ?? `phase-wait:${issue}`,
        kind: "phase-wait",
        issue,
        phase,
        reason,
        action,
        ...(hold ? { epic: hold.epic, since: hold.since } : {}),
        ...(cause ? { cause } : {}),
        ...(runId ? { runId } : {}),
        href: epic ? epicHref(epic) : runId ? runHref(runId) : issueHref(issue),
      };
      if (index === undefined) items.push(row);
      else items[index] = row;
      covered.add(issue);
    }
  }
  return items.sort(
    (a, b) =>
      priority(a) - priority(b) ||
      // Oldest wait first; an item with no time sorts after the ones that have one.
      time(a.since) - time(b.since) ||
      a.id.localeCompare(b.id),
  );
}

function priority(item: AttentionItem): number {
  if (item.kind === "phase-wait") {
    if (item.reason === "backoff") return ORDER["hold-retry"];
    if (item.epic) return ORDER["hold-failure"];
  }
  return ORDER[item.kind];
}

/** How long an item has waited, in whole seconds, or undefined without a start time. */
export function waitingSeconds(
  item: AttentionItem,
  now: Date,
): number | undefined {
  const since = time(item.since);
  return Number.isFinite(since)
    ? Math.max(0, Math.round((now.getTime() - since) / 1000))
    : undefined;
}
