import { vi } from "vitest";

export interface MockRequest {
  method: string;
  path: string;
  headers: Headers;
  body: unknown;
}

export interface MockAnswer {
  status?: number;
  body?: unknown;
  headers?: Record<string, string>;
}

/** A handler for a non-GET route, keyed `"POST approver/session"`, `"POST approvals/ap-1/decide"`. */
export type MockHandler = (request: MockRequest) => MockAnswer;

/**
 * Stubs fetch with fixture JSON by proxy path (`board`, `runs/active`, ...). Unknown paths answer 404.
 * `handlers` answers the approver routes (and any other write) with a status, a body, and headers.
 */
export function mockFactory(
  routes: Record<string, unknown>,
  handlers: Record<string, MockHandler> = {},
) {
  const fetcher = vi.fn(
    async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = new URL(String(input), "http://localhost");
      const path = url.pathname.replace("/api/factory/", "");
      const method = (init?.method ?? "GET").toUpperCase();
      if (method !== "GET") {
        const handler = handlers[`${method} ${path}`];
        if (!handler)
          return new Response(
            JSON.stringify({ error: "Not found.", code: "http" }),
            { status: 404 },
          );
        const raw = typeof init?.body === "string" ? init.body : undefined;
        const answer = handler({
          method,
          path,
          headers: new Headers(init?.headers),
          body: raw ? (JSON.parse(raw) as unknown) : undefined,
        });
        return new Response(
          answer.status === 204 ? null : JSON.stringify(answer.body ?? {}),
          {
            status: answer.status ?? 200,
            headers: {
              "content-type": "application/json",
              ...(answer.headers ?? {}),
            },
          },
        );
      }
      const key =
        path +
        (url.search && routes[path + url.search] !== undefined
          ? url.search
          : "");
      const body = routes[key] ?? routes[path];
      if (body === undefined)
        return new Response(
          JSON.stringify({ error: "Not found.", code: "http" }),
          { status: 404 },
        );
      return new Response(JSON.stringify(body), {
        status: 200,
        headers: { "content-type": "application/json" },
      });
    },
  );
  vi.stubGlobal("fetch", fetcher);
  return fetcher;
}
