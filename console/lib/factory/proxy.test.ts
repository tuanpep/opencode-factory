import { describe, expect, it } from "vitest";

import { proxyGet, resolveUpstream } from "./proxy";

const q = (text = "") => new URLSearchParams(text);
const token = "AbCdEfGhIjKlMnOpQr";
const load = () => ({
  url: "http://127.0.0.1:4477",
  token: { ok: true as const, token },
});

describe("resolveUpstream", () => {
  it("maps the allowed paths", () => {
    expect(resolveUpstream(["health"], q())?.path).toBe("/api/v1/health");
    expect(resolveUpstream(["board"], q())?.path).toBe("/api/v1/board");
    expect(resolveUpstream(["runs", "active"], q())?.path).toBe(
      "/api/v1/runs/active",
    );
    expect(resolveUpstream(["epics", "bd-1"], q())?.path).toBe(
      "/api/v1/epics/bd-1",
    );
    expect(resolveUpstream(["issues", "bd-1.2"], q())?.path).toBe(
      "/api/v1/issues/bd-1.2",
    );
    expect(
      resolveUpstream(["runs", "run-20261219090000-abc123", "log"], q())
        ?.stream,
    ).toBe(true);
    expect(resolveUpstream(["stream"], q())?.stream).toBe(true);
    expect(resolveUpstream(["capacity"], q())?.path).toBe("/api/v1/capacity");
    expect(resolveUpstream(["open-epics"], q())?.path).toBe(
      "/api/v1/open-epics",
    );
    expect(resolveUpstream(["stats"], q("since=7d&by=day"))).toMatchObject({
      path: "/api/v1/stats",
      search: "?since=7d&by=day",
      stream: false,
    });
    expect(
      resolveUpstream(["stats"], q("since=2026-12-01&by=phase"))?.search,
    ).toBe("?since=2026-12-01&by=phase");
    expect(resolveUpstream(["epics", "bd-1", "log"], q())).toMatchObject({
      path: "/api/v1/epics/bd-1/log",
      stream: true,
    });
    expect(
      resolveUpstream(["runs", "run-20261219090000-abc123", "trace"], q()),
    ).toMatchObject({
      path: "/api/v1/runs/run-20261219090000-abc123/trace",
      stream: false,
    });
  });

  it("keeps allowed query params only", () => {
    expect(resolveUpstream(["board"], q("attention=1"))).toMatchObject({
      path: "/api/v1/board",
      search: "?attention=1",
    });
    expect(resolveUpstream(["board"], q("attention=0"))).toBeUndefined();
    expect(resolveUpstream(["runs"], q("issue=bd-1&limit=20"))?.search).toBe(
      "?issue=bd-1&limit=20",
    );
    expect(
      resolveUpstream(["events"], q("since=2026-12-19T09:00:00Z&limit=5"))
        ?.search,
    ).toContain("limit=5");
  });

  it("only forwards run-scoped session reads, with no caller-selected session", () => {
    const path = ["runs", "run-20261219090000-abc123", "session"];
    expect(resolveUpstream(path, q())).toEqual({
      path: "/api/v1/runs/run-20261219090000-abc123/session",
      search: "",
      stream: false,
    });
    expect(resolveUpstream(path, q("session=ses_other"))).toBeUndefined();
    expect(
      resolveUpstream(["runs", "ses_primary", "session"], q()),
    ).toBeUndefined();
    expect(resolveUpstream([...path, "interrupt"], q())).toBeUndefined();
  });

  it("rejects anything off the list", () => {
    const rejected: [string[], string?][] = [
      [[]],
      [["token"]],
      [["board", "x"]],
      [["runs", "bd-1"]],
      [["runs", "..", "log"]],
      [["runs", "nope", "log"]],
      [["runs", "nope", "trace"]],
      [["runs", "run-20261219090000-abc123", "trace", "x"]],
      [["capacity", "x"]],
      [["stats"], "by=week"],
      [["stats"], "since=../etc"],
      [["stats"], "since=7 d"],
      [["stats"], "foo=1"],
      [["stats", "x"]],
      [["epics", "..", "log"]],
      [["epics", "bd-1", "log", "x"]],
      [["epics", "bd-1", "trace"]],
      [["capacity"], "foo=1"],
      [["issues", "../board"]],
      [["issues", "a/b"]],
      [["epics", ".."]],
      [["approve"]],
      [["health"], "token=abc"],
      [["runs"], "limit=abc"],
      [["runs"], "issue=../x"],
      [["board"], "foo=1"],
    ];
    for (const [segments, query] of rejected)
      expect(
        resolveUpstream(segments, q(query)),
        JSON.stringify(segments),
      ).toBeUndefined();
  });
});

describe("proxyGet", () => {
  const request = (path: string, init: RequestInit = {}) =>
    new Request(`http://localhost:4202/api/factory/${path}`, init);

  it("forwards the Bearer token and passes status and JSON through", async () => {
    let seen: { url: string; headers: Headers } | undefined;
    const fetcher = (async (url: URL, init: RequestInit) => {
      seen = { url: String(url), headers: new Headers(init.headers) };
      return new Response('{"columns":{}}', {
        status: 200,
        headers: { "content-type": "application/json" },
      });
    }) as unknown as typeof fetch;
    const response = await proxyGet(request("board"), ["board"], {
      load,
      fetch: fetcher,
    });
    expect(response.status).toBe(200);
    expect(await response.json()).toEqual({ columns: {} });
    expect(seen?.url).toBe("http://127.0.0.1:4477/api/v1/board");
    expect(seen?.headers.get("authorization")).toBe(`Bearer ${token}`);
  });

  it("passes an upstream 404 through", async () => {
    const fetcher = (async () =>
      new Response('{"error":"No epic bd-9."}', {
        status: 404,
        headers: { "content-type": "application/json" },
      })) as unknown as typeof fetch;
    const response = await proxyGet(request("epics/bd-9"), ["epics", "bd-9"], {
      load,
      fetch: fetcher,
    });
    expect(response.status).toBe(404);
    expect(await response.json()).toEqual({ error: "No epic bd-9." });
  });

  it("answers 404 for a path off the allowlist without calling factory serve", async () => {
    const fetcher = (async () => {
      throw new Error("must not fetch");
    }) as unknown as typeof fetch;
    const response = await proxyGet(request("approve"), ["approve"], {
      load,
      fetch: fetcher,
    });
    expect(response.status).toBe(404);
    expect((await response.json()).code).toBe("not-allowed");
  });

  it("says so when factory serve is not reachable", async () => {
    const fetcher = (async () => {
      throw new TypeError("fetch failed");
    }) as unknown as typeof fetch;
    const response = await proxyGet(request("board"), ["board"], {
      load,
      fetch: fetcher,
    });
    expect(response.status).toBe(502);
    expect((await response.json()).code).toBe("unreachable");
  });

  it("says so when the token is wrong, without echoing it", async () => {
    const fetcher = (async () =>
      new Response('{"error":"Missing or bad token."}', {
        status: 403,
      })) as unknown as typeof fetch;
    const response = await proxyGet(request("board"), ["board"], {
      load,
      fetch: fetcher,
    });
    expect(response.status).toBe(401);
    const text = await response.text();
    expect(text).toContain("unauthorized");
    expect(text).not.toContain(token);
  });

  it("answers 503 when there is no token", async () => {
    const response = await proxyGet(request("board"), ["board"], {
      load: () => ({
        url: "http://x",
        token: { ok: false, reason: "No token file." },
      }),
    });
    expect(response.status).toBe(503);
    expect((await response.json()).code).toBe("no-token");
  });

  it("streams events and forwards Last-Event-ID", async () => {
    let headers: Headers | undefined;
    const fetcher = (async (_url: URL, init: RequestInit) => {
      headers = new Headers(init.headers);
      return new Response("id: 5\nevent: resync\ndata: {}\n\n", {
        status: 200,
        headers: { "content-type": "text/event-stream" },
      });
    }) as unknown as typeof fetch;
    const response = await proxyGet(
      request("stream", { headers: { "last-event-id": "4" } }),
      ["stream"],
      { load, fetch: fetcher },
    );
    expect(response.headers.get("content-type")).toContain("text/event-stream");
    expect(headers?.get("last-event-id")).toBe("4");
    expect(headers?.get("accept")).toBe("text/event-stream");
    expect(await response.text()).toContain("event: resync");
  });

  it("tails a log only when the client asks for an event stream", async () => {
    const accepts: (string | null)[] = [];
    const fetcher = (async (_url: URL, init: RequestInit) => {
      accepts.push(new Headers(init.headers).get("accept"));
      return new Response("text", {
        status: 200,
        headers: { "content-type": "text/plain" },
      });
    }) as unknown as typeof fetch;
    const path = ["runs", "run-20261219090000-abc123", "log"];
    await proxyGet(request(path.join("/")), path, { load, fetch: fetcher });
    await proxyGet(
      request(path.join("/"), { headers: { accept: "text/event-stream" } }),
      path,
      { load, fetch: fetcher },
    );
    expect(accepts[0]).toContain("application/json");
    expect(accepts[1]).toBe("text/event-stream");
  });
});
