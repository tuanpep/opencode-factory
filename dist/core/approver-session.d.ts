export declare const CODE_LENGTH = 8;
export declare const CODE_TTL_MS: number;
export declare const CODE_ATTEMPTS = 5;
export declare const BURN_BACKOFF_MS = 30000;
export declare const BURN_BACKOFF_MAX_MS: number;
export declare const SESSION_IDLE_MS: number;
export declare const SESSION_ABSOLUTE_MS: number;
export declare const DECISIONS_PER_MINUTE = 10;
export declare const SESSION_ATTEMPTS_PER_MINUTE = 6;
export declare const COOKIE_NAME = "factory_approver";
export declare const sha256: (value: string) => string;
/** A fresh code from 40 random bits. */
export declare function generateApprovalCode(): string;
/** Upper case, no spaces or dashes, and the look-alikes Crockford folds (O to 0, I and L to 1). */
export declare function normalizeCode(input: string): string;
/** A sliding window counter: `hit` returns 0 when allowed, else the seconds to wait. */
export declare class RateLimiter {
    private readonly hits;
    private readonly limit;
    private readonly windowMs;
    private readonly now;
    constructor(limit: number, windowMs: number, now: () => number);
    hit(key: string): number;
}
export declare function isLoopbackAddress(address: string | undefined): boolean;
/** `--approve-from` values: exact addresses only. A wildcard, a range, or a name is refused. */
export declare function parseApproveFrom(values: string[]): string[];
/** True for a loopback client, or one the person named with --approve-from. */
export declare function remoteAllowed(remote: string | undefined, approveFrom?: string[]): boolean;
export interface ApproverSession {
    /** First 8 hex of sha256(secret): what the audit row records. Never the secret. */
    credential: string;
    csrf: string;
    origin: string;
    createdAt: number;
    lastUsedAt: number;
}
export type RedeemResult = {
    ok: true;
    secret: string;
    csrf: string;
    expiresAt: string;
    credential: string;
} | {
    ok: false;
    status: 401 | 429;
    error: 'bad_code' | 'code_expired' | 'locked_out';
    remaining?: number;
    retryAfter?: number;
    burned?: boolean;
};
export interface GateOptions {
    now?: () => number;
    generateCode?: () => string;
    /** Prints the code. Called with the terminal as the only sink; the gate never logs it. */
    onCode?: (code: string, expiresAt: Date) => void;
}
/** The one-time code and the one session. */
export declare class ApproverGate {
    private readonly now;
    private readonly generate;
    private readonly onCode;
    private code;
    private lockedUntil;
    private burns;
    private current;
    constructor({ now, generateCode, onCode }?: GateOptions);
    /** Prints a fresh code and drops the previous one. */
    issue(): void;
    /** Housekeeping on a timer: ends an expired session, and prints a code when none is live and nobody is signed in. */
    tick(): void;
    private sweep;
    /** Burn rows go to `onBurn`, so the caller can write the audit event. */
    onBurn: () => void;
    redeem(input: string, origin: string): RedeemResult;
    private expiryOf;
    /** The session the secret names: `expired` when it did exist but ran out, `none` otherwise. Does not extend it. */
    lookup(secret: string | undefined): {
        session: ApproverSession;
    } | {
        missing: 'none' | 'expired';
    };
    touch(session: ApproverSession): void;
    /** Ends the session the secret names; with a new code ready for the next unlock. Returns whether one ended. */
    end(secret: string | undefined): boolean;
    /** Ends any session and any code (the approver directory changed). */
    revoke(): void;
    info(): {
        active: boolean;
        expiresAt?: string;
    };
}
