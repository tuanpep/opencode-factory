import { vi } from "vitest";

/** Stubs fetch with fixture JSON by proxy path (`board`, `runs/active`, ...). Unknown paths answer 404. */
export function mockFactory(routes: Record<string, unknown>) {
  const fetcher = vi.fn(async (input: RequestInfo | URL) => {
    const url = new URL(String(input), "http://localhost");
    const key =
      url.pathname.replace("/api/factory/", "") +
      (url.search &&
      routes[url.pathname.replace("/api/factory/", "") + url.search] !==
        undefined
        ? url.search
        : "");
    const body =
      routes[key] ?? routes[url.pathname.replace("/api/factory/", "")];
    if (body === undefined)
      return new Response(
        JSON.stringify({ error: "Not found.", code: "http" }),
        { status: 404 },
      );
    return new Response(JSON.stringify(body), {
      status: 200,
      headers: { "content-type": "application/json" },
    });
  });
  vi.stubGlobal("fetch", fetcher);
  return fetcher;
}
