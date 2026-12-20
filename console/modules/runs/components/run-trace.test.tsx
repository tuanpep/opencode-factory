import {
  cleanup,
  fireEvent,
  screen,
  waitFor,
  within,
} from "@testing-library/react";
import type { RunTraceResponse } from "opencode-factory/api";
import { afterEach, expect, test, vi } from "vitest";

import { trace } from "@/test-utils/fixtures";
import { render } from "@/test-utils/render";

import { RunTrace, TraceWaterfall } from "./run-trace";

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

const stub = (bodies: () => RunTraceResponse) =>
  vi.stubGlobal(
    "fetch",
    vi.fn(
      async () =>
        new Response(JSON.stringify(bodies()), {
          status: 200,
          headers: { "content-type": "application/json" },
        }),
    ),
  );

test("draws an error, a retry, and a permission span, and opens one as text", async () => {
  stub(() => trace);
  render(<RunTrace run={trace.run} active={false} />);
  const list = await screen.findByRole("list", { name: "Trace" });
  const looks = within(list)
    .getAllByRole("button")
    .map((button) => button.getAttribute("data-look"));
  expect(looks).toEqual(["step", "error", "retry", "permission"]);

  fireEvent.click(
    within(list).getByRole("button", { name: /^bash, Tool call/ }),
  );
  const detail = screen.getByTestId("span-detail");
  expect(detail).toHaveTextContent("npm test");
  expect(detail).toHaveTextContent("exit 1");
  expect(detail.querySelector("pre")).not.toBeNull();
});

test("renders untrusted span text as text, not markup", async () => {
  stub(() => ({
    ...trace,
    spans: [
      {
        ...(trace.spans[1] as NonNullable<(typeof trace.spans)[number]>),
        input: "<img src=x onerror=alert(1)>",
      },
    ],
  }));
  render(<RunTrace run={trace.run} active={false} />);
  fireEvent.click(await screen.findByRole("button", { name: /^bash/ }));
  expect(screen.getByTestId("span-detail").querySelector("img")).toBeNull();
  expect(screen.getByTestId("span-detail")).toHaveTextContent(
    "<img src=x onerror=alert(1)>",
  );
});

test("draws the idle tail to now for an active run only", () => {
  const spans = trace.spans.slice(0, 2);
  const { rerender } = render(
    <TraceWaterfall spans={spans} active={false} now={Date.now()} />,
  );
  expect(screen.queryByTestId("idle-tail")).toBeNull();
  rerender(<TraceWaterfall spans={spans} active now={Date.now() + 120_000} />);
  expect(screen.getByTestId("idle-tail")).toBeInTheDocument();
});

test("an active run picks up spans as its trace grows", async () => {
  let calls = 0;
  stub(() => {
    calls += 1;
    return calls === 1
      ? { ...trace, spans: trace.spans.slice(0, 1), total: 1 }
      : trace;
  });
  render(<RunTrace run={trace.run} active pollMs={50} />);
  const list = await screen.findByRole("list", { name: "Trace" });
  expect(within(list).getAllByRole("button")).toHaveLength(1);
  await waitFor(() =>
    expect(within(list).getAllByRole("button")).toHaveLength(4),
  );
});

test("says so when nothing is recorded", async () => {
  stub(() => ({ ...trace, spans: [], total: 0 }));
  render(<RunTrace run={trace.run} active={false} />);
  expect(await screen.findByText("No steps recorded yet.")).toBeInTheDocument();
});

test("says no trace was recorded when the server has none, instead of an error", async () => {
  vi.stubGlobal(
    "fetch",
    vi.fn(
      async () =>
        new Response(JSON.stringify({ error: "No trace for run." }), {
          status: 404,
          headers: { "content-type": "application/json" },
        }),
    ),
  );
  render(<RunTrace run={trace.run} active={false} />);
  expect(await screen.findByTestId("trace-missing")).toHaveTextContent(
    "No trace was recorded for this run.",
  );
  expect(screen.queryByRole("alert")).toBeNull();
});
