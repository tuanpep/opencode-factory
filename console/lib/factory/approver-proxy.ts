// The console's proxy for the approver routes of `factory serve`: unlock, lock, and decide. It adds the read token on
// the server, passes the session cookie through (the browser never sees the token), and forwards only the headers the
// API checks. The session secret lives only in the HttpOnly cookie; the CSRF token comes back in the JSON body.
import {
  errorResponse,
  type ProxyDeps,
  type ProxyError,
  type ProxyErrorCode,
} from "./proxy";

/** The cookie `factory serve` sets (docs/CONSOLE-APPROVALS.md). It is the only cookie this proxy forwards. */
export const APPROVER_COOKIE = "factory_approver";
/** The API sets Path=/api/v1; the browser must send the cookie to the console's proxy path instead. */
export const API_COOKIE_PATH = "/api/v1";
export const CONSOLE_COOKIE_PATH = "/api/factory";

const APPROVAL_ID = /^[a-zA-Z0-9][a-zA-Z0-9_.-]{0,100}$/;
const IDEMPOTENCY_KEY = /^[A-Za-z0-9_.:-]{8,128}$/;
const BODY_LIMIT = 8_192;

type Target = { path: string; method: "POST" | "DELETE"; body: boolean };

/** Maps a method and path under /api/factory to an approver route, or undefined. */
export function resolveApprover(
  method: string,
  segments: string[],
): Target | undefined {
  if (
    segments.length === 2 &&
    segments[0] === "approver" &&
    segments[1] === "session"
  ) {
    if (method === "POST")
      return { path: "/api/v1/approver/session", method, body: true };
    if (method === "DELETE")
      return { path: "/api/v1/approver/session", method, body: false };
    return undefined;
  }
  if (
    method === "POST" &&
    segments.length === 3 &&
    segments[0] === "approvals" &&
    segments[2] === "decide" &&
    APPROVAL_ID.test(segments[1] as string)
  ) {
    return {
      path: `/api/v1/approvals/${encodeURIComponent(segments[1] as string)}/decide`,
      method,
      body: true,
    };
  }
  return undefined;
}

/** The value of the approver cookie in a Cookie header, or undefined. */
export function approverCookie(header: string | null): string | undefined {
  for (const part of (header ?? "").split(";")) {
    const index = part.indexOf("=");
    if (index > 0 && part.slice(0, index).trim() === APPROVER_COOKIE)
      return part.slice(index + 1).trim() || undefined;
  }
  return undefined;
}

/** Moves the API's cookie to the console's proxy path. HttpOnly, SameSite=Strict, and Max-Age stay as the API set them. */
export function rewriteSetCookie(value: string): string {
  const rewritten = value.replace(
    /;\s*Path=[^;]*/i,
    `; Path=${CONSOLE_COOKIE_PATH}`,
  );
  return /;\s*Path=/i.test(rewritten)
    ? rewritten
    : `${rewritten}; Path=${CONSOLE_COOKIE_PATH}`;
}

function sameOrigin(request: Request): string | undefined {
  const origin = request.headers.get("origin");
  const host = request.headers.get("host") ?? new URL(request.url).host;
  if (!origin) return undefined;
  try {
    return new URL(origin).host.toLowerCase() === host.toLowerCase()
      ? origin
      : undefined;
  } catch {
    return undefined;
  }
}

const refusal = (status: number, code: ProxyErrorCode, error: string) =>
  errorResponse(status, code, error);

/**
 * POST and DELETE on the approver routes. A browser request must be same-origin (its Origin names this console's host);
 * that Origin goes to the API, which accepts its own origin or the Console origin and binds the session to it.
 */
export async function proxyApprover(
  request: Request,
  segments: string[],
  { load, fetch: doFetch = fetch }: ProxyDeps,
): Promise<Response> {
  const target = resolveApprover(request.method, segments);
  if (!target)
    return refusal(
      404,
      "not-allowed",
      "That path is not part of the console's approver API.",
    );

  const origin = sameOrigin(request);
  if (!origin)
    return refusal(
      403,
      "not-allowed",
      "The request must come from this console's own origin.",
    );

  const { url, token } = load();
  if (!token.ok) return errorResponse(503, "no-token", token.reason);

  const headers = new Headers({
    authorization: `Bearer ${token.token}`,
    accept: "application/json",
    origin,
  });
  const secret = approverCookie(request.headers.get("cookie"));
  if (secret) headers.set("cookie", `${APPROVER_COOKIE}=${secret}`);
  const csrf = request.headers.get("x-csrf-token");
  if (csrf) headers.set("x-csrf-token", csrf);
  const key = request.headers.get("idempotency-key");
  if (key && IDEMPOTENCY_KEY.test(key)) headers.set("idempotency-key", key);

  let body: string | undefined;
  if (target.body) {
    body = await request.text();
    if (body.length > BODY_LIMIT)
      return refusal(413, "not-allowed", "The request body is too large.");
    headers.set("content-type", "application/json");
  }

  let answer: Response;
  try {
    answer = await doFetch(new URL(target.path, url), {
      method: target.method,
      headers,
      ...(body !== undefined ? { body } : {}),
      cache: "no-store",
      redirect: "error",
      signal: request.signal,
    });
  } catch {
    return refusal(
      502,
      "unreachable",
      `factory serve is not reachable at ${new URL(url).origin}.`,
    );
  }

  const text = await answer.text();
  // A bad read token is the console's own configuration problem, not an approver refusal.
  if (answer.status === 403 && /"error"\s*:\s*"forbidden"/.test(text)) {
    return errorResponse(
      401,
      "unauthorized",
      "factory serve refused the token. Check FACTORY_TOKEN or the token file.",
    );
  }

  const out = new Headers({
    "content-type":
      answer.headers.get("content-type") ?? "application/json; charset=utf-8",
    "cache-control": "no-store",
  });
  const retry = answer.headers.get("retry-after");
  if (retry) out.set("retry-after", retry);
  const replay = answer.headers.get("idempotent-replay");
  if (replay) out.set("idempotent-replay", replay);
  const cookies =
    typeof answer.headers.getSetCookie === "function"
      ? answer.headers.getSetCookie()
      : [answer.headers.get("set-cookie") ?? ""].filter(Boolean);
  for (const cookie of cookies)
    if (cookie.startsWith(`${APPROVER_COOKIE}=`))
      out.append("set-cookie", rewriteSetCookie(cookie));

  return new Response(answer.status === 204 ? null : text, {
    status: answer.status,
    headers: out,
  });
}

export type { ProxyError };
