// A stand-in for `factory serve` for the smoke test: it answers the /api/v1 paths the console reads, with fixed data.
// Run: node e2e/mock-factory-server.mjs [port]. It needs the Bearer token below and accepts nothing else.
import { createServer } from "node:http";

export const TOKEN = "e2e-token-0001";
const port = Number(process.argv[2] ?? 4478);

const now = Date.now();
const iso = (minutesAgo) => new Date(now - minutesAgo * 60_000).toISOString();
const RUN = "run-20261219100000-def456";
const DONE_RUN = "run-20261219090000-abc123";
const WAIT_RUN = "run-20261219080000-abc124";
const day = (daysAgo) =>
  new Date(now - daysAgo * 86_400_000).toISOString().slice(0, 10);

const approval = {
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
  },
};
// A second approval the approver e2e test decides, so the other tests keep the first one pending.
const approvalTwo = {
  ...approval,
  id: "ap-2",
  report: { ...approval.report, issue: "bd-5", summary: "Plan for bd-5" },
};
const record = {
  id: DONE_RUN,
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
  log: `runs/${DONE_RUN}.log`,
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
const waitingRecord = {
  ...record,
  id: WAIT_RUN,
  issue: "bd-4",
  result: "no-outcome",
  error: "The phase produced no outcome before the retry limit.",
  outcome: undefined,
  to: undefined,
  log: `runs/${WAIT_RUN}.log`,
  session: "ses_wait",
};
const active = [
  {
    id: RUN,
    issue: "bd-3",
    phase: "building",
    startedAt: iso(10),
    log: `runs/${RUN}.log`,
    workdir: "/work",
    pid: 100,
    session: "ses_def",
    idleSeconds: 400,
    elapsedSeconds: 600,
    stuck: "No output for 400 seconds",
    activity: {
      run: RUN,
      updatedAt: iso(1),
      state: "working",
      steps: 4,
      tools: 9,
      toolErrors: 1,
      tool: { name: "bash", status: "completed", at: iso(1) },
      cost: 0.1,
    },
  },
];
const card = (id, phase, extra = {}) => ({
  id,
  title: `Title of ${id}`,
  status: "open",
  phase,
  labels: [],
  approvals: [],
  attempts: 0,
  lastEvent: { issue: id, at: iso(90) },
  lastRun: undefined,
  ...extra,
});
const board = {
  columns: {
    intake: [card("bd-9", "intake")],
    triage: [],
    planning: [
      card("bd-2", "planning", { approvals: [approval] }),
      card("bd-5", "planning", { approvals: [approvalTwo] }),
    ],
    building: [
      card("bd-1", "building", { attempts: 1, lastRun: record }),
      card("bd-3", "building"),
      card("bd-4", "building", { attempts: 3, lastRun: waitingRecord }),
    ],
    review: [],
    done: [card("bd-0", "done")],
    canceled: [],
  },
  get approvals() {
    return [approval, approvalTwo].filter((a) => a.status === "pending");
  },
  problems: [],
  runs: [record],
};
const child = (issue, extra = {}) => ({
  issue,
  title: `Title of ${issue}`,
  worktree: "/wt",
  branch: `b-${issue}`,
  base: "abc",
  slot: 1,
  claims: ["src/a.ts"],
  exclusive: false,
  mergeAttempts: 0,
  startedAt: iso(90),
  ...extra,
});
const state = {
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
    "bd-101": child("bd-101", {
      hold: "Touches a guarded path",
      holdKind: "approval",
      heldAt: iso(20),
    }),
  },
  ship: {
    status: "open",
    remote: "origin",
    branch: "epic/bd-100",
    base: "main",
    checks: "failing",
    failing: [{ name: "unit", url: "https://ci.example/run/1" }],
    pr: { number: 7, url: "https://github.com/a/b/pull/7" },
    updatedAt: iso(3),
  },
};
const epicSummary = {
  state,
  running: false,
  merged: 0,
  held: 1,
  started: 1,
  planned: 2,
  stopped: true,
};
const openEpics = [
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
const epicView = {
  epic: "bd-100",
  title: "Console epic",
  state,
  running: false,
  stopped: true,
  waves: 2,
  preview: undefined,
  unapproved: [],
  shippingPending: false,
  problems: [],
  rows: [
    {
      id: "bd-101",
      title: "First child",
      wave: 1,
      status: "held",
      phase: "building",
      deps: [],
      child: state.children["bd-101"],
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
const trace = {
  run: RUN,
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
      durationMs: 120000,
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
      durationMs: 30000,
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
      durationMs: 60000,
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
const group = (key, extra = {}) => ({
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
    input: 90000,
    output: 15000,
    reasoning: 0,
    cacheRead: 0,
    cacheWrite: 0,
  },
  tools: { calls: 100, errors: 5, rate: 0.05 },
  ...extra,
});
const stats = (by) => ({
  since: iso(7 * 1440),
  until: iso(0),
  by,
  groups:
    by === "day"
      ? [group(day(2)), group(day(1)), group(day(0))]
      : [group("planning"), group("building"), group("review")],
  total: group("all", { cost: 3 }),
  attempts: {
    issues: 4,
    total: 7,
    mean: 1.75,
    max: 3,
    top: [{ issue: "bd-1", attempts: 3 }],
  },
  rework: { count: 1, reviews: 4, rate: 0.25, issues: ["bd-1"] },
  leadTime: { count: 3, p50: 7200, p90: 28800 },
  humanWait: { count: 2, p50: 600, p90: 1800, totalSeconds: 2400, pending: 1 },
  gateWait: [],
  costByDayPhase: [],
  recovery: {
    incompleteRuns: 1,
    byCause: [
      {
        cause: "timeout",
        unresolved: 1,
        recoverySeconds: { count: 2, totalSeconds: 540, p50: 120, p90: 420 },
      },
    ],
  },
  flow: [2, 1, 0].map((n) => ({
    day: day(n),
    counts: { intake: 3 - n, building: 2 + n, done: 3 - n },
  })),
});
const events = [
  {
    at: iso(60),
    issue: "bd-1",
    phase: "building",
    outcome: "built",
    to: "review",
    agent: "worker",
    source: "factory_report",
  },
  {
    at: iso(40),
    issue: "bd-100",
    outcome: "auto-start",
    agent: "person",
    source: "auto",
  },
];
const capacity = {
  slots: {
    limit: 4,
    used: 1,
    holders: [
      {
        slot: 1,
        pid: 100,
        owner: "bd-3 building",
        at: iso(10),
        run: RUN,
        issue: "bd-3",
        epic: undefined,
      },
    ],
    stale: [],
  },
  epics: { running: 0, stopped: 1, total: 1 },
  daemon: { alive: true, pid: 99 },
};

const json = (response, body, status = 200) => {
  response.writeHead(status, { "content-type": "application/json" });
  response.end(JSON.stringify(body));
};
const sse = (response, chunks) => {
  response.writeHead(200, {
    "content-type": "text/event-stream",
    "cache-control": "no-cache",
  });
  for (const chunk of chunks)
    response.write(`data: ${JSON.stringify(chunk)}\n\n`);
  response.write("event: end\ndata: {}\n\n");
  response.end();
};

// The approver routes: the code ABCD2345 opens one session; the cookie is HttpOnly and the CSRF token comes in the body.
const CODE = "ABCD2345";
const COOKIE = "factory_approver";
const approver = { secret: undefined, csrf: undefined, attempts: 5 };
const cookieOf = (request) =>
  String(request.headers.cookie ?? "")
    .split(";")
    .map((part) => part.trim().split("="))
    .find(([name]) => name === COOKIE)?.[1];
const readBody = (request) =>
  new Promise((resolve) => {
    let text = "";
    request.on("data", (chunk) => (text += chunk));
    request.on("end", () => {
      try {
        resolve(JSON.parse(text || "{}"));
      } catch {
        resolve({});
      }
    });
  });
const refuse = (response, status, error, extra = {}) =>
  json(response, { error, message: error, ...extra }, status);
const decisions = new Map();

async function approverRoute(request, response, path) {
  const [a, b, c] = path;
  if (a === "approver" && !b)
    return json(response, {
      enabled: true,
      locked: approver.secret === undefined,
      ...(approver.secret
        ? {
            session: {
              expiresAt: new Date(Date.now() + 15 * 60_000).toISOString(),
            },
          }
        : {}),
      channels: ["code"],
    });
  if (a === "approver" && b === "session" && request.method === "DELETE") {
    if (cookieOf(request) === approver.secret) approver.secret = undefined;
    response.writeHead(204, {
      "set-cookie": `${COOKIE}=; HttpOnly; SameSite=Strict; Path=/api/v1; Max-Age=0`,
    });
    return response.end();
  }
  if (a === "approver" && b === "session" && request.method === "POST") {
    const body = await readBody(request);
    if (body.code !== CODE) {
      approver.attempts -= 1;
      return refuse(response, 401, "bad_code", {
        remaining: approver.attempts,
      });
    }
    approver.secret = "e2e-session-secret";
    approver.csrf = "e2e-csrf";
    response.writeHead(200, {
      "content-type": "application/json",
      "set-cookie": `${COOKIE}=${approver.secret}; HttpOnly; SameSite=Strict; Path=/api/v1; Max-Age=28800`,
    });
    return response.end(
      JSON.stringify({
        csrf: approver.csrf,
        expiresAt: new Date(Date.now() + 15 * 60_000).toISOString(),
        credential: "session:e2e00001",
      }),
    );
  }
  if (a === "approvals" && c === "decide" && request.method === "POST") {
    const body = await readBody(request);
    const key = String(request.headers["idempotency-key"] ?? "");
    if (!approver.secret || cookieOf(request) !== approver.secret)
      return refuse(response, 401, "no_session");
    if (request.headers["x-csrf-token"] !== approver.csrf)
      return refuse(response, 403, "bad_csrf");
    const item = [approval, approvalTwo].find((x) => x.id === b);
    if (!item) return refuse(response, 404, "no_approval");
    if (body.issue !== item.report.issue)
      return refuse(response, 400, "issue_mismatch");
    if (decisions.has(key)) return json(response, decisions.get(key));
    if (item.status !== "pending")
      return refuse(response, 409, "already_decided");
    item.status = body.decision === "approve" ? "approved" : "rejected";
    item.decidedAt = new Date().toISOString();
    item.decidedBy = "person (console)";
    item.channel = "console";
    const answer = {
      approval: {
        id: item.id,
        status: item.status,
        decidedAt: item.decidedAt,
        decidedBy: item.decidedBy,
        channel: "console",
      },
      message: "Decided.",
    };
    decisions.set(key, answer);
    return json(response, answer);
  }
  return json(response, { error: "Not found." }, 404);
}

const server = createServer((request, response) => {
  if (request.headers.authorization !== `Bearer ${TOKEN}`)
    return json(response, { error: "Unauthorized." }, 401);
  const url = new URL(request.url ?? "/", "http://localhost");
  const path = url.pathname
    .replace(/^\/api\/v1\/?/, "")
    .split("/")
    .filter(Boolean);
  const [a, b, c] = path;
  if (a === "approver" || a === "approvals")
    return void approverRoute(request, response, path);
  if (a === "health")
    return json(response, {
      version: "v1",
      factory: "e2e",
      stateDir: true,
      time: iso(0),
    });
  if (a === "board") {
    if (url.searchParams.get("attention") !== "1") return json(response, board);
    return json(response, {
      ...board,
      attention: [
        {
          issue: "bd-4",
          phase: "building",
          reason: "retry-limit",
          cause: "timeout",
          action: "retry",
          runId: WAIT_RUN,
        },
        {
          issue: "bd-6",
          phase: "review",
          reason: "backoff",
          cause: "interrupted",
          action: "wait",
          retryAt: new Date(Date.now() + 60_000).toISOString(),
        },
      ],
    });
  }
  if (a === "capacity") return json(response, capacity);
  if (a === "stats")
    return json(
      response,
      stats(url.searchParams.get("by") === "day" ? "day" : "phase"),
    );
  if (a === "events") return json(response, events);
  if (a === "open-epics") return json(response, openEpics);
  if (a === "epics" && !b) return json(response, [epicSummary]);
  if (a === "epics" && b === "bd-100" && c === "log")
    return sse(response, ["wave 1 started\n"]);
  if (a === "epics" && b === "bd-100") return json(response, epicView);
  if (a === "runs" && b === "active") return json(response, active);
  if (a === "runs" && !b) return json(response, board.runs);
  if (a === "runs" && b === RUN && c === "trace") return json(response, trace);
  if (a === "runs" && b === RUN && c === "session")
    return json(response, {
      run: RUN,
      session: "ses_def",
      status: "available",
      entries: [
        { kind: "step", status: "running", at: iso(10) },
        { kind: "tool", tool: "bash", status: "ok", at: iso(9) },
      ],
      truncated: false,
    });
  if (a === "runs" && b === WAIT_RUN && c === "trace")
    return json(response, {
      ...trace,
      run: WAIT_RUN,
      session: waitingRecord.session,
    });
  if (a === "runs" && c === "log") return sse(response, ["log line\n"]);
  if (a === "stream") {
    // Hold the stream open; the smoke test needs no live events.
    response.writeHead(200, {
      "content-type": "text/event-stream",
      "cache-control": "no-cache",
    });
    response.write(": open\n\n");
    const timer = setInterval(() => response.write(": keepalive\n\n"), 15000);
    request.on("close", () => clearInterval(timer));
    return;
  }
  return json(response, { error: "Not found." }, 404);
});

server.listen(port, "127.0.0.1", () =>
  console.log(`mock factory serve on http://127.0.0.1:${port}`),
);
