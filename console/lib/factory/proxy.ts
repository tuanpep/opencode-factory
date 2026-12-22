// The console's proxy to `factory serve`. It forwards GET requests on an allowlist, adds the Bearer token, and never
// exposes the token. Everything here is pure or takes its dependencies, so tests need no server.

export type ProxyErrorCode =
  "not-allowed" | "no-token" | "unreachable" | "unauthorized";

export interface ProxyError {
  error: string;
  code: ProxyErrorCode;
}

export interface Upstream {
  /** The path under /api/v1, with a leading slash. */
  path: string;
  /** Only the query params the route allows. */
  search: string;
  /** The answer is a server-sent event stream. */
  stream: boolean;
}

const ISSUE_ID = /^[a-zA-Z0-9][a-zA-Z0-9_-]{0,100}(?:\.[a-zA-Z0-9_-]+)*$/;
const RUN_ID = /^run-\d{14}-[0-9a-f]{6}$/;
const COUNT = /^\d{1,6}$/;
const TIME = /^[0-9TZ:.+-]{1,40}$/;
const SINCE = /^(?:\d{1,4}[mhdw]|[0-9TZ:.+-]{1,40})$/;

type Check = (value: string) => boolean;

interface Route {
  /** Path segments; a function matches one segment and checks it. */
  parts: (string | Check)[];
  params: Record<string, Check>;
  stream?: boolean;
}

const issue: Check = (value) => ISSUE_ID.test(value) && value.length <= 200;
const run: Check = (value) => RUN_ID.test(value);

const ROUTES: Route[] = [
  { parts: ["health"], params: {} },
  { parts: ["board"], params: { attention: (value) => value === "1" } },
  { parts: ["epics"], params: {} },
  { parts: ["open-epics"], params: {} },
  { parts: ["epics", issue], params: {} },
  { parts: ["epics", issue, "log"], params: {}, stream: true },
  { parts: ["issues", issue], params: {} },
  { parts: ["runs"], params: { issue, limit: (v) => COUNT.test(v) } },
  { parts: ["runs", "active"], params: {} },
  { parts: ["capacity"], params: {} },
  { parts: ["approver"], params: {} },
  {
    parts: ["stats"],
    params: {
      since: (v) => SINCE.test(v),
      by: (v) => v === "phase" || v === "day",
    },
  },
  { parts: ["runs", run, "trace"], params: {} },
  { parts: ["runs", run, "session"], params: {} },
  { parts: ["runs", run, "log"], params: {}, stream: true },
  {
    parts: ["events"],
    params: { issue, limit: (v) => COUNT.test(v), since: (v) => TIME.test(v) },
  },
  {
    parts: ["stream"],
    params: { lastEventId: (v) => COUNT.test(v) },
    stream: true,
  },
];

/** Maps /api/factory/<segments> to an allowed /api/v1 path, or undefined for anything else. */
export function resolveUpstream(
  segments: string[],
  query: URLSearchParams,
): Upstream | undefined {
  for (const route of ROUTES) {
    if (route.parts.length !== segments.length) continue;
    const matches = route.parts.every((part, index) => {
      const segment = segments[index] as string;
      return typeof part === "string" ? part === segment : part(segment);
    });
    if (!matches) continue;
    const search = new URLSearchParams();
    for (const [name, value] of query) {
      const check = route.params[name];
      if (!check || !check(value)) return undefined;
      search.append(name, value);
    }
    const text = search.toString();
    return {
      path: `/api/v1/${segments.map(encodeURIComponent).join("/")}`,
      search: text ? `?${text}` : "",
      stream: route.stream === true,
    };
  }
  return undefined;
}

const jsonHeaders = {
  "content-type": "application/json; charset=utf-8",
  "cache-control": "no-store",
};

export function errorResponse(
  status: number,
  code: ProxyErrorCode,
  error: string,
): Response {
  return new Response(JSON.stringify({ error, code } satisfies ProxyError), {
    status,
    headers: jsonHeaders,
  });
}

export interface ProxyDeps {
  load: () => {
    url: string;
    token: { ok: true; token: string } | { ok: false; reason: string };
  };
  fetch?: typeof fetch;
}

/** Whether this request wants a stream: the stream route always, the log route only with Accept: text/event-stream. */
function wantsStream(upstream: Upstream, request: Request): boolean {
  if (!upstream.stream) return false;
  if (upstream.path.endsWith("/stream")) return true;
  return (request.headers.get("accept") ?? "").includes("text/event-stream");
}

export async function proxyGet(
  request: Request,
  segments: string[],
  { load, fetch: doFetch = fetch }: ProxyDeps,
): Promise<Response> {
  const incoming = new URL(request.url);
  const upstream = resolveUpstream(segments, incoming.searchParams);
  if (!upstream)
    return errorResponse(
      404,
      "not-allowed",
      "That path is not part of the console's read API.",
    );

  const { url, token } = load();
  if (!token.ok) return errorResponse(503, "no-token", token.reason);

  const streaming = wantsStream(upstream, request);
  const headers = new Headers({ authorization: `Bearer ${token.token}` });
  if (streaming) {
    headers.set("accept", "text/event-stream");
    const last = request.headers.get("last-event-id");
    if (last && COUNT.test(last)) headers.set("last-event-id", last);
  } else {
    headers.set("accept", "application/json, text/plain");
  }

  let answer: Response;
  try {
    answer = await doFetch(new URL(`${upstream.path}${upstream.search}`, url), {
      method: "GET",
      headers,
      cache: "no-store",
      redirect: "error",
      signal: request.signal,
    });
  } catch {
    return errorResponse(
      502,
      "unreachable",
      `factory serve is not reachable at ${new URL(url).origin}.`,
    );
  }

  if (answer.status === 401 || answer.status === 403) {
    return errorResponse(
      401,
      "unauthorized",
      "factory serve refused the token. Check FACTORY_TOKEN or the token file.",
    );
  }

  if (streaming && answer.ok && answer.body) {
    return new Response(answer.body, {
      status: 200,
      headers: {
        "content-type": "text/event-stream; charset=utf-8",
        "cache-control": "no-cache, no-transform",
        "x-accel-buffering": "no",
      },
    });
  }

  const type =
    answer.headers.get("content-type") ?? "application/json; charset=utf-8";
  return new Response(answer.body, {
    status: answer.status,
    headers: { "content-type": type, "cache-control": "no-store" },
  });
}
