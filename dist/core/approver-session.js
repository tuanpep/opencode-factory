import { createHash, randomBytes, timingSafeEqual } from 'node:crypto';
import { isIP } from 'node:net';
/*
 * The in-memory half of console approvals (design: docs/CONSOLE-APPROVALS.md). A one-time code is printed on the
 * terminal of `factory serve` and nowhere else. Typing it into the console mints one session. Nothing here touches
 * a file or the environment: the code and the session secret exist only as hashes in this process.
 */
/** 40 bits: 8 symbols of Crockford base32 (no I, L, O, U). */
const ALPHABET = '0123456789ABCDEFGHJKMNPQRSTVWXYZ';
export const CODE_LENGTH = 8;
export const CODE_TTL_MS = 5 * 60_000;
export const CODE_ATTEMPTS = 5;
export const BURN_BACKOFF_MS = 30_000;
export const BURN_BACKOFF_MAX_MS = 10 * 60_000;
export const SESSION_IDLE_MS = 15 * 60_000;
export const SESSION_ABSOLUTE_MS = 8 * 3_600_000;
export const DECISIONS_PER_MINUTE = 10;
export const SESSION_ATTEMPTS_PER_MINUTE = 6;
export const COOKIE_NAME = 'factory_approver';
export const sha256 = (value) => createHash('sha256').update(value).digest('hex');
function sameHash(a, b) {
    const x = Buffer.from(a);
    const y = Buffer.from(b);
    return x.length === y.length && timingSafeEqual(x, y);
}
/** A fresh code from 40 random bits. */
export function generateApprovalCode() {
    const bytes = randomBytes(5);
    let bits = 0n;
    for (const byte of bytes)
        bits = (bits << 8n) | BigInt(byte);
    let code = '';
    for (let index = CODE_LENGTH - 1; index >= 0; index--)
        code += ALPHABET[Number((bits >> BigInt(index * 5)) & 31n)];
    return code;
}
/** Upper case, no spaces or dashes, and the look-alikes Crockford folds (O to 0, I and L to 1). */
export function normalizeCode(input) {
    return input.toUpperCase().replace(/[\s-]/g, '').replace(/O/g, '0').replace(/[IL]/g, '1');
}
/** A sliding window counter: `hit` returns 0 when allowed, else the seconds to wait. */
export class RateLimiter {
    hits = new Map();
    limit;
    windowMs;
    now;
    constructor(limit, windowMs, now) {
        this.limit = limit;
        this.windowMs = windowMs;
        this.now = now;
    }
    hit(key) {
        const at = this.now();
        const recent = (this.hits.get(key) ?? []).filter((time) => at - time < this.windowMs);
        if (recent.length >= this.limit) {
            this.hits.set(key, recent);
            return Math.max(1, Math.ceil((this.windowMs - (at - recent[0])) / 1000));
        }
        recent.push(at);
        this.hits.set(key, recent);
        if (this.hits.size > 256)
            for (const [name, times] of this.hits)
                if (times.every((time) => at - time >= this.windowMs))
                    this.hits.delete(name);
        return 0;
    }
}
/** The remote address with an IPv4-mapped prefix removed. */
const plain = (address) => address.replace(/^::ffff:/i, '').toLowerCase();
export function isLoopbackAddress(address) {
    if (!address)
        return false;
    const value = plain(address);
    return value === '::1' || /^127\.\d+\.\d+\.\d+$/.test(value);
}
/** `--approve-from` values: exact addresses only. A wildcard, a range, or a name is refused. */
export function parseApproveFrom(values) {
    return values.map((raw) => {
        const value = plain(raw.trim().replace(/^\[|\]$/g, ''));
        if (!isIP(value) || value === '0.0.0.0' || value === '::')
            throw new Error(`--approve-from needs one exact IP address, not "${raw}". A wildcard or a range is not accepted.`);
        return value;
    });
}
/** True for a loopback client, or one the person named with --approve-from. */
export function remoteAllowed(remote, approveFrom = []) {
    if (!remote)
        return false;
    if (isLoopbackAddress(remote))
        return true;
    return approveFrom.includes(plain(remote));
}
/** The one-time code and the one session. */
export class ApproverGate {
    now;
    generate;
    onCode;
    code;
    lockedUntil = 0;
    burns = 0;
    current;
    constructor({ now = Date.now, generateCode = generateApprovalCode, onCode = () => { } } = {}) {
        this.now = now;
        this.generate = generateCode;
        this.onCode = onCode;
    }
    /** Prints a fresh code and drops the previous one. */
    issue() {
        const code = normalizeCode(this.generate());
        const expiresAt = this.now() + CODE_TTL_MS;
        this.code = { hash: sha256(code), expiresAt, attempts: 0 };
        this.onCode(code, new Date(expiresAt));
    }
    /** Housekeeping on a timer: ends an expired session, and prints a code when none is live and nobody is signed in. */
    tick() {
        this.sweep();
        if (!this.current && (!this.code || this.code.expiresAt <= this.now()))
            this.issue();
    }
    sweep() {
        const at = this.now();
        const live = this.current?.session;
        if (live && (at - live.lastUsedAt > SESSION_IDLE_MS || at - live.createdAt > SESSION_ABSOLUTE_MS))
            this.current = undefined;
    }
    /** Burn rows go to `onBurn`, so the caller can write the audit event. */
    onBurn = () => { };
    redeem(input, origin) {
        this.sweep();
        const at = this.now();
        if (at < this.lockedUntil)
            return { ok: false, status: 429, error: 'locked_out', retryAfter: Math.ceil((this.lockedUntil - at) / 1000) };
        if (!this.code || this.code.expiresAt <= at) {
            this.issue();
            return { ok: false, status: 401, error: 'code_expired' };
        }
        if (!sameHash(sha256(normalizeCode(input)), this.code.hash)) {
            this.code.attempts++;
            const remaining = CODE_ATTEMPTS - this.code.attempts;
            if (remaining > 0)
                return { ok: false, status: 401, error: 'bad_code', remaining };
            this.burns++;
            this.lockedUntil = at + Math.min(BURN_BACKOFF_MAX_MS, BURN_BACKOFF_MS * 2 ** (this.burns - 1));
            this.issue();
            this.onBurn();
            return { ok: false, status: 401, error: 'bad_code', remaining: 0, burned: true };
        }
        // One use: the code is gone, a new login replaces any session, and the backoff resets.
        this.code = undefined;
        this.burns = 0;
        const secret = randomBytes(32).toString('base64url');
        const csrf = randomBytes(32).toString('base64url');
        const secretHash = sha256(secret);
        const session = { credential: `session:${secretHash.slice(0, 8)}`, csrf, origin, createdAt: at, lastUsedAt: at };
        this.current = { secretHash, session };
        return { ok: true, secret, csrf, credential: session.credential, expiresAt: new Date(this.expiryOf(session)).toISOString() };
    }
    expiryOf(session) {
        return Math.min(session.lastUsedAt + SESSION_IDLE_MS, session.createdAt + SESSION_ABSOLUTE_MS);
    }
    /** The session the secret names: `expired` when it did exist but ran out, `none` otherwise. Does not extend it. */
    lookup(secret) {
        const hadOne = Boolean(this.current);
        this.sweep();
        if (!secret)
            return { missing: 'none' };
        if (!this.current)
            return { missing: hadOne ? 'expired' : 'none' };
        return sameHash(sha256(secret), this.current.secretHash) ? { session: this.current.session } : { missing: 'none' };
    }
    touch(session) {
        session.lastUsedAt = this.now();
    }
    /** Ends the session the secret names; with a new code ready for the next unlock. Returns whether one ended. */
    end(secret) {
        if (!secret || !this.current || !sameHash(sha256(secret), this.current.secretHash))
            return false;
        this.current = undefined;
        this.issue();
        return true;
    }
    /** Ends any session and any code (the approver directory changed). */
    revoke() {
        this.current = undefined;
        this.code = undefined;
    }
    info() {
        this.sweep();
        return this.current ? { active: true, expiresAt: new Date(this.expiryOf(this.current.session)).toISOString() } : { active: false };
    }
}
