import type {
  ActiveRunsResponse,
  Approval,
  BoardResponse,
  CapacityResponse,
  Card,
  EpicResponse,
  EpicsResponse,
  IssueResponse,
  OpenEpicsResponse,
  RunRecord,
  RunsResponse,
  StatsResponse,
  RunTraceResponse,
} from "opencode-factory/api";

const now = new Date();
const iso = (minutesAgo: number) =>
  new Date(now.getTime() - minutesAgo * 60_000).toISOString();

export const approval: Approval = {
  id: "ap-1",
  status: "pending",
  requestedAt: iso(5),
  actor: { agent: "worker" },
  extra: {},
  report: {
    issue: "bd-2",
    phase: "planning",
    outcome: "plan-ready",
    to: "building",
    kind: "working",
    reason: "Plan looks complete",
    summary: "Plan for bd-2",
    ratings: [],
    source: "factory_report",
  } as unknown as Approval["report"],
};

export const runRecord: RunRecord = {
  id: "run-20261219090000-abc123",
  issue: "bd-1",
  phase: "building",
  runner: "session",
  startedAt: iso(30),
  endedAt: iso(20),
  exit: 0,
  timedOut: false,
  result: "moved",
  outcome: "built",
  to: "review",
  log: "runs/run-20261219090000-abc123.log",
  session: "ses_abc",
  usage: {
    steps: 12,
    tools: 30,
    toolErrors: 1,
    cost: 0.42,
    tokens: {
      input: 9000,
      output: 1500,
      reasoning: 0,
      cacheRead: 0,
      cacheWrite: 0,
    },
  },
};

export const runs: RunsResponse = [runRecord];

export const activeRuns: ActiveRunsResponse = [
  {
    id: "run-20261219100000-def456",
    issue: "bd-3",
    phase: "building",
    startedAt: iso(10),
    log: "runs/run-20261219100000-def456.log",
    workdir: "/work",
    pid: 100,
    session: "ses_def",
    idleSeconds: 400,
    elapsedSeconds: 600,
    stuck: "No output for 400 seconds",
    activity: {
      run: "run-20261219100000-def456",
      updatedAt: iso(1),
      state: "working",
      steps: 4,
      tools: 9,
      toolErrors: 0,
      tool: { name: "bash", status: "completed", at: iso(1) },
      cost: 0.1,
    },
  },
];

const card = (
  id: string,
  phase: Card["phase"],
  extra: Partial<Card> = {},
): Card => ({
  id,
  title: `Title of ${id}`,
  status: "open",
  phase,
  labels: [],
  approvals: [],
  attempts: 0,
  lastEvent: undefined,
  lastRun: undefined,
  ...extra,
});

export const board: BoardResponse = {
  columns: {
    intake: [card("bd-9", "intake")],
    triage: [],
    planning: [
      card("bd-2", "planning", { labels: ["frontend"], approvals: [approval] }),
    ],
    building: [
      card("bd-1", "building", { attempts: 2, lastRun: runRecord }),
      card("bd-3", "building"),
    ],
    review: [],
    done: [
      card("bd-0", "done", {
        lastRun: { ...runRecord, issue: "bd-0", result: "pending-approval" },
      }),
    ],
    canceled: [card("bd-8", "canceled")],
  },
  approvals: [approval],
  problems: [],
  runs: [runRecord],
};

export const epics: EpicsResponse = [
  {
    state: {
      epic: "bd-100",
      title: "Console epic",
      branch: "epic/bd-100",
      base: "abc",
      baseRef: "main",
      approvedBy: "me",
      approvedAt: iso(100),
      status: "running",
      integration: "merge",
      planned: ["bd-101", "bd-102"],
      children: {
        "bd-101": {
          issue: "bd-101",
          title: "First child",
          worktree: "/wt/1",
          branch: "b1",
          base: "abc",
          slot: 1,
          claims: [],
          exclusive: false,
          mergeAttempts: 0,
          startedAt: iso(90),
          hold: "Touches a guarded path",
          holdKind: "approval",
        },
      },
    },
    running: false,
    merged: 0,
    held: 1,
    started: 1,
    planned: 2,
    stopped: true,
  },
];

export const openEpics: OpenEpicsResponse = [
  {
    id: "bd-100",
    title: "Console epic",
    priority: 2,
    status: "open",
    openChildren: 1,
    totalChildren: 2,
    started: true,
    running: false,
    stopped: true,
  },
  {
    id: "bd-200",
    title: "Queued epic",
    priority: 1,
    status: "open",
    openChildren: 2,
    totalChildren: 3,
    started: false,
    running: false,
    stopped: false,
  },
];

export const epic: EpicResponse = {
  epic: "bd-100",
  title: "Console epic",
  state: epics[0]?.state,
  running: false,
  stopped: true,
  waves: 2,
  preview: undefined,
  unapproved: [],
  shippingPending: false,
  problems: ["Child bd-102 has no plan"],
  rows: [
    {
      id: "bd-101",
      title: "First child",
      wave: 1,
      status: "held",
      phase: "building",
      deps: [],
      child: epics[0]?.state.children["bd-101"],
      run: undefined,
      attempts: 1,
    },
    {
      id: "bd-102",
      title: "Second child",
      wave: 2,
      status: "waiting",
      phase: "planning",
      deps: ["bd-101"],
      child: undefined,
      run: undefined,
      attempts: 0,
    },
  ],
};

export const issue: IssueResponse = {
  id: "bd-2",
  issue: { id: "bd-2", title: "Add a login page" },
  phase: "planning",
  events: [
    {
      at: iso(60),
      issue: "bd-2",
      phase: "triage",
      to: "planning",
      reason: "Ready to plan",
    },
  ],
  runs: [runRecord],
  approvals: [approval],
  queued: false,
  run: undefined,
  epic: "bd-100",
  child: undefined,
  plan: "<img src=x onerror=alert(1)> plan text",
  diff: "diff --git a/a b/a\n+added",
  untracked: [],
  problems: [],
};

export const capacity: CapacityResponse = {
  slots: {
    limit: 4,
    used: 1,
    holders: [
      {
        slot: 1,
        pid: 100,
        owner: "bd-3 building",
        run: "run-20261219100000-def456",
        issue: "bd-3",
        epic: undefined,
      } as CapacityResponse["slots"]["holders"][number],
    ],
    stale: [],
  },
  limits: { maxAttempts: 3, maxMergeAttempts: 2, fixAttempts: 2 },
  epics: { running: 1, stopped: 0, total: 2 },
  daemon: { alive: true, pid: 99 },
};

export const trace: RunTraceResponse = {
  run: "run-20261219100000-def456",
  session: "ses_def",
  total: 4,
  truncated: false,
  spans: [
    {
      id: "s1",
      kind: "step",
      name: "step 1",
      start: iso(10),
      end: iso(8),
      durationMs: 120_000,
      status: "ok",
      cost: 0.05,
    },
    {
      id: "t1",
      kind: "tool",
      name: "bash",
      parent: "s1",
      start: iso(9.5),
      end: iso(9),
      durationMs: 30_000,
      status: "error",
      input: "npm test",
      output: "exit 1",
    },
    {
      id: "r1",
      kind: "retry",
      name: "retry 2",
      start: iso(8),
      end: iso(7),
      durationMs: 60_000,
      status: "waiting",
      output: "provider overloaded",
    },
    {
      id: "p1",
      kind: "permission",
      name: "edit",
      start: iso(5),
      status: "waiting",
      input: "/etc/hosts",
    },
  ],
};

const statsGroup = (
  key: string,
  extra: Partial<StatsResponse["total"]> = {},
): StatsResponse["total"] => ({
  key,
  runs: {
    total: 10,
    passed: 6,
    failed: 2,
    noOutcome: 1,
    transient: 1,
    interrupted: 0,
  },
  durationSeconds: { count: 10, p50: 300, p90: 900 },
  cost: 1.5,
  tokens: {
    input: 90_000,
    output: 15_000,
    reasoning: 0,
    cacheRead: 0,
    cacheWrite: 0,
  },
  tools: { calls: 100, errors: 5, rate: 0.05 },
  ...extra,
});

const statsRest: Omit<StatsResponse, "by" | "groups"> = {
  since: "2026-12-12T00:00:00.000Z",
  until: "2026-12-19T00:00:00.000Z",
  total: statsGroup("all", { cost: 3 }),
  attempts: {
    issues: 4,
    total: 7,
    mean: 1.75,
    max: 3,
    top: [
      { issue: "bd-1", attempts: 3 },
      { issue: "bd-2", attempts: 2 },
    ],
  },
  rework: { count: 1, reviews: 4, rate: 0.25, issues: ["bd-1"] },
  leadTime: { count: 3, p50: 7200, p90: 28_800 },
  humanWait: { count: 2, p50: 600, p90: 1800, totalSeconds: 2400, pending: 1 },
  gateWait: [
    {
      gate: "intake",
      count: 2,
      p50: 600,
      p90: 1800,
      totalSeconds: 2400,
      byDay: [],
    },
    {
      gate: "plan",
      count: 1,
      p50: 3600,
      p90: 3600,
      totalSeconds: 3600,
      byDay: [],
    },
    {
      gate: "review",
      count: 0,
      p50: null,
      p90: null,
      totalSeconds: 0,
      byDay: [],
    },
    {
      gate: "done",
      count: 0,
      p50: null,
      p90: null,
      totalSeconds: 0,
      byDay: [],
    },
    {
      gate: "cancel",
      count: 0,
      p50: null,
      p90: null,
      totalSeconds: 0,
      byDay: [],
    },
  ],
  costByDayPhase: [
    { day: "2026-12-17", cost: { planning: 0.5, building: 0.5 } },
    { day: "2026-12-18", cost: { planning: 0, building: 0.5 } },
    { day: "2026-12-19", cost: { planning: 0, building: 1, review: 0.5 } },
  ],
  flow: [
    { day: "2026-12-17", counts: { intake: 3, building: 2, done: 1 } },
    { day: "2026-12-18", counts: { intake: 2, building: 3, done: 2 } },
    { day: "2026-12-19", counts: { intake: 1, building: 4, done: 4 } },
  ],
};

export const statsByPhase: StatsResponse = {
  ...statsRest,
  by: "phase",
  groups: [
    statsGroup("planning", { cost: 0.5 }),
    statsGroup("building", {
      cost: 2,
      tools: { calls: 80, errors: 8, rate: 0.1 },
    }),
    statsGroup("review", { cost: 0.5 }),
  ],
};

export const statsByDay: StatsResponse = {
  ...statsRest,
  by: "day",
  groups: [
    statsGroup("2026-12-17", { cost: 1 }),
    statsGroup("2026-12-18", { cost: 0.5 }),
    statsGroup("2026-12-19", { cost: 1.5 }),
  ],
};

export const statsEmpty: StatsResponse = {
  ...statsRest,
  by: "phase",
  groups: [],
  total: statsGroup("all", {
    runs: {
      total: 0,
      passed: 0,
      failed: 0,
      noOutcome: 0,
      transient: 0,
      interrupted: 0,
    },
    durationSeconds: { count: 0, p50: null, p90: null },
    cost: 0,
    tokens: { input: 0, output: 0, reasoning: 0, cacheRead: 0, cacheWrite: 0 },
    tools: { calls: 0, errors: 0, rate: 0 },
  }),
  attempts: { issues: 0, total: 0, mean: 0, max: 0, top: [] },
  rework: { count: 0, reviews: 0, rate: 0, issues: [] },
  leadTime: { count: 0, p50: null, p90: null },
  humanWait: { count: 0, p50: null, p90: null, totalSeconds: 0, pending: 0 },
  flow: [],
};
