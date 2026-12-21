import type {
  Approval,
  ChildState,
  EpicSummary,
  RunHealth,
  ShipState,
} from "opencode-factory/api";
import { describe, expect, it } from "vitest";

import { rankAttention, waitingSeconds } from "./attention";

const NOW = new Date("2026-12-19T12:00:00.000Z");
const ago = (minutes: number) =>
  new Date(NOW.getTime() - minutes * 60_000).toISOString();

function run(over: Partial<RunHealth> & { id: string }): RunHealth {
  return {
    issue: "bd-1",
    phase: "building",
    startedAt: ago(30),
    log: "/tmp/log",
    workdir: "/tmp",
    pid: 1,
    idleSeconds: 0,
    elapsedSeconds: 1800,
    stuck: undefined,
    activity: undefined,
    ...over,
  };
}

function approval(id: string, issue: string, requestedAt: string): Approval {
  return {
    id,
    status: "pending",
    requestedAt,
    actor: { agent: "worker" },
    extra: {},
    report: {
      issue,
      phase: "planning",
      to: "building",
      reason: "Plan is complete",
    } as unknown as Approval["report"],
  };
}

function child(issue: string, over: Partial<ChildState> = {}): ChildState {
  return {
    issue,
    title: issue,
    worktree: "/w",
    branch: `factory/${issue}`,
    base: "abc",
    slot: 0,
    claims: [],
    exclusive: false,
    mergeAttempts: 0,
    startedAt: ago(60),
    ...over,
  };
}

function epic(
  id: string,
  over: {
    stopped?: boolean;
    children?: ChildState[];
    ship?: Partial<ShipState>;
  } = {},
): EpicSummary {
  const children = Object.fromEntries(
    (over.children ?? []).map((c) => [c.issue, c]),
  );
  return {
    running: !over.stopped,
    stopped: over.stopped ?? false,
    merged: 0,
    held: 0,
    started: 0,
    planned: 0,
    state: {
      epic: id,
      title: id,
      branch: `factory/${id}`,
      base: "abc",
      baseRef: "main",
      approvedBy: "me",
      approvedAt: ago(120),
      status: "running",
      integration: "npm test",
      planned: [],
      children,
      ...(over.ship
        ? {
            ship: {
              status: "open",
              remote: "origin",
              branch: `factory/${id}`,
              base: "main",
              updatedAt: ago(4),
              ...over.ship,
            } as ShipState,
          }
        : {}),
    },
  };
}

describe("rankAttention", () => {
  it("returns nothing when nothing needs a person", () => {
    expect(rankAttention({})).toEqual([]);
    expect(
      rankAttention({
        runs: [run({ id: "r1" })],
        epics: [epic("e1", { children: [child("bd-2")] })],
        board: { approvals: [] },
      }),
    ).toEqual([]);
  });

  it("flags a permission wait in a headless run", () => {
    const [item] = rankAttention({
      runs: [
        run({
          id: "r1",
          stuck: "waiting on permission bash",
          activity: {
            run: "r1",
            updatedAt: ago(3),
            state: "blocked",
            steps: 1,
            tools: 1,
            toolErrors: 0,
            permission: { action: "bash", resources: ["rm"], at: ago(5) },
          },
        }),
      ],
    });
    expect(item).toMatchObject({
      kind: "permission",
      issue: "bd-1",
      since: ago(5),
      href: "/runs/r1",
    });
    expect(item?.reason).toContain("bash");
  });

  it("flags a stuck run and not a retrying one", () => {
    const items = rankAttention({
      runs: [
        run({ id: "r1", stuck: "no output for 12 minutes" }),
        run({
          id: "r2",
          issue: "bd-2",
          activity: {
            run: "r2",
            updatedAt: ago(1),
            state: "retrying",
            steps: 1,
            tools: 0,
            toolErrors: 0,
            retry: { attempt: 2, message: "overloaded" },
          },
        }),
      ],
    });
    expect(items.map((i) => [i.kind, i.id])).toEqual([["stuck", "stuck:r1"]]);
    expect(items[0]?.reason).toBe("no output for 12 minutes");
  });

  it("flags a stopped epic", () => {
    const [item] = rankAttention({ epics: [epic("e1", { stopped: true })] });
    expect(item).toMatchObject({
      kind: "epic-stopped",
      epic: "e1",
      href: "/epics/e1",
    });
  });

  it("does not flag a stopped epic while one of its children is running", () => {
    const summary = epic("e1", {
      stopped: true,
      children: [child("bd-2"), child("bd-3")],
    });
    expect(
      rankAttention({
        runs: [run({ id: "r1", issue: "bd-2" })],
        epics: [summary],
      }),
    ).toEqual([]);
    // A run from another epic leaves the stopped epic flagged.
    const [item] = rankAttention({
      runs: [run({ id: "r2", issue: "other" })],
      epics: [summary],
    });
    expect(item?.kind).toBe("epic-stopped");
  });

  it("does not flag a pull request whose fix child is running", () => {
    const conflict = {
      status: "fixing" as const,
      checks: "failing" as const,
      failing: [{ name: "build" }],
      conflict: true,
      fixIssue: "bd-303.9",
    };
    expect(rankAttention({ epics: [epic("e1", { ship: conflict })] })).toEqual(
      [],
    );
    // Also while the ship state still names the open conflict and the fix run is active.
    const open = { ...conflict, status: "open" as const };
    expect(
      rankAttention({
        runs: [run({ id: "r1", issue: "bd-303.9" })],
        epics: [
          epic("e1", {
            ship: open,
            stopped: true,
            children: [child("bd-303.9")],
          }),
        ],
      }),
    ).toEqual([]);
  });

  it("orders pending approvals oldest first and ignores decided ones", () => {
    const decided = { ...approval("a0", "bd-9", ago(500)), status: "approved" };
    const items = rankAttention({
      board: {
        approvals: [
          approval("a1", "bd-1", ago(5)),
          approval("a2", "bd-2", ago(50)),
          decided as Approval,
        ],
      },
    });
    expect(items.map((i) => i.id)).toEqual(["approval:a2", "approval:a1"]);
    expect(items[0]).toMatchObject({
      issue: "bd-2",
      since: ago(50),
      href: "/issues/bd-2",
    });
  });

  it("ranks holds by kind, with a retry hold last", () => {
    const items = rankAttention({
      epics: [
        epic("e1", {
          children: [
            child("bd-retry", {
              hold: "beads busy",
              holdKind: "failure",
              holdRetry: true,
              heldAt: ago(90),
            }),
            child("bd-appr", {
              hold: "guarded path",
              holdKind: "approval",
              heldAt: ago(80),
            }),
            child("bd-fail", {
              hold: "tests fail",
              holdKind: "failure",
              heldAt: ago(5),
            }),
            child("bd-done", { hold: "old", merged: "abc" }),
          ],
        }),
      ],
    });
    expect(items.map((i) => [i.kind, i.issue])).toEqual([
      ["hold-failure", "bd-fail"],
      ["hold-approval", "bd-appr"],
      ["hold-retry", "bd-retry"],
    ]);
  });

  it("skips approval holds that autoApprove decides itself", () => {
    const epics = [
      epic("e1", {
        children: [child("bd-appr", { hold: "guarded", holdKind: "approval" })],
      }),
    ];
    expect(rankAttention({ epics })).toHaveLength(1);
    expect(rankAttention({ epics, autoApprove: true })).toEqual([]);
  });

  it("flags a failing check or conflict only without autoApprove", () => {
    const epics = [
      epic("e1", {
        ship: {
          checks: "failing",
          failing: [{ name: "build" }, { name: "lint" }],
          conflict: true,
        },
      }),
      epic("e2", { ship: { checks: "passing" } }),
      epic("e3", { ship: { checks: "failing", status: "merged" } }),
    ];
    const items = rankAttention({ epics });
    expect(items.map((i) => i.id)).toEqual(["ship:e1"]);
    expect(items[0]?.reason).toContain("build, lint");
    expect(items[0]?.reason).toContain("conflicts");
    expect(rankAttention({ epics, autoApprove: true })).toEqual([]);
  });

  it("orders kinds: permission, stuck, stopped epic, approval, holds, ship", () => {
    const items = rankAttention({
      runs: [
        run({ id: "r-stuck", stuck: "no output" }),
        run({
          id: "r-perm",
          activity: {
            run: "r-perm",
            updatedAt: ago(1),
            state: "blocked",
            steps: 0,
            tools: 0,
            toolErrors: 0,
          },
        }),
      ],
      board: { approvals: [approval("a1", "bd-3", ago(9))] },
      epics: [
        epic("e1", {
          stopped: true,
          children: [child("bd-h", { hold: "x", holdKind: "failure" })],
          ship: { conflict: true },
        }),
      ],
    });
    expect(items.map((i) => i.kind)).toEqual([
      "permission",
      "stuck",
      "epic-stopped",
      "approval",
      "hold-failure",
      "ship",
    ]);
  });

  it("is stable: equal times break by id", () => {
    const items = rankAttention({
      runs: [
        run({ id: "r-b", stuck: "x", startedAt: ago(5) }),
        run({ id: "r-a", stuck: "x", startedAt: ago(5) }),
      ],
    });
    expect(items.map((i) => i.id)).toEqual(["stuck:r-a", "stuck:r-b"]);
  });
});

describe("waitingSeconds", () => {
  it("counts from the wait start and is undefined without one", () => {
    const [item] = rankAttention({
      board: { approvals: [approval("a1", "bd-1", ago(2))] },
    });
    expect(item && waitingSeconds(item, NOW)).toBe(120);
    expect(
      waitingSeconds({ id: "x", kind: "stuck", reason: "", href: "/" }, NOW),
    ).toBeUndefined();
  });
});
