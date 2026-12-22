import { describe, expect, it, vi } from "vitest";

import { approval } from "@/test-utils/fixtures";

import type { AttentionItem } from "./attention";
import type { StreamEntry } from "./events";
import {
  attentionCount,
  canNotify,
  deliverNotifications,
  faviconHref,
  NOTIFY_KEY,
  notificationFor,
  readOptIn,
  tabTitle,
  writeOptIn,
} from "./notify";

const item = (kind: "stuck" | "approval" | "hold-retry"): AttentionItem => ({
  id: kind,
  kind,
  reason: "",
  href: "/",
});

const entry = (event: StreamEntry["event"], data: unknown): StreamEntry => ({
  id: undefined,
  event,
  data,
  at: 0,
});

describe("the attention count", () => {
  it("counts what needs a person and skips retry holds and phase backoff", () => {
    expect(attentionCount([])).toBe(0);
    expect(
      attentionCount([
        item("stuck"),
        item("approval"),
        item("hold-retry"),
        {
          id: "phase-wait:bd-4",
          kind: "phase-wait",
          issue: "bd-4",
          phase: "building",
          reason: "backoff",
          cause: "transient",
          action: "wait",
          href: "/issues/bd-4",
        },
      ]),
    ).toBe(2);
  });

  it("puts the count in the tab title and takes it out at zero", () => {
    expect(tabTitle("Now | Factory Console", 3)).toBe(
      "(3) Now | Factory Console",
    );
    expect(tabTitle("(3) Now | Factory Console", 0)).toBe(
      "Now | Factory Console",
    );
    expect(tabTitle("(3) Now", 5)).toBe("(5) Now");
    expect(tabTitle("Now", 120)).toBe("(99+) Now");
  });

  it("draws the count in the favicon", () => {
    const red = decodeURIComponent(faviconHref(4));
    expect(red).toContain("#e03131");
    expect(red).toContain(">4<");
    expect(decodeURIComponent(faviconHref(0))).not.toContain("<text");
  });
});

describe("notifications", () => {
  const store = () => {
    const data = new Map<string, string>();
    return {
      getItem: (k: string) => data.get(k) ?? null,
      setItem: (k: string, v: string) => void data.set(k, v),
    };
  };

  it("are off until the person opts in, and the choice is stored", () => {
    const s = store();
    expect(readOptIn(s)).toBe(false);
    writeOptIn(s, true);
    expect(s.getItem(NOTIFY_KEY)).toBe("on");
    expect(readOptIn(s)).toBe(true);
    writeOptIn(s, false);
    expect(readOptIn(s)).toBe(false);
    expect(readOptIn(undefined)).toBe(false);
  });

  it("need both the opt-in and the browser permission", () => {
    expect(canNotify({ optIn: false, permission: "granted" })).toBe(false);
    expect(canNotify({ optIn: true, permission: "default" })).toBe(false);
    expect(canNotify({ optIn: true, permission: "denied" })).toBe(false);
    expect(canNotify({ optIn: true, permission: undefined })).toBe(false);
    expect(canNotify({ optIn: true, permission: "granted" })).toBe(true);
  });

  it("are chosen for approval.requested, run.stuck, and run.permission only", () => {
    expect(notificationFor(entry("approval.requested", approval))?.kind).toBe(
      "approvalRequested",
    );
    expect(
      notificationFor(
        entry("run.stuck", { run: "r", issue: "bd-3", reason: "x" }),
      ),
    ).toMatchObject({ kind: "runStuck", href: "/runs/r" });
    expect(
      notificationFor(
        entry("run.permission", {
          run: "r",
          issue: "bd-3",
          permission: { action: "edit", resources: [], at: "" },
        }),
      )?.values,
    ).toEqual({ issue: "bd-3", action: "edit" });
    for (const name of [
      "run.activity",
      "run.started",
      "phase.moved",
      "run.retry",
      "resync",
    ] as const)
      expect(notificationFor(entry(name, {}))).toBeUndefined();
  });

  it("send nothing before opt-in", () => {
    const send = vi.fn();
    const entries = [
      entry("run.stuck", { run: "r", issue: "bd-3", reason: "x" }),
      entry("approval.requested", approval),
    ];
    expect(
      deliverNotifications(
        entries,
        { optIn: false, permission: "granted" },
        send,
      ),
    ).toBe(0);
    expect(
      deliverNotifications(
        entries,
        { optIn: true, permission: "default" },
        send,
      ),
    ).toBe(0);
    expect(send).not.toHaveBeenCalled();
    expect(
      deliverNotifications(
        entries,
        { optIn: true, permission: "granted" },
        send,
      ),
    ).toBe(2);
    expect(send).toHaveBeenCalledTimes(2);
  });
});
