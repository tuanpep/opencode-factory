import { existsSync, mkdirSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import {} from '../config.js';
import { describeRunSlots } from '../slots.js';
import { isAbsolute } from '../git.js';
import { writeJsonAtomic } from '../json.js';
import { TRANSIENT_ERROR } from '../runner.js';
import { describeShip } from '../ship.js';
import { runCommand } from '../stations.js';
import { factoryStatePath, readFactoryEvents } from '../state.js';
import { sanitizeIssueText } from '../untrusted.js';
import { tracker } from '../tracker.js';
import { isTestFile } from '../worktree.js';
import { errorCode, errorMessage, isRecord } from '../types.js';
export const NO_DESCRIPTION_HOLD = 'no description:';
export function issueApprovalScope(issue) {
    const dependencies = Array.isArray(issue.dependencies) ? issue.dependencies : Array.isArray(issue.deps) ? issue.deps : [];
    return JSON.stringify([issue.title ?? '', issue.description ?? '', dependencies.flatMap((dep) => {
            if (typeof dep === 'string')
                return [JSON.stringify([dep, 'blocks'])];
            if (!isRecord(dep))
                return [];
            const id = dep.depends_on_id ?? dep.id;
            return typeof id === 'string' ? [JSON.stringify([id, dep.dependency_type ?? dep.type ?? 'blocks'])] : [];
        }).sort()]);
}
// Keep the v0.19.0 approval fingerprint when the new budget has its default value.
function approvalPolicy(config) {
    const { maxReviewRounds, ...legacy } = config;
    return maxReviewRounds === 2 ? legacy : config;
}
export function matchesShippingPolicy(approved, config) {
    return approved === JSON.stringify(config) || approved === JSON.stringify(approvalPolicy(config));
}
export const epicApprovalScope = (issue, config, base, baseRef) => JSON.stringify([issueApprovalScope(issue), approvalPolicy(config), base, baseRef]);
export function noteCleanupDebt(state, path, error, log) {
    const message = errorMessage(error);
    if (state.cleanupDebt?.[path] === message)
        return;
    state.cleanupDebt = { ...state.cleanupDebt, [path]: message };
    log(`Cleanup pending at ${path}: ${message}`);
}
/** Whether the tracker has recorded that the epic's pull request merged. */
export const epicShipped = async (beads, directory, epic) => beads.shipped ? beads.shipped(directory, epic) : (await beads.show(directory, epic)).status === 'closed';
/** The configured tracker, Beads or Linear. */
export const realAutoBeads = tracker;
export const AUTO_AGENT = 'factory-auto';
/** Failed scheduler passes in a row, with nothing running, before the run gives up and waits for a person. */
export const MAX_TICK_FAILURES = 8;
/** Retryable holds Factory clears by itself per child, waiting 1, 2, then 4 minutes, before a person must look. */
export const MAX_HOLD_RETRIES = 3;
const HOLD_RETRY_BASE_MS = 60_000;
/** The wait after `failures` failed scheduler passes in a row: the interval doubling, at most 5 minutes. */
export const tickBackoffSeconds = (intervalSeconds, failures) => failures <= 0 ? intervalSeconds : Math.min(intervalSeconds * 2 ** (failures - 1), 300);
/** Seconds a tracker asked Factory to wait, when the error is its rate limit. That is a wait, not a failure. */
export const rateLimitWait = (error) => error instanceof Error && 'retryAfterSeconds' in error && typeof error.retryAfterSeconds === 'number' ? error.retryAfterSeconds : undefined;
/**
 * How much longer to wait between passes over a Linear plan when only running agents can change anything. A finished
 * agent wakes the scheduler at once, so this delays only edits made in Linear. Linear limits requests per hour.
 */
export const LINEAR_QUIET_FACTOR = 4;
export const autoActor = { session: 'auto', agent: AUTO_AGENT };
// ---- state ------------------------------------------------------------------------------------------------------
const statePath = (directory, epic) => factoryStatePath(directory, `auto/${epic}.json`);
export function readAutoState(directory, epic) {
    const path = statePath(directory, epic);
    if (!existsSync(path))
        return undefined;
    try {
        return JSON.parse(readFileSync(path, 'utf8'));
    }
    catch {
        throw new Error(`${path} is not valid JSON; fix or remove it.`);
    }
}
export function saveAutoState(directory, state) {
    writeJsonAtomic(statePath(directory, state.epic), state);
}
export function readAutoStates(directory) {
    let dir;
    try {
        dir = factoryStatePath(directory, 'auto');
    }
    catch {
        return [];
    }
    if (!existsSync(dir))
        return [];
    return readdirSync(dir)
        .filter((name) => name.endsWith('.json'))
        .flatMap((name) => {
        try {
            return [JSON.parse(readFileSync(join(dir, name), 'utf8'))];
        }
        catch {
            return [];
        }
    });
}
/** Issues an unfinished epic run owns; the plain daemon leaves them alone. */
export function autoManagedIssues(directory) {
    const ids = new Set();
    for (const state of readAutoStates(directory)) {
        if (state.status === 'finished')
            continue;
        for (const child of Object.values(state.children))
            if (!child.merged && !child.dropped)
                ids.add(child.issue);
    }
    return ids;
}
export function processAlive(pid) {
    try {
        process.kill(pid, 0);
        return true;
    }
    catch (error) {
        return errorCode(error) === 'EPERM';
    }
}
// One automation process per epic.
export function lockEpic(directory, epic) {
    const path = factoryStatePath(directory, `auto/${epic}.lock`);
    mkdirSync(dirname(path), { recursive: true });
    for (let attempt = 0; attempt < 2; attempt++) {
        try {
            writeFileSync(path, String(process.pid), { flag: 'wx' });
            return () => rmSync(path, { force: true });
        }
        catch (error) {
            if (errorCode(error) !== 'EEXIST')
                throw error;
            // Only one contender may inspect and unlink a dead owner's lock. Never reclaim the recovery guard blindly.
            const recovery = `${path}.recovery`;
            try {
                writeFileSync(recovery, String(process.pid), { flag: 'wx' });
            }
            catch (failure) {
                if (errorCode(failure) !== 'EEXIST')
                    throw failure;
                throw new Error(`Lock recovery for ${epic} is busy. Inspect ${recovery} if this persists.`);
            }
            try {
                if (!existsSync(path))
                    continue;
                const pid = Number(readFileSync(path, 'utf8'));
                if (!Number.isInteger(pid) || pid <= 0 || processAlive(pid))
                    throw new Error(`Factory auto is already running for ${epic} (process ${pid}).`);
                rmSync(path, { force: true });
            }
            finally {
                rmSync(recovery, { force: true });
            }
        }
    }
    throw new Error(`Could not lock ${epic} for automation.`);
}
// ---- plan -------------------------------------------------------------------------------------------------------
/** `none`, `(none)`, or `(none; process task)`: an explicit statement that the issue claims no paths. */
const NO_CLAIM = /^\s*\(?\s*none\b/i;
/** Paths a child issue claims, from `Files:` (or `Paths:`) lines, inline or as a bullet list after the label. */
export function parseClaims(text) {
    if (typeof text !== 'string')
        return [];
    const lines = text.split(/\r?\n/);
    const claims = [];
    const clean = (value) => value.trim().replace(/^[`'"]+|[`'",;]+$/g, '').replace(/\\/g, '/').replace(/^\.\//, '');
    for (let index = 0; index < lines.length; index++) {
        const match = /^\s*(?:[-*•]\s*)?\**(?:files|paths)\**\s*:\**\s*(.*)$/i.exec(lines[index] ?? '');
        if (!match)
            continue;
        // `Files: (none; process task)` says the issue claims nothing.
        if (NO_CLAIM.test(match[1] ?? ''))
            continue;
        const inline = (match[1] ?? '').split(/[,\s]+/).map(clean).filter(Boolean);
        claims.push(...inline);
        if (inline.length)
            continue;
        for (let next = index + 1; next < lines.length; next++) {
            const bullet = /^\s*[-*•]\s+(.+)$/.exec(lines[next] ?? '');
            if (!bullet)
                break;
            if (NO_CLAIM.test(bullet[1] ?? ''))
                continue;
            claims.push(clean((bullet[1] ?? '').split(/\s+/)[0] ?? ''));
        }
    }
    return [...new Set(claims.filter((claim) => claim && !claim.split('/').includes('..') && !isAbsolute(claim)))];
}
/**
 * What an issue is missing for an unattended build. Epic children have no planning phase, so this text is the plan.
 * Plain text rules that only warn: they read English headings and can be wrong either way.
 */
export function issueGaps(issue) {
    const text = (typeof issue.description === 'string' ? issue.description : '').replace(/```[\s\S]*?(?:```|$)/g, '').replace(/`[^`\n]*`|https?:\/\/\S+/g, '');
    if (!text.trim())
        return ['no description'];
    const claims = parseClaims(issue.description);
    const claimsNothing = /^\s*(?:[-*•]\s*)?\**(?:files|paths)\**\s*:/im.test(text);
    const open = text.split('\n').some((line) => /\bTBD\b|\?{2,}|\?["')*_]*\s*$|\bto be decided\b|\bneeds? (?:a )?decision\b|\bnot decided\b/i.test(line));
    return [
        /\bacceptance\b|\bdone when\b|\bdefinition of done\b|\bsuccess criteria\b|\bexpected (?:behaviou?r|result|output)\b|^\s*[-*] \[[ x]\]/im.test(text) ? '' : 'no acceptance criteria',
        claims.length || claimsNothing ? '' : 'no Files: claim',
        /\btest(?:s|ed|ing)?\b|\bverif|\bprov(?:e|es|ing)\b/i.test(text) || claims.some(isTestFile) ? '' : 'no proving test',
        open ? 'an open question' : '',
    ].filter(Boolean);
}
/** Nothing to plan from: under autoApprove such a child waits for a person before any agent runs. */
export const lacksDescription = (issue) => !sanitizeIssueText(typeof issue.description === 'string' ? issue.description : '').text.trim();
/** The gaps that get a child a planning session before its first build under autoApprove. A missing claim does not. */
export const planFirstGaps = (issue) => issueGaps(issue).filter((gap) => gap !== 'no Files: claim');
export const isWorkItem = (issue) => issue.issue_type !== 'epic';
/** Open issues that block this one through a Beads `blocks` dependency, as `br show --json` lists them. */
export function openBlockers(issue) {
    const deps = Array.isArray(issue?.dependencies) ? issue.dependencies : [];
    const blockers = [];
    for (const dep of deps) {
        if (!dep || typeof dep !== 'object')
            continue;
        const item = dep;
        if ((item.dependency_type ?? item.type) !== 'blocks')
            continue;
        const id = typeof item.depends_on_id === 'string' ? item.depends_on_id : item.id;
        if (typeof id !== 'string' || id === issue?.id)
            continue;
        const status = typeof item.status === 'string' ? item.status : 'unknown';
        if (status === 'closed')
            continue;
        blockers.push({ id, title: typeof item.title === 'string' ? item.title : '', status });
    }
    return blockers;
}
export const describeBlockers = (issue, blockers) => `${issue} is blocked by ${blockers.map((blocker) => `${blocker.id} (${blocker.status}${blocker.title ? `: ${blocker.title}` : ''})`).join(', ')}. Finish ${blockers.length === 1 ? 'it' : 'them'} first, or remove the dependency with br dep remove ${issue} ${blockers[0]?.id ?? '<blocker>'}.`;
/** A missing program: the shell's exit 127, or a spawn that found no executable. */
export const commandNotFound = (result) => result.exit === 127 || /\bENOENT\b/.test(result.error ?? '');
/** Retries a Beads read that may fail for a moment (a busy or locked database), as the scheduler does during a run. */
export async function retryRead(read, delayMs, attempts = 3) {
    for (let attempt = 1;; attempt++) {
        try {
            return await read();
        }
        catch (error) {
            if (attempt >= attempts)
                throw error;
            await new Promise((resolve) => setTimeout(resolve, delayMs * attempt));
        }
    }
}
/** Why `integrate` without `setup` fails: the merge check runs in a worktree with nothing installed. */
export function setupWarning(config, integration) {
    return `${config.path} sets integrate (${config.integrate?.join(' ')}) but no setup. The merge check runs in ${integration}, a fresh worktree with no installed dependencies, so a check that needs them fails. Add "setup", for example ["npm", "ci"] or ["bun", "install"], and commit it.`;
}
/** What approving the plan lets Factory do once every child lands, in the plan text the person approves. */
export function shipPromise(ship, branch, base) {
    const pr = `When every child lands, it merges the latest ${base} into ${branch} (only when the result passes the integrate check), pushes ${branch} to ${ship.remote}, and opens a ${ship.pr === 'draft' ? 'draft ' : ''}pull request into ${base}`;
    if (!ship.autoMerge)
        return `${pr}; you merge it. It never pushes ${base} and never touches your current branch.`;
    const gate = ship.requireChecks ? `, but only if ${base} requires status checks` : '';
    return `${pr}, and turns on GitHub auto-merge (${ship.autoMerge})${gate}: GitHub merges it once ${base}'s requirements pass. It never pushes ${base} itself and never touches your current branch.`;
}
// A machine slot for one phase run. Another epic, the daemon, or a manual run may hold them all; then this epic waits.
export function takeSlot(rt, issue, phase) {
    const release = rt.slots.tryAcquire(`${rt.epic}/${issue} ${phase}`);
    if (release) {
        rt.noted.delete('slots-wait');
        return release;
    }
    rt.slotWait = true;
    note(rt, 'slots-wait', `${issue} waits for a run slot. ${describeRunSlots(rt.slots)}`);
    return undefined;
}
export function note(rt, key, line) {
    if (rt.noted.has(key))
        return;
    rt.noted.add(key);
    rt.log(line);
}
export const save = (rt) => saveAutoState(rt.directory, rt.state);
// `retry` asks for a retry when the cause looks passing; any other failure still waits for a person.
export function hold(rt, child, reason, kind = 'failure', { retry = false } = {}) {
    if (child.hold === reason)
        return;
    child.hold = reason;
    child.holdKind = kind;
    child.heldAt = rt.now().toISOString();
    child.holdRetry = retry && isPassingFailure(reason) && (child.holdRetries ?? 0) < MAX_HOLD_RETRIES ? true : undefined;
    // A hold Factory will retry keeps the epic polling, so the run does not end as if it waited for a person.
    if (child.holdRetry)
        rt.retryWait = true;
    save(rt);
    rt.log(child.holdRetry ? `${child.issue} paused, Factory retries it: ${reason}` : `${child.issue} waits for you: ${reason}`);
}
// Failures that pass on their own: a busy or locked Beads store, a git lock left for a moment, the network.
const PASSING_FAILURE = /Beads command failed|another Factory process holds|index\.lock|cannot lock ref|unable to create '[^']*\.lock'|timed out/i;
/** True when a hold's cause is worth retrying without a person. */
export const isPassingFailure = (text) => TRANSIENT_ERROR.test(text) || PASSING_FAILURE.test(text);
export function clearHold(child) {
    child.hold = undefined;
    child.holdKind = undefined;
    child.advisoryRun = undefined;
    child.holdRetry = undefined;
    child.heldAt = undefined;
}
/** A retryable hold whose backoff has passed is cleared; one still waiting keeps the epic polling. */
export function retryHold(rt, child) {
    if (!child.hold || !child.holdRetry)
        return;
    const retries = child.holdRetries ?? 0;
    const wait = HOLD_RETRY_BASE_MS * 2 ** retries;
    const since = Date.parse(child.heldAt ?? '');
    if (Number.isFinite(since) && rt.now().getTime() - since < wait) {
        rt.retryWait = true;
        return;
    }
    rt.log(`${child.issue}: retrying (${retries + 1}/${MAX_HOLD_RETRIES}) after: ${child.hold.split('\n')[0]?.slice(0, 200)}`);
    child.holdRetries = retries + 1;
    clearHold(child);
    save(rt);
}
// Holds written before holdKind existed carry only their text.
const APPROVAL_HOLD = /needs your decision|changes guarded paths|changes files outside its claim|deletes tests|^moved to (?:planning|triage|intake)/;
/** A hold autoApprove decides by itself: an approval, a guard, or a child that left building. */
export function isApprovalHold(child) {
    if (!child.hold)
        return false;
    return child.holdKind ? child.holdKind === 'approval' : APPROVAL_HOLD.test(child.hold);
}
export function describeEpicShip(ship, epic) {
    const text = describeShip(ship, epic);
    if (ship.status !== 'merged' || ship.closePending === false)
        return text;
    return ship.closePending
        ? `${text}\nBeads closure pending for ${epic}. Run factory auto ${epic} again to reconcile it.`
        : `${text}\nBeads closure was not recorded for this historical merge. If ${epic} is open, decide whether to close it manually.`;
}
export function describeAuto(state, finished = state.status === 'finished', blockers = []) {
    const children = Object.values(state.children);
    const merged = children.filter((child) => child.merged);
    const held = children.filter((child) => child.hold && !child.merged && !child.dropped);
    const lines = [`Epic ${state.epic} → ${state.branch} (from ${state.baseRef} at ${state.base.slice(0, 12)}): ${merged.length} merged, ${held.length} waiting for you, ${children.length} started.`];
    for (const child of children) {
        const status = child.merged ? `merged ${child.merged.slice(0, 12)}` : child.dropped ? child.dropped : child.hold ? `waits: ${child.hold}` : 'in progress';
        lines.push(`  ${child.issue}  ${child.title}  — ${status}`);
    }
    for (const [path, reason] of Object.entries(state.cleanupDebt ?? {}))
        lines.push(`  Cleanup pending at ${path}: ${reason}`);
    lines.push(finished && state.ship
        ? describeEpicShip(state.ship, state.epic)
        : finished
            ? `Every child landed. Review ${state.branch}, then merge it into ${state.baseRef} yourself; Factory does not push or touch ${state.baseRef}.`
            : held.length
                ? `Resolve what waits, then run factory auto ${state.epic} again to continue.`
                : blockers.length
                    ? `Nothing can start: ${describeBlockers(state.epic, blockers)} Then run factory auto ${state.epic} again.`
                    : `Run factory auto ${state.epic} again to continue.`);
    return lines.join('\n');
}
export const releasesPath = (directory, epic) => factoryStatePath(directory, `auto/${epic}.releases`);
// Releases are requests the running automation applies to its own state, so a release from another terminal never
// races the scheduler's writes.
export function applyReleases(rt) {
    const dir = releasesPath(rt.directory, rt.epic);
    if (!existsSync(dir))
        return;
    for (const name of readdirSync(dir)) {
        const child = rt.state.children[name];
        if (child) {
            if (child.holdKind === 'review-budget') {
                child.reviewBudgetStart = readFactoryEvents(rt.directory).length;
            }
            else {
                // Releasing a guard hold lets that exact commit merge; other releases only retry the held work.
                if (child.hold && child.guardHead)
                    child.releasedHead = child.guardHead;
                if (child.hold?.startsWith('injection suspect:'))
                    child.injectionReleased = true;
                if (child.hold?.startsWith(NO_DESCRIPTION_HOLD))
                    child.textReleased = true;
                if (child.hold) {
                    child.holdRetries = 0;
                    child.mergeAttempts = 0;
                    child.verifyFailures = undefined;
                }
            }
            clearHold(child);
            rt.noted.clear();
            // Persist the release before consuming its request; a replay cannot refill the cleared review hold.
            save(rt);
            rt.log(`${name} released by a person.`);
        }
        rmSync(join(dir, name), { force: true });
    }
}
/** CLI form for clearing a held child under epic automation. */
export const autoReleaseCommand = (epic, issue) => `factory auto ${epic} --release ${issue}`;
