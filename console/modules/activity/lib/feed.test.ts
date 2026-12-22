import { expect, test } from "vitest";

import type { StreamEntry } from "@/lib/factory/events";
import { approval, epics } from "@/test-utils/fixtures";
import { epicOfIssue } from "@/lib/factory/epic";

import {
  actorOf,
  filterFeed,
  fromFactoryEvent,
  fromStreamEntry,
  mergeFeed,
} from "./feed";

const T0 = Date.parse("2026-12-19T10:00:00Z");
const at = (s: number) => new Date(T0 + s * 1000).toISOString();

const move = {
  at: at(0),
  issue: "bd-101",
  phase: "building",
  outcome: "built",
  to: "review",
  agent: "worker",
  source: "factory_report",
};

const entry = (
  event: StreamEntry["event"],
  data: unknown,
  id?: string,
  time = T0,
): StreamEntry => ({ id, event, data, at: time });

test("an actor is automation, a person, or an agent", () => {
  expect(actorOf({ agent: "factory-auto", source: "auto" })).toBe("automation");
  expect(actorOf({ agent: "runner", source: "runner" })).toBe("automation");
  expect(actorOf({ approvedBy: "factory-auto (autoApprove)" })).toBe(
    "automation",
  );
  expect(actorOf({ approvedBy: "tuan" })).toBe("person");
  expect(actorOf({ agent: "person", source: "auto" })).toBe("person");
  expect(actorOf({ agent: "worker", source: "factory_report" })).toBe("agent");
});

test("seeds from events and reads stream events", () => {
  const seeded = fromFactoryEvent(move);
  expect(seeded).toMatchObject({
    kind: "move",
    actor: "agent",
    issue: "bd-101",
  });
  expect(seeded.text.key).toBe("move");
  expect(
    fromFactoryEvent({ at: at(1), issue: "bd-100", outcome: "auto-start" }).text
      .key,
  ).toBe("event");

  expect(fromStreamEntry(entry("run.activity", {}))).toBeUndefined();
  expect(fromStreamEntry(entry("resync", undefined))).toBeUndefined();
  const permission = fromStreamEntry(
    entry("run.permission", {
      run: "r1",
      issue: "bd-3",
      permission: { action: "edit", resources: [], at: at(5) },
    }),
  );
  expect(permission).toMatchObject({ kind: "permission", href: "/runs/r1" });
  expect(
    fromStreamEntry(
      entry("approval.decided", {
        ...approval,
        status: "approved",
        decidedBy: "tuan",
      }),
    )?.actor,
  ).toBe("person");
  expect(
    fromStreamEntry(
      entry("epic.ship", { epic: "bd-100", ship: { status: "merged" } }),
    ),
  ).toMatchObject({ kind: "ship", epic: "bd-100", href: "/epics/bd-100" });
});

test.each([
  ["console", "rejected", "person (console)", "person"],
  ["terminal", "failed", "person (terminal)", "person"],
  ["auto", "rejected", "factory-auto", "automation"],
])(
  "keeps the %s decision actor and evidence on refresh",
  (channel, status, agent, actor) => {
    const live = fromStreamEntry(
      entry("approval.decided", {
        ...approval,
        channel,
        status,
        decidedBy: agent,
      }),
    )!;
    const stored = fromFactoryEvent({
      issue: approval.report.issue,
      approval: approval.id,
      agent,
      status,
      channel,
    });
    expect(live.actor).toBe(actor);
    expect(stored.actor).toBe(actor);
    expect(stored.decision?.evidence).toEqual([approval.id]);
    expect(mergeFeed([live], [stored])).toEqual([stored]);
    expect(mergeFeed([stored], [live])).toEqual([stored]);
  },
);

test("a board move seen in events and on the stream is one item", () => {
  const live = fromStreamEntry(
    entry("phase.moved", { ...move, from: "building" }, "7"),
  )!;
  const seeded = fromFactoryEvent(move);
  expect(live.key).toBe(seeded.key);
  expect(mergeFeed([seeded], [live])).toHaveLength(1);
});

test("deduplicates live moves and approvals without dropping stored findings or decision evidence", () => {
  const rework = {
    ...move,
    phase: "review",
    to: "building",
    outcome: "request-changes",
    blocking: ["Missing regression test"],
  };
  const storedMove = fromFactoryEvent(rework);
  const liveMove = fromStreamEntry(
    entry("phase.moved", { ...rework, from: rework.phase }, "8"),
  )!;
  expect(mergeFeed([liveMove], [storedMove])).toEqual([storedMove]);

  const storedWait = fromFactoryEvent({
    ...move,
    approval: approval.id,
    status: "pending",
  });
  const liveWait = fromStreamEntry(entry("approval.requested", approval, "9"))!;
  expect(mergeFeed([liveWait], [storedWait])).toEqual([storedWait]);
  expect(storedWait.decision?.evidence).toEqual([approval.id]);
});

test("live items append without duplicates after a resync, newest first", () => {
  const seed = [fromFactoryEvent(move)];
  const first = fromStreamEntry(
    entry(
      "run.stuck",
      { run: "r1", issue: "bd-3", reason: "idle" },
      "8",
      T0 + 5000,
    ),
  )!;
  const afterResync = [
    first,
    // The same stream event replayed with its id, and a refetched seed with the move.
    fromStreamEntry(
      entry(
        "run.stuck",
        { run: "r1", issue: "bd-3", reason: "idle" },
        "8",
        T0 + 9000,
      ),
    )!,
    fromStreamEntry(
      entry(
        "run.retry",
        { run: "r1", issue: "bd-3", retry: { attempt: 2, message: "" } },
        "9",
        T0 + 8000,
      ),
    )!,
  ];
  const merged = mergeFeed(afterResync, seed, seed);
  expect(merged.map((item) => item.kind)).toEqual(["retry", "stuck", "move"]);
});

test("each filter narrows the feed", () => {
  const owner = epicOfIssue(epics);
  const items = mergeFeed([
    fromFactoryEvent(move),
    fromFactoryEvent({
      at: at(2),
      issue: "bd-9",
      outcome: "plan",
      to: "building",
      agent: "person",
    }),
    fromStreamEntry(
      entry("epic.child", { epic: "bd-100", issue: "bd-102", child: {} }, "3"),
    )!,
    fromStreamEntry(
      entry(
        "run.started",
        { id: "r1", issue: "bd-3", phase: "building", startedAt: at(3) },
        "4",
      ),
    )!,
  ]);
  const none = { issue: "", epic: "", kind: "", actor: "" };
  const keys = (filters: Partial<typeof none>) =>
    filterFeed(items, { ...none, ...filters }, owner).map((i) => i.issue);
  expect(keys({ issue: "BD-9" })).toEqual(["bd-9"]);
  expect(keys({ kind: "run" })).toEqual(["bd-3"]);
  expect(keys({ actor: "person" })).toEqual(["bd-9"]);
  // The move for bd-101 has no epic of its own; its epic comes from the epics list.
  expect(keys({ epic: "bd-100" }).sort()).toEqual(["bd-101", "bd-102"]);
  expect(keys({})).toHaveLength(4);
});
