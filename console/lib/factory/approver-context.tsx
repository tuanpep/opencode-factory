"use client";

import { useQueryClient } from "@tanstack/react-query";
import type { DecideRequest, DecideResponse } from "opencode-factory/api";
import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useState,
  type ReactNode,
} from "react";

import {
  ApproverError,
  decide as decideRequest,
  lock as lockRequest,
  needsUnlock,
  unlock as unlockRequest,
} from "./approver";
import { keys } from "./keys";
import { useApproverInfo } from "./queries";

/**
 * `unavailable`: the answer did not come (older factory serve, no token, unreachable); no approve buttons show.
 * `detached`: a session is open but this tab does not hold its CSRF token (a reload, or another tab unlocked it).
 */
export type ApproverStatus =
  "loading" | "unavailable" | "off" | "locked" | "unlocked" | "detached";

export interface ApproverContextValue {
  status: ApproverStatus;
  /** Why approvals are off, from factory serve. */
  reason: string | undefined;
  /** ISO time the open session ends if idle. */
  expiresAt: string | undefined;
  /** Epoch milliseconds, refreshed every 30 seconds, for "minutes left". */
  now: number;
  unlockOpen: boolean;
  openUnlock: () => void;
  closeUnlock: () => void;
  /** Throws ApproverError. */
  unlock: (code: string) => Promise<void>;
  lock: () => Promise<void>;
  /** Throws ApproverError; a refusal that means "unlock again" also drops the CSRF token. */
  decide: (input: {
    approval: string;
    request: DecideRequest;
    idempotencyKey: string;
  }) => Promise<DecideResponse>;
}

const ApproverContext = createContext<ApproverContextValue | undefined>(
  undefined,
);

export function useApprover(): ApproverContextValue {
  const value = useContext(ApproverContext);
  if (!value)
    throw new Error("useApprover must be used inside ApproverProvider.");
  return value;
}

/**
 * Holds the approver state for the whole console. The CSRF token lives in this component's state only: never in
 * storage, never in a URL. A reload loses it on purpose; the session cookie is HttpOnly and the browser cannot read it.
 */
export function ApproverProvider({ children }: { children: ReactNode }) {
  const queryClient = useQueryClient();
  const info = useApproverInfo();
  const [csrf, setCsrf] = useState<string | undefined>(undefined);
  const [unlockOpen, setUnlockOpen] = useState(false);
  const [now, setNow] = useState(() => Date.now());

  useEffect(() => {
    const timer = setInterval(() => setNow(Date.now()), 30_000);
    return () => clearInterval(timer);
  }, []);

  const refresh = useCallback(
    () => queryClient.invalidateQueries({ queryKey: keys.approver() }),
    [queryClient],
  );

  const data = info.data;
  let status: ApproverStatus;
  if (!data) status = info.isError ? "unavailable" : "loading";
  else if (!data.enabled) status = "off";
  else if (data.locked || !data.session) status = "locked";
  else status = csrf ? "unlocked" : "detached";

  const unlock = useCallback(
    async (code: string) => {
      const session = await unlockRequest(code.trim());
      setCsrf(session.csrf);
      setUnlockOpen(false);
      await refresh();
    },
    [refresh],
  );

  const lock = useCallback(async () => {
    try {
      await lockRequest();
    } finally {
      setCsrf(undefined);
      await refresh();
    }
  }, [refresh]);

  const decide: ApproverContextValue["decide"] = useCallback(
    async ({ approval, request, idempotencyKey }) => {
      if (!csrf) throw new ApproverError({ status: 401, code: "no_session" });
      try {
        const answer = await decideRequest({
          approval,
          request,
          csrf,
          idempotencyKey,
        });
        void queryClient.invalidateQueries({ queryKey: keys.root() });
        return answer;
      } catch (error) {
        if (error instanceof ApproverError) {
          if (needsUnlock(error.failure.code)) setCsrf(undefined);
          if (error.failure.status !== 0) void refresh();
          if (
            error.failure.code === "already_decided" ||
            error.failure.code === "run_active"
          )
            void queryClient.invalidateQueries({ queryKey: keys.board() });
        }
        throw error;
      }
    },
    [csrf, queryClient, refresh],
  );

  const value = useMemo<ApproverContextValue>(
    () => ({
      status,
      reason: data?.reason,
      expiresAt: data?.session?.expiresAt,
      now,
      unlockOpen,
      openUnlock: () => setUnlockOpen(true),
      closeUnlock: () => setUnlockOpen(false),
      unlock,
      lock,
      decide,
    }),
    [status, data, now, unlockOpen, unlock, lock, decide],
  );

  return (
    <ApproverContext.Provider value={value}>
      {children}
    </ApproverContext.Provider>
  );
}
