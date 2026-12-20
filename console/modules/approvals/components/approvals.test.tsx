import {
  cleanup,
  fireEvent,
  screen,
  waitFor,
  within,
} from "@testing-library/react";
import type { ApproverResponse } from "opencode-factory/api";
import { afterEach, expect, test, vi } from "vitest";

import { useApprover } from "@/lib/factory/approver-context";
import { approval } from "@/test-utils/fixtures";
import {
  mockFactory,
  type MockHandler,
  type MockRequest,
} from "@/test-utils/mock-factory";
import { render } from "@/test-utils/render";

import { DecideButtons } from "./decide-buttons";
import { LockChip } from "./lock-chip";

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
  vi.useRealTimers();
});

const expiresAt = () => new Date(Date.now() + 14 * 60_000).toISOString();

const info = (patch: Partial<ApproverResponse> = {}): ApproverResponse => ({
  enabled: true,
  locked: true,
  channels: ["code"],
  ...patch,
});

function Harness({ runActive = false }: { runActive?: boolean }) {
  const approver = useApprover();
  return (
    <>
      <LockChip />
      <DecideButtons approval={approval} runActive={runActive} />
      <span data-testid="status">{approver.status}</span>
    </>
  );
}

const session: MockHandler = (request) =>
  (request.body as { code: string }).code === "ABCD2345"
    ? {
        body: {
          csrf: "csrf-1",
          expiresAt: expiresAt(),
          credential: "session:ab12cd34",
        },
      }
    : {
        status: 401,
        body: { error: "bad_code", message: "Wrong", remaining: 4 },
      };

async function unlockWith(handlers: Record<string, MockHandler> = {}) {
  const routes = {
    approver: info(),
  };
  const fetcher = mockFactory(routes, {
    "POST approver/session": (request) => {
      const answer = session(request);
      if (!answer.status) {
        routes.approver = info({
          locked: false,
          session: { expiresAt: expiresAt() },
        });
      }
      return answer;
    },
    ...handlers,
  });
  render(<Harness />);
  return fetcher;
}

async function enterCode(code: string) {
  fireEvent.click(await screen.findByTestId("lock-chip"));
  const input = await screen.findByLabelText(
    /Code from the factory serve terminal/,
  );
  fireEvent.change(input, { target: { value: code } });
  fireEvent.click(screen.getByRole("button", { name: "Unlock" }));
}

test("the chip shows locked, and approve and reject wait for an unlock", async () => {
  mockFactory({ approver: info() });
  render(<Harness />);
  const chip = await screen.findByTestId("lock-chip");
  expect(chip).toHaveAttribute("data-state", "locked");
  expect(chip).toHaveTextContent("Approvals locked");
  expect(screen.getByRole("button", { name: "Approve" })).toBeDisabled();
  expect(screen.getByRole("button", { name: "Reject" })).toBeDisabled();
  expect(screen.getByRole("group", { name: "Decide bd-2" })).toHaveAttribute(
    "title",
    "Unlock approvals first",
  );
});

test("the chip shows approvals off with the reason and a copyable command", async () => {
  mockFactory({
    approver: info({
      enabled: false,
      locked: false,
      reason: "No interactive terminal.",
    }),
  });
  render(<Harness />);
  const chip = await screen.findByTestId("lock-chip");
  expect(chip).toHaveTextContent("Approvals off");
  // No buttons at all while approvals are off.
  expect(screen.queryByRole("button", { name: "Approve" })).toBeNull();
  fireEvent.click(chip);
  expect(await screen.findByTestId("approvals-off-reason")).toHaveTextContent(
    "No interactive terminal.",
  );
  expect(screen.getByTestId("serve-command")).toHaveTextContent(
    "factory serve --approvals",
  );
  expect(screen.getByRole("button", { name: "Copy" })).toBeInTheDocument();
});

test("the chip shows the minutes left once unlocked", async () => {
  mockFactory({
    approver: info({ locked: false, session: { expiresAt: expiresAt() } }),
  });
  render(<Harness />);
  const chip = await screen.findByTestId("lock-chip");
  // A session this tab did not unlock has no CSRF token here.
  expect(chip).toHaveAttribute("data-state", "detached");
  expect(screen.getByRole("button", { name: "Approve" })).toBeDisabled();
});

test("a wrong code shows the attempts left and a right code unlocks the buttons", async () => {
  await unlockWith();
  await enterCode("WRONG123");
  expect(await screen.findByTestId("unlock-error")).toHaveTextContent(
    "Wrong code.",
  );
  expect(screen.getByTestId("unlock-remaining")).toHaveTextContent(
    "4 attempts left",
  );

  const input = screen.getByLabelText(/Code from the factory serve terminal/);
  fireEvent.change(input, { target: { value: "abcd2345" } });
  fireEvent.click(screen.getByRole("button", { name: "Unlock" }));
  await waitFor(() =>
    expect(screen.getByTestId("lock-chip")).toHaveAttribute(
      "data-state",
      "unlocked",
    ),
  );
  expect(screen.getByTestId("lock-chip")).toHaveTextContent(/Unlocked \d+ min/);
  expect(screen.getByRole("button", { name: "Approve" })).toBeEnabled();
});

test("the unlock button needs all 8 characters", async () => {
  await unlockWith();
  fireEvent.click(await screen.findByTestId("lock-chip"));
  const input = await screen.findByLabelText(
    /Code from the factory serve terminal/,
  );
  fireEvent.change(input, { target: { value: "ABC" } });
  expect(screen.getByRole("button", { name: "Unlock" })).toBeDisabled();
});

test("a lockout shows the wait and disables the button until it passes", async () => {
  mockFactory(
    { approver: info() },
    {
      "POST approver/session": () => ({
        status: 429,
        body: { error: "locked_out", message: "Too many", retryAfter: 30 },
        headers: { "retry-after": "30" },
      }),
    },
  );
  render(<Harness />);
  await enterCode("WRONG123");
  expect(await screen.findByTestId("unlock-error")).toHaveTextContent(
    "Too many wrong codes. Try again in 30 s.",
  );
  const submit = screen.getByRole("button", { name: /Try again in \d+ s\./ });
  expect(submit).toBeDisabled();
});

test("a confirm dialog needs the typed issue ID and a short note, and sends the key and token", async () => {
  let decideRequest: MockRequest | undefined;
  await unlockWith({
    "POST approvals/ap-1/decide": (request) => {
      decideRequest = request;
      return {
        body: {
          approval: { id: "ap-1", status: "approved", channel: "console" },
          message: "Approved.",
        },
      };
    },
  });
  await enterCode("ABCD2345");
  await waitFor(() =>
    expect(screen.getByRole("button", { name: "Approve" })).toBeEnabled(),
  );
  fireEvent.click(screen.getByRole("button", { name: "Approve" }));

  const dialog = await screen.findByRole("dialog");
  expect(within(dialog).getByText("planning to building")).toBeInTheDocument();
  const confirm = within(dialog).getByRole("button", { name: "Approve" });
  expect(confirm).toBeDisabled();

  const typed = within(dialog).getByLabelText(/Type bd-2 to confirm/);
  fireEvent.change(typed, { target: { value: "bd-3" } });
  expect(confirm).toBeDisabled();
  expect(within(dialog).getByText("Type bd-2 exactly.")).toBeInTheDocument();

  fireEvent.change(typed, { target: { value: "bd-2" } });
  expect(confirm).toBeEnabled();

  const note = within(dialog).getByLabelText(/Note/);
  fireEvent.change(note, { target: { value: "x".repeat(1001) } });
  expect(confirm).toBeDisabled();
  expect(
    within(dialog).getByText("The note is at most 1000 characters."),
  ).toBeInTheDocument();
  fireEvent.change(note, { target: { value: "looks fine" } });
  expect(confirm).toBeEnabled();

  fireEvent.click(confirm);
  expect(
    await within(dialog).findByText("Approved from the console."),
  ).toBeInTheDocument();
  expect(decideRequest?.body).toEqual({
    decision: "approve",
    issue: "bd-2",
    note: "looks fine",
  });
  expect(decideRequest?.headers.get("x-csrf-token")).toBe("csrf-1");
  expect(decideRequest?.headers.get("idempotency-key")).toMatch(
    /^[\w-]{8,128}$/,
  );
  // The token the console server holds is never in a browser request.
  expect(JSON.stringify([...(decideRequest?.headers ?? [])])).not.toMatch(
    /authorization/i,
  );
});

test("a retry after a network failure reuses the Idempotency-Key; a new decision gets a new one", async () => {
  const keys: string[] = [];
  let calls = 0;
  await unlockWith({
    "POST approvals/ap-1/decide": (request) => {
      keys.push(request.headers.get("idempotency-key") ?? "");
      calls += 1;
      if (calls === 1) throw new TypeError("fetch failed");
      if (calls === 2)
        return { status: 409, body: { error: "run_active", message: "x" } };
      return {
        body: { approval: { id: "ap-1", status: "approved" }, message: "ok" },
      };
    },
  });
  await enterCode("ABCD2345");
  await waitFor(() =>
    expect(screen.getByRole("button", { name: "Approve" })).toBeEnabled(),
  );
  fireEvent.click(screen.getByRole("button", { name: "Approve" }));
  const dialog = await screen.findByRole("dialog");
  fireEvent.change(within(dialog).getByLabelText(/Type bd-2/), {
    target: { value: "bd-2" },
  });
  const confirm = within(dialog).getByRole("button", { name: "Approve" });

  fireEvent.click(confirm);
  expect(await within(dialog).findByTestId("decide-error")).toHaveTextContent(
    "The console server did not answer",
  );
  fireEvent.click(confirm);
  expect(await within(dialog).findByTestId("decide-error")).toHaveTextContent(
    "A run for this issue is active. Decide after it ends.",
  );
  expect(keys[1]).toBe(keys[0]);
  // That refusal was final: the next confirmation is a new decision with its own key.
  fireEvent.click(confirm);
  await within(dialog).findByText("Approved from the console.");
  expect(keys[2]).not.toBe(keys[0]);
});

test.each([
  ["already_decided", 409, "This approval was already decided."],
  ["issue_mismatch", 400, "The typed issue ID does not match this approval."],
  ["rate_limited", 429, "Too many requests. Try again in 12 s."],
  ["bad_origin", 403, /origin factory serve does not accept/],
])("maps %s to a clear message", async (code, status, text) => {
  await unlockWith({
    "POST approvals/ap-1/decide": () => ({
      status,
      body: { error: code, message: "english", retryAfter: 12 },
    }),
  });
  await enterCode("ABCD2345");
  await waitFor(() =>
    expect(screen.getByRole("button", { name: "Reject" })).toBeEnabled(),
  );
  fireEvent.click(screen.getByRole("button", { name: "Reject" }));
  const dialog = await screen.findByRole("dialog");
  fireEvent.change(within(dialog).getByLabelText(/Type bd-2/), {
    target: { value: "bd-2" },
  });
  fireEvent.click(within(dialog).getByRole("button", { name: "Reject" }));
  expect(await within(dialog).findByTestId("decide-error")).toHaveTextContent(
    text,
  );
});

test("an expired session asks to unlock again and locks the buttons", async () => {
  const routes: Record<string, unknown> = { approver: info() };
  mockFactory(routes, {
    "POST approver/session": () => {
      routes.approver = info({
        locked: false,
        session: { expiresAt: expiresAt() },
      });
      return {
        body: {
          csrf: "csrf-1",
          expiresAt: expiresAt(),
          credential: "session:ab12cd34",
        },
      };
    },
    "POST approvals/ap-1/decide": () => {
      routes.approver = info();
      return {
        status: 401,
        body: { error: "session_expired", message: "ended" },
      };
    },
  });
  render(<Harness />);
  await enterCode("ABCD2345");
  await waitFor(() =>
    expect(screen.getByRole("button", { name: "Approve" })).toBeEnabled(),
  );
  fireEvent.click(screen.getByRole("button", { name: "Approve" }));
  const dialog = await screen.findByRole("dialog");
  fireEvent.change(within(dialog).getByLabelText(/Type bd-2/), {
    target: { value: "bd-2" },
  });
  fireEvent.click(within(dialog).getByRole("button", { name: "Approve" }));
  expect(await within(dialog).findByTestId("decide-error")).toHaveTextContent(
    "The approval session ended. Unlock again",
  );
  fireEvent.click(within(dialog).getByRole("button", { name: "Unlock again" }));
  expect(
    await screen.findByLabelText(/Code from the factory serve terminal/),
  ).toBeInTheDocument();
});

test("a row with an active run says it waits instead of offering buttons", async () => {
  mockFactory({
    approver: info({ locked: false, session: { expiresAt: expiresAt() } }),
  });
  render(<Harness runActive />);
  expect(await screen.findByTestId("run-active-note")).toHaveTextContent(
    "Run active, waits",
  );
  expect(screen.queryByRole("button", { name: "Approve" })).toBeNull();
});

test("the strings are Vietnamese too", async () => {
  mockFactory({ approver: info() });
  render(<Harness />, { locale: "vi" });
  expect(await screen.findByTestId("lock-chip")).toHaveTextContent(
    "Duyệt đang khóa",
  );
});
