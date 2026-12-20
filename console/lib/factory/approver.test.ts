import { describe, expect, it } from "vitest";

import { loadMessages } from "@/lib/i18n/messages";

import {
  errorKey,
  FAILURE_CODES,
  isFinal,
  needsUnlock,
  readFailure,
} from "./approver";

describe("readFailure", () => {
  it("reads the API's error code with attempts left and the wait", () => {
    expect(
      readFailure(
        401,
        { error: "bad_code", message: "Wrong", remaining: 3 },
        null,
      ),
    ).toEqual({
      status: 401,
      code: "bad_code",
      message: "Wrong",
      remaining: 3,
    });
    expect(
      readFailure(429, { error: "locked_out", retryAfter: 30 }, "30"),
    ).toMatchObject({ code: "locked_out", retryAfter: 30 });
  });

  it("falls back to the Retry-After header", () => {
    expect(readFailure(429, { error: "rate_limited" }, "12").retryAfter).toBe(
      12,
    );
  });

  it("reads the console's own proxy error by its code", () => {
    expect(
      readFailure(503, { error: "No token.", code: "no-token" }, null),
    ).toMatchObject({ code: "no-token", message: "No token." });
  });

  it("maps anything else to unknown", () => {
    expect(readFailure(500, "nope", null).code).toBe("unknown");
    expect(readFailure(500, { error: "weird" }, null).code).toBe("unknown");
  });

  it("knows which refusals mean unlock again", () => {
    for (const code of ["session_expired", "no_session", "bad_csrf"] as const)
      expect(needsUnlock(code)).toBe(true);
    expect(needsUnlock("run_active")).toBe(false);
  });

  it("keeps the key for retries and drops it on a final answer", () => {
    expect(isFinal({ status: 0, code: "network" })).toBe(false);
    expect(isFinal({ status: 502, code: "apply_failed" })).toBe(false);
    expect(isFinal({ status: 429, code: "rate_limited" })).toBe(false);
    expect(isFinal({ status: 409, code: "already_decided" })).toBe(true);
    expect(isFinal({ status: 401, code: "session_expired" })).toBe(true);
  });
});

describe("error messages", () => {
  it("has a message in both locales for every code", () => {
    for (const locale of ["en", "vi"] as const) {
      const messages = loadMessages(locale) as unknown as {
        Approver: { error: Record<string, string> };
      };
      for (const code of FAILURE_CODES)
        expect(
          messages.Approver.error[errorKey(code)],
          `${locale} ${code}`,
        ).toBeTruthy();
    }
  });
});
