import { describe, expect, it, vi } from "vitest";

import {
  approverCookie,
  proxyApprover,
  resolveApprover,
  rewriteSetCookie,
} from "./approver-proxy";

const SECRET = "the-read-token-AbCdEfGh";
const load = () => ({
  url: "http://127.0.0.1:4477",
  token: { ok: true as const, token: SECRET },
});

const request = (
  method: string,
  path: string,
  init: { headers?: Record<string, string>; body?: unknown } = {},
) =>
  new Request(`http://localhost:4202/api/factory/${path}`, {
    method,
    headers: {
      host: "localhost:4202",
      origin: "http://localhost:4202",
      ...(init.body !== undefined
        ? { "content-type": "application/json" }
        : {}),
      ...init.headers,
    },
    ...(init.body !== undefined ? { body: JSON.stringify(init.body) } : {}),
  });

function upstream(
  status: number,
  body: unknown,
  headers: [string, string][] = [],
) {
  const fetcher = vi.fn(async (...args: [URL | string, RequestInit?]) => {
    void args;
    const answer = new Headers({ "content-type": "application/json" });
    for (const [name, value] of headers) answer.append(name, value);
    return new Response(status === 204 ? null : JSON.stringify(body), {
      status,
      headers: answer,
    });
  });
  return fetcher as typeof fetch & typeof fetcher;
}

describe("resolveApprover", () => {
  it("allows only the session and decide routes", () => {
    expect(resolveApprover("POST", ["approver", "session"])?.path).toBe(
      "/api/v1/approver/session",
    );
    expect(resolveApprover("DELETE", ["approver", "session"])?.method).toBe(
      "DELETE",
    );
    expect(resolveApprover("POST", ["approvals", "ap-1", "decide"])?.path).toBe(
      "/api/v1/approvals/ap-1/decide",
    );
    expect(resolveApprover("GET", ["approver", "session"])).toBeUndefined();
    expect(
      resolveApprover("POST", ["approvals", "..", "decide"]),
    ).toBeUndefined();
    expect(resolveApprover("POST", ["board"])).toBeUndefined();
    expect(resolveApprover("POST", ["approvals", "ap-1"])).toBeUndefined();
  });
});

describe("cookies", () => {
  it("reads only the approver cookie", () => {
    expect(approverCookie("a=1; factory_approver=abc; b=2")).toBe("abc");
    expect(approverCookie("a=1")).toBeUndefined();
    expect(approverCookie(null)).toBeUndefined();
  });

  it("moves the API cookie path and keeps its flags", () => {
    const out = rewriteSetCookie(
      "factory_approver=s3cret; HttpOnly; SameSite=Strict; Path=/api/v1; Max-Age=28800",
    );
    expect(out).toBe(
      "factory_approver=s3cret; HttpOnly; SameSite=Strict; Path=/api/factory; Max-Age=28800",
    );
  });
});

describe("proxyApprover", () => {
  it("passes Set-Cookie through on a path the console serves and keeps the secret out of the body", async () => {
    const doFetch = upstream(
      200,
      {
        csrf: "csrf-1",
        expiresAt: "2026-12-20T10:00:00Z",
        credential: "session:ab12cd34",
      },
      [
        [
          "set-cookie",
          "factory_approver=SESSIONSECRET; HttpOnly; SameSite=Strict; Path=/api/v1; Max-Age=28800",
        ],
      ],
    );
    const answer = await proxyApprover(
      request("POST", "approver/session", { body: { code: "ABCD2345" } }),
      ["approver", "session"],
      { load, fetch: doFetch },
    );
    expect(answer.status).toBe(200);
    const cookie = answer.headers.get("set-cookie") ?? "";
    expect(cookie).toContain("factory_approver=SESSIONSECRET");
    expect(cookie).toContain("HttpOnly");
    expect(cookie).toContain("SameSite=Strict");
    expect(cookie).toContain("Path=/api/factory");
    expect(cookie).not.toContain("Path=/api/v1");
    const text = await answer.text();
    expect(text).toContain("csrf-1");
    expect(text).not.toContain("SESSIONSECRET");
    expect(text).not.toContain(SECRET);
    expect(JSON.stringify([...answer.headers])).not.toContain(SECRET);
    // The request to the API carries the token, the code, and the console's own origin.
    const [url, init] = doFetch.mock.calls[0] as [URL, RequestInit];
    expect(String(url)).toBe("http://127.0.0.1:4477/api/v1/approver/session");
    const sent = new Headers(init.headers);
    expect(sent.get("authorization")).toBe(`Bearer ${SECRET}`);
    expect(sent.get("origin")).toBe("http://localhost:4202");
    expect(init.body).toBe(JSON.stringify({ code: "ABCD2345" }));
  });

  it("forwards the cookie, CSRF token, and Idempotency-Key on decide, and nothing else from the browser", async () => {
    const doFetch = upstream(200, {
      approval: { id: "ap-1", status: "approved" },
      message: "ok",
    });
    const answer = await proxyApprover(
      request("POST", "approvals/ap-1/decide", {
        body: { decision: "approve", issue: "bd-2" },
        headers: {
          cookie: "other=1; factory_approver=SESSIONSECRET",
          "x-csrf-token": "csrf-1",
          "idempotency-key": "key-12345678",
          authorization: "Bearer attacker",
        },
      }),
      ["approvals", "ap-1", "decide"],
      { load, fetch: doFetch },
    );
    expect(answer.status).toBe(200);
    const [url, init] = doFetch.mock.calls[0] as [URL, RequestInit];
    expect(String(url)).toBe(
      "http://127.0.0.1:4477/api/v1/approvals/ap-1/decide",
    );
    const sent = new Headers(init.headers);
    expect(sent.get("cookie")).toBe("factory_approver=SESSIONSECRET");
    expect(sent.get("x-csrf-token")).toBe("csrf-1");
    expect(sent.get("idempotency-key")).toBe("key-12345678");
    expect(sent.get("authorization")).toBe(`Bearer ${SECRET}`);
  });

  it("passes API refusals and Retry-After through unchanged", async () => {
    const body = {
      error: "locked_out",
      message: "Too many wrong codes. Try again in 30 s.",
      retryAfter: 30,
    };
    const doFetch = upstream(429, body, [["retry-after", "30"]]);
    const answer = await proxyApprover(
      request("POST", "approver/session", { body: { code: "ZZZZZZZZ" } }),
      ["approver", "session"],
      { load, fetch: doFetch },
    );
    expect(answer.status).toBe(429);
    expect(answer.headers.get("retry-after")).toBe("30");
    expect(await answer.json()).toEqual(body);
  });

  it("clears the cookie on DELETE and answers 204", async () => {
    const doFetch = upstream(204, undefined, [
      [
        "set-cookie",
        "factory_approver=; HttpOnly; SameSite=Strict; Path=/api/v1; Max-Age=0",
      ],
    ]);
    const answer = await proxyApprover(
      request("DELETE", "approver/session", {
        headers: { cookie: "factory_approver=S" },
      }),
      ["approver", "session"],
      { load, fetch: doFetch },
    );
    expect(answer.status).toBe(204);
    expect(answer.headers.get("set-cookie")).toContain("Path=/api/factory");
    expect(answer.headers.get("set-cookie")).toContain("Max-Age=0");
  });

  it("drops cookies other than the approver cookie", async () => {
    const doFetch = upstream(200, {}, [["set-cookie", "tracker=1; Path=/"]]);
    const answer = await proxyApprover(
      request("POST", "approver/session", { body: { code: "ABCD2345" } }),
      ["approver", "session"],
      { load, fetch: doFetch },
    );
    expect(answer.headers.get("set-cookie")).toBeNull();
  });

  it("refuses a request from another origin or with none, before it reaches the API", async () => {
    const doFetch = upstream(200, {});
    for (const origin of ["http://evil.example", undefined]) {
      const req = new Request(
        "http://localhost:4202/api/factory/approver/session",
        {
          method: "POST",
          headers: {
            host: "localhost:4202",
            "content-type": "application/json",
            ...(origin ? { origin } : {}),
          },
          body: "{}",
        },
      );
      const answer = await proxyApprover(req, ["approver", "session"], {
        load,
        fetch: doFetch,
      });
      expect(answer.status).toBe(403);
    }
    expect(doFetch).not.toHaveBeenCalled();
  });

  it("answers no-token, unreachable, and a refused token as console errors", async () => {
    const noToken = await proxyApprover(
      request("POST", "approver/session", { body: {} }),
      ["approver", "session"],
      {
        load: () => ({ url: "http://x", token: { ok: false, reason: "none" } }),
      },
    );
    expect(noToken.status).toBe(503);
    expect((await noToken.json()).code).toBe("no-token");

    const down = await proxyApprover(
      request("POST", "approver/session", { body: {} }),
      ["approver", "session"],
      {
        load,
        fetch: (async () => {
          throw new Error("ECONNREFUSED");
        }) as unknown as typeof fetch,
      },
    );
    expect(down.status).toBe(502);
    expect((await down.json()).code).toBe("unreachable");

    const refused = await proxyApprover(
      request("POST", "approver/session", { body: {} }),
      ["approver", "session"],
      {
        load,
        fetch: upstream(403, { error: "forbidden", message: "bad token" }),
      },
    );
    expect(refused.status).toBe(401);
    expect((await refused.json()).code).toBe("unauthorized");
  });

  it("does not allow other routes or methods", async () => {
    const doFetch = upstream(200, {});
    const answer = await proxyApprover(
      request("POST", "board", { body: {} }),
      ["board"],
      { load, fetch: doFetch },
    );
    expect(answer.status).toBe(404);
    expect(doFetch).not.toHaveBeenCalled();
  });
});
