import type {
  ApproverErrorCode,
  ApproverResponse,
  ApproverSessionResponse,
  DecideRequest,
  DecideResponse,
} from "opencode-factory/api";

import { BASE } from "./client";
import type { ProxyErrorCode } from "./proxy";

/** Browser side of the approver routes. The session secret is an HttpOnly cookie the browser never reads; the CSRF token is held in memory by the caller. */

export type ApproverFailureCode =
  ApproverErrorCode | ProxyErrorCode | "network" | "unknown";

export interface ApproverFailure {
  status: number;
  code: ApproverFailureCode;
  /** The API's own English reason. Shown only as a fallback: the console translates by `code`. */
  message?: string;
  remaining?: number;
  /** Seconds to wait, from the body or the Retry-After header. */
  retryAfter?: number;
}

export class ApproverError extends Error {
  readonly failure: ApproverFailure;
  constructor(failure: ApproverFailure) {
    super(failure.message ?? failure.code);
    this.name = "ApproverError";
    this.failure = failure;
  }
}

const KNOWN: readonly string[] = [
  "not_local",
  "approvals_disabled",
  "bad_request",
  "bad_origin",
  "no_session",
  "session_expired",
  "bad_csrf",
  "issue_mismatch",
  "no_approval",
  "already_decided",
  "run_active",
  "rate_limited",
  "apply_failed",
  "bad_code",
  "code_expired",
  "locked_out",
  "idempotency_mismatch",
  "not-allowed",
  "no-token",
  "unreachable",
  "unauthorized",
];

const number = (value: unknown): number | undefined =>
  typeof value === "number" && Number.isFinite(value) ? value : undefined;

/** Turns a failed answer into one shape: the API's `{ error: <code>, message, remaining, retryAfter }` or the proxy's `{ error: <text>, code }`. */
export function readFailure(
  status: number,
  body: unknown,
  retryAfterHeader: string | null,
): ApproverFailure {
  const data = (body && typeof body === "object" ? body : {}) as Record<
    string,
    unknown
  >;
  const raw =
    typeof data.code === "string"
      ? data.code
      : typeof data.error === "string"
        ? data.error
        : "";
  const header = retryAfterHeader ? Number(retryAfterHeader) : undefined;
  const retryAfter =
    number(data.retryAfter) ??
    (header !== undefined && Number.isFinite(header) ? header : undefined);
  const remaining = number(data.remaining);
  const message =
    typeof data.message === "string"
      ? data.message
      : typeof data.error === "string" && data.error !== raw
        ? data.error
        : undefined;
  return {
    status,
    code: KNOWN.includes(raw) ? (raw as ApproverFailureCode) : "unknown",
    ...(message ? { message } : {}),
    ...(remaining !== undefined ? { remaining } : {}),
    ...(retryAfter !== undefined ? { retryAfter } : {}),
  };
}

async function send<T>(
  path: string,
  init: {
    method: "POST" | "DELETE";
    body?: unknown;
    csrf?: string;
    idempotencyKey?: string;
  },
): Promise<T | undefined> {
  const headers: Record<string, string> = { accept: "application/json" };
  if (init.body !== undefined) headers["content-type"] = "application/json";
  if (init.csrf) headers["x-csrf-token"] = init.csrf;
  if (init.idempotencyKey) headers["idempotency-key"] = init.idempotencyKey;
  let response: Response;
  try {
    response = await fetch(`${BASE}/${path}`, {
      method: init.method,
      headers,
      credentials: "same-origin",
      cache: "no-store",
      ...(init.body !== undefined ? { body: JSON.stringify(init.body) } : {}),
    });
  } catch {
    throw new ApproverError({ status: 0, code: "network" });
  }
  if (response.status === 204) return undefined;
  const body: unknown = await response.json().catch(() => undefined);
  if (!response.ok)
    throw new ApproverError(
      readFailure(response.status, body, response.headers.get("retry-after")),
    );
  return body as T;
}

export async function unlock(code: string): Promise<ApproverSessionResponse> {
  return (await send<ApproverSessionResponse>("approver/session", {
    method: "POST",
    body: { code },
  })) as ApproverSessionResponse;
}

export async function lock(): Promise<void> {
  await send("approver/session", { method: "DELETE" });
}

export async function decide(input: {
  approval: string;
  request: DecideRequest;
  csrf: string;
  idempotencyKey: string;
}): Promise<DecideResponse> {
  return (await send<DecideResponse>(
    `approvals/${encodeURIComponent(input.approval)}/decide`,
    {
      method: "POST",
      body: input.request,
      csrf: input.csrf,
      idempotencyKey: input.idempotencyKey,
    },
  )) as DecideResponse;
}

/** Which refusals mean the person must unlock again. */
export function needsUnlock(code: ApproverFailureCode): boolean {
  return (
    code === "session_expired" || code === "no_session" || code === "bad_csrf"
  );
}

/** A refusal that gave a final answer: sending the same Idempotency-Key again would only get it again, so the next try is a new decision. */
export function isFinal(failure: ApproverFailure): boolean {
  return (
    failure.status >= 400 &&
    failure.status < 500 &&
    failure.code !== "rate_limited" &&
    failure.code !== "unauthorized"
  );
}

/** The `Approver.error.<key>` message for a code (proxy codes use underscores in the catalog). */
export function errorKey(code: ApproverFailureCode): string {
  return code.replace(/-/g, "_");
}

/** Every code the catalog must translate. */
export const FAILURE_CODES: readonly ApproverFailureCode[] = [
  ...(KNOWN as ApproverFailureCode[]),
  "network",
  "unknown",
];

export type { ApproverResponse };
