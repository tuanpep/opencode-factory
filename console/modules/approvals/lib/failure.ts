import { errorKey, type ApproverFailure } from "@/lib/factory/approver";

/** The `Approver.error.<key>` message key and its values for a failure. */
export function failureMessage(failure: ApproverFailure): {
  key: string;
  values: { seconds: number; remaining: number };
} {
  return {
    key: `error.${errorKey(failure.code)}`,
    values: {
      seconds: failure.retryAfter ?? 0,
      remaining: failure.remaining ?? 0,
    },
  };
}
