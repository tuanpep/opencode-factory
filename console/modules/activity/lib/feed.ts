import type {
  ApiEventMap,
  Approval,
  ChildState,
  FactoryEvent,
} from "opencode-factory/api";

import type { StreamEntry } from "@/lib/factory/events";
import {
  eventDecision,
  isReviewerRework,
  moveDestination,
  moveFindings,
  type EventDecision,
} from "@/lib/factory/event-decision";

export const KINDS = [
  "move",
  "approval",
  "qualification",
  "event",
  "run",
  "stuck",
  "permission",
  "retry",
  "epic",
  "ship",
] as const;
export type ActivityKind = (typeof KINDS)[number];

export const ACTORS = ["agent", "person", "automation"] as const;
export type ActivityActor = (typeof ACTORS)[number];

/** The message and its values for `Activity.item.<key>`. Values from events and runs are untrusted: render them as text. */
export interface ActivityText {
  key: string;
  values: Record<string, string>;
}

export const CHANNELS = ["terminal", "console", "auto"] as const;
export type ActivityChannel = (typeof CHANNELS)[number];

/** The channel a decision came through, when the data carries a known one. */
export function channelOf(value: unknown): ActivityChannel | undefined {
  return CHANNELS.find((channel) => channel === value);
}

export interface ActivityItem {
  /** Same fact, same key: a move or approval seen in `/events` and on the stream is one item. */
  key: string;
  /** Epoch milliseconds. */
  at: number;
  kind: ActivityKind;
  actor: ActivityActor;
  issue?: string | undefined;
  epic?: string | undefined;
  /** Where to go for more. */
  href: string;
  text: ActivityText;
  decision?: EventDecision;
  decisionReason?: string | undefined;
  findings?: string[];
  reviewerRework?: boolean;
  /** For a decision: terminal, console, or auto. */
  channel?: ActivityChannel | undefined;
}

const AUTOMATION_AGENTS = new Set(["factory-auto", "runner", "factory"]);
const AUTOMATION_SOURCES = new Set(["auto", "ship", "runner"]);

/** Who did it. Factory's own steps are automation, `person` and a named approver are people, the rest are agents. */
export function actorOf(input: {
  agent?: string | undefined;
  source?: string | undefined;
  approvedBy?: string | undefined;
}): ActivityActor {
  const { agent, source, approvedBy } = input;
  if (approvedBy) {
    if (/autoApprove|factory-auto/i.test(approvedBy)) return "automation";
    return "person";
  }
  if (agent === "person") return "person";
  if (
    (agent && AUTOMATION_AGENTS.has(agent)) ||
    (source && AUTOMATION_SOURCES.has(source))
  )
    return "automation";
  return "agent";
}

function approvalActor(
  channel: unknown,
  by: string | undefined,
): ActivityActor {
  if (channel === "auto") return "automation";
  if (channel === "console" || channel === "terminal") return "person";
  return actorOf({ approvedBy: by });
}

const ms = (iso: string | undefined): number => {
  const parsed = Date.parse(iso ?? "");
  return Number.isFinite(parsed) ? parsed : 0;
};

const issueHref = (issue: string) => `/issues/${encodeURIComponent(issue)}`;
const runHref = (run: string) => `/runs/${encodeURIComponent(run)}`;
const epicHref = (epic: string) => `/epics/${encodeURIComponent(epic)}`;

function moveText(input: {
  issue: string;
  phase?: string | undefined;
  outcome?: string | undefined;
  to?: string | undefined;
  reason?: string | undefined;
  station?: string | undefined;
}): ActivityText {
  const { issue, phase, outcome, to, reason, station } = input;
  const hasReason = reason ? "yes" : "no";
  if (to)
    return {
      key: "move",
      values: {
        issue,
        phase: phase ?? "",
        to,
        outcome: outcome ?? "",
        hasOutcome: outcome ? "yes" : "no",
        hasReason,
        reason: reason ?? "",
      },
    };
  return {
    key: "event",
    values: {
      issue,
      what: outcome ?? station ?? "",
      hasReason,
      reason: reason ?? "",
    },
  };
}

const moveKey = (e: {
  at: number;
  issue: string;
  outcome?: string | undefined;
  to?: string | undefined;
}) => `move:${e.at}:${e.issue}:${e.outcome ?? ""}:${e.to ?? ""}`;
const approvalKey = (id: string, status: string) => `approval:${id}:${status}`;

/** One line of `events.jsonl` as a feed item. */
export function fromFactoryEvent(event: FactoryEvent): ActivityItem {
  const at = ms(event.at ?? event.ts);
  const decision = eventDecision(event);
  const to = decision ? undefined : moveDestination(event);
  const approval =
    decision?.kind === "approval" && event.approval && event.status
      ? approvalKey(event.approval, event.status)
      : undefined;
  return {
    key:
      approval ??
      (to
        ? moveKey({ at, issue: event.issue, outcome: event.outcome, to })
        : JSON.stringify([
            decision?.kind ?? "event",
            at,
            event.issue,
            event.session,
            decision?.label,
            decision?.evidence,
            event.outcome,
            event.station,
            event.source,
          ])),
    at,
    kind: decision?.kind ?? (to ? "move" : "event"),
    actor:
      approval && (event.status === "rejected" || event.status === "failed")
        ? approvalActor(event.channel, event.agent)
        : actorOf({
            agent: event.agent,
            source: event.source,
            approvedBy:
              typeof event.approvedBy === "string"
                ? event.approvedBy
                : undefined,
          }),
    issue: event.issue,
    href: issueHref(event.issue),
    text: moveText({ ...event, to, station: event.station ?? event.source }),
    ...(decision ? { decision, decisionReason: event.reason } : {}),
    ...(to
      ? {
          findings: moveFindings(event),
          reviewerRework: isReviewerRework(event),
        }
      : {}),
    channel: channelOf(event.channel),
  };
}

function approvalText(approval: Approval, decided: boolean): ActivityText {
  const { issue, phase, to } = approval.report;
  return decided
    ? {
        key: "approvalDecided",
        values: {
          issue,
          status: approval.status,
          by: approval.decidedBy ?? "",
          hasBy: approval.decidedBy ? "yes" : "no",
        },
      }
    : { key: "approvalRequested", values: { issue, phase, to } };
}

function childState(child: ChildState): string {
  if (child.merged) return "merged";
  if (child.dropped) return "dropped";
  if (child.hold) return child.holdRetry ? "retrying" : "held";
  return "building";
}

/** One stream event as a feed item, or undefined for events that are not history (`run.activity`, `resync`). */
export function fromStreamEntry(entry: StreamEntry): ActivityItem | undefined {
  const base = (key: string) => (entry.id ? `stream:${entry.id}` : key);
  switch (entry.event) {
    case "phase.moved": {
      const data = entry.data as ApiEventMap["phase.moved"];
      const at = ms(data.at) || entry.at;
      return {
        key: moveKey({
          at,
          issue: data.issue,
          outcome: data.outcome,
          to: data.to,
        }),
        at,
        kind: "move",
        actor: actorOf(data),
        issue: data.issue,
        href: issueHref(data.issue),
        text: moveText({ ...data, phase: data.from }),
      };
    }
    case "approval.requested":
    case "approval.decided": {
      const data = entry.data as Approval;
      const decided = entry.event === "approval.decided";
      return {
        key: approvalKey(data.id, decided ? data.status : "pending"),
        at: decided
          ? ms(data.decidedAt) || entry.at
          : ms(data.requestedAt) || entry.at,
        kind: "approval",
        actor: decided ? approvalActor(data.channel, data.decidedBy) : "agent",
        issue: data.report.issue,
        href: issueHref(data.report.issue),
        text: approvalText(data, decided),
        channel: decided ? channelOf(data.channel) : undefined,
      };
    }
    case "run.started": {
      const data = entry.data as ApiEventMap["run.started"];
      return {
        key: base(`run.started:${data.id}`),
        at: ms(data.startedAt) || entry.at,
        kind: "run",
        actor: "automation",
        issue: data.issue,
        href: runHref(data.id),
        text: {
          key: "runStarted",
          values: { issue: data.issue, phase: data.phase },
        },
      };
    }
    case "run.ended": {
      const data = entry.data as ApiEventMap["run.ended"];
      return {
        key: base(`run.ended:${data.run}`),
        at: ms(data.record?.endedAt) || entry.at,
        kind: "run",
        actor: "automation",
        issue: data.issue,
        href: runHref(data.run),
        text: {
          key: "runEnded",
          values: {
            issue: data.issue,
            result: data.record?.result ?? "unknown",
          },
        },
      };
    }
    case "run.stuck": {
      const data = entry.data as ApiEventMap["run.stuck"];
      return {
        key: base(`run.stuck:${data.run}:${entry.at}`),
        at: entry.at,
        kind: "stuck",
        actor: "automation",
        issue: data.issue,
        href: runHref(data.run),
        text: {
          key: "runStuck",
          values: { issue: data.issue, reason: data.reason },
        },
      };
    }
    case "run.permission": {
      const data = entry.data as ApiEventMap["run.permission"];
      return {
        key: base(`run.permission:${data.run}:${data.permission.at}`),
        at: ms(data.permission.at) || entry.at,
        kind: "permission",
        actor: "agent",
        issue: data.issue,
        href: runHref(data.run),
        text: {
          key: "runPermission",
          values: { issue: data.issue, action: data.permission.action },
        },
      };
    }
    case "run.retry": {
      const data = entry.data as ApiEventMap["run.retry"];
      return {
        key: base(`run.retry:${data.run}:${data.retry.attempt}`),
        at: entry.at,
        kind: "retry",
        actor: "automation",
        issue: data.issue,
        href: runHref(data.run),
        text: {
          key: "runRetry",
          values: { issue: data.issue, attempt: String(data.retry.attempt) },
        },
      };
    }
    case "epic.child": {
      const data = entry.data as ApiEventMap["epic.child"];
      return {
        key: base(`epic.child:${data.epic}:${data.issue}:${entry.at}`),
        at: entry.at,
        kind: "epic",
        actor: "automation",
        issue: data.issue,
        epic: data.epic,
        href: epicHref(data.epic),
        text: {
          key: "epicChild",
          values: {
            issue: data.issue,
            epic: data.epic,
            state: childState(data.child),
          },
        },
      };
    }
    case "epic.ship": {
      const data = entry.data as ApiEventMap["epic.ship"];
      return {
        key: base(`epic.ship:${data.epic}:${entry.at}`),
        at: entry.at,
        kind: "ship",
        actor: "automation",
        epic: data.epic,
        href: epicHref(data.epic),
        text: {
          key: "epicShip",
          values: { epic: data.epic, status: data.ship.status },
        },
      };
    }
    default:
      return undefined;
  }
}

export const FEED_LIMIT = 500;

/** Seeded and live items, newest first, one per key. Prefer stored evidence when the stream lacks it. */
export function mergeFeed(
  ...lists: readonly (readonly ActivityItem[])[]
): ActivityItem[] {
  const seen = new Map<string, ActivityItem>();
  for (const list of lists)
    for (const item of list) {
      const prior = seen.get(item.key);
      if (
        !prior ||
        (!prior.decision && item.decision) ||
        (!prior.findings?.length && item.findings?.length)
      )
        seen.set(item.key, item);
    }
  return [...seen.values()]
    .sort((a, b) => b.at - a.at || a.key.localeCompare(b.key))
    .slice(0, FEED_LIMIT);
}

export interface ActivityFilters {
  issue: string;
  epic: string;
  kind: string;
  actor: string;
}

/** The URL filters. `issueEpic` maps an issue to its epic for items that do not carry one. */
export function filterFeed(
  items: readonly ActivityItem[],
  filters: ActivityFilters,
  issueEpic: ReadonlyMap<string, string>,
): ActivityItem[] {
  const needle = filters.issue.trim().toLowerCase();
  return items.filter((item) => {
    if (needle && !(item.issue ?? "").toLowerCase().includes(needle))
      return false;
    if (filters.kind && item.kind !== filters.kind) return false;
    if (filters.actor && item.actor !== filters.actor) return false;
    if (filters.epic) {
      const epic =
        item.epic ?? (item.issue ? issueEpic.get(item.issue) : undefined);
      if (epic !== filters.epic) return false;
    }
    return true;
  });
}
