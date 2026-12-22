import type { ApiEventMap, Approval } from "opencode-factory/api";

import type { AttentionItem } from "./attention";
import type { StreamEntry } from "./events";

/** Items that need a person now. Retry holds and backoff do not count. */
export function attentionCount(items: readonly AttentionItem[]): number {
  return items.filter(
    (item) =>
      item.kind !== "hold-retry" &&
      !(item.kind === "phase-wait" && item.reason === "backoff"),
  ).length;
}

const COUNT_PREFIX = /^\(\d+\+?\)\s*/;

/** The tab title with the count in front, or the bare title when nothing needs a person. */
export function tabTitle(title: string, count: number): string {
  const base = title.replace(COUNT_PREFIX, "");
  if (count <= 0) return base;
  return `(${count > 99 ? "99+" : count}) ${base}`;
}

/** A small SVG favicon as a data URL: a dot, red with the count when something needs a person, else green. */
export function faviconHref(count: number): string {
  const label = count > 99 ? "99+" : String(count);
  const svg =
    count > 0
      ? `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 32 32"><circle cx="16" cy="16" r="15" fill="#e03131"/><text x="16" y="21.5" font-family="sans-serif" font-size="${label.length > 2 ? 12 : label.length > 1 ? 16 : 20}" font-weight="700" fill="#fff" text-anchor="middle">${label}</text></svg>`
      : `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 32 32"><circle cx="16" cy="16" r="15" fill="#2f9e44"/></svg>`;
  return `data:image/svg+xml,${encodeURIComponent(svg)}`;
}

export const NOTIFY_KEY = "factory-console-notify";

export interface KeyValueStore {
  getItem(key: string): string | null;
  setItem(key: string, value: string): void;
}

/** The stored opt-in. Off unless the person turned it on. */
export function readOptIn(
  store: Pick<KeyValueStore, "getItem"> | undefined,
): boolean {
  try {
    return store?.getItem(NOTIFY_KEY) === "on";
  } catch {
    return false;
  }
}

export function writeOptIn(
  store: Pick<KeyValueStore, "setItem"> | undefined,
  on: boolean,
): void {
  try {
    store?.setItem(NOTIFY_KEY, on ? "on" : "off");
  } catch {
    // Storage may be blocked; the choice then lasts for this page only.
  }
}

export type NotifyKind = "approvalRequested" | "runStuck" | "runPermission";

/** What to tell the person. The strings come from the `Notify` messages; values may be untrusted text. */
export interface NotifySpec {
  kind: NotifyKind;
  values: Record<string, string>;
  /** Same tag, same notification: a repeat replaces it. */
  tag: string;
  href: string;
}

/** The notification a stream event calls for, or undefined: only three events interrupt a person. */
export function notificationFor(entry: StreamEntry): NotifySpec | undefined {
  switch (entry.event) {
    case "approval.requested": {
      const data = entry.data as Approval;
      return {
        kind: "approvalRequested",
        values: {
          issue: data.report.issue,
          phase: data.report.phase,
          to: data.report.to ?? "",
        },
        tag: `approval:${data.id}`,
        href: `/issues/${encodeURIComponent(data.report.issue)}`,
      };
    }
    case "run.stuck": {
      const data = entry.data as ApiEventMap["run.stuck"];
      return {
        kind: "runStuck",
        values: { issue: data.issue },
        tag: `stuck:${data.run}`,
        href: `/runs/${encodeURIComponent(data.run)}`,
      };
    }
    case "run.permission": {
      const data = entry.data as ApiEventMap["run.permission"];
      return {
        kind: "runPermission",
        values: { issue: data.issue, action: data.permission.action },
        tag: `permission:${data.run}`,
        href: `/runs/${encodeURIComponent(data.run)}`,
      };
    }
    default:
      return undefined;
  }
}

export interface NotifyEnv {
  /** The person's stored choice. */
  optIn: boolean;
  /** `Notification.permission`, or undefined where the browser has no notifications. */
  permission: "default" | "denied" | "granted" | undefined;
}

/** Notifications fire only after opt-in and a granted browser permission. */
export function canNotify(env: NotifyEnv): boolean {
  return env.optIn && env.permission === "granted";
}

/** Sends what the new entries call for, once each, and only when `canNotify`. Returns how many it sent. */
export function deliverNotifications(
  entries: readonly StreamEntry[],
  env: NotifyEnv,
  send: (spec: NotifySpec) => void,
): number {
  if (!canNotify(env)) return 0;
  let sent = 0;
  for (const entry of entries) {
    const spec = notificationFor(entry);
    if (!spec) continue;
    send(spec);
    sent += 1;
  }
  return sent;
}
