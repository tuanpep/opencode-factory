import { spawn } from 'node:child_process';
import { appendFactoryEvent } from './state.js';
import { errorMessage, isRecord } from './types.js';
import { checkedOutBranches, matchesAny, revParse, runGit } from './worktree.js';
function run(program, args, cwd, env, timeoutMs) {
    return new Promise((resolve) => {
        let stdout = '';
        let stderr = '';
        let child;
        try {
            child = spawn(program, args, { cwd, env, shell: false, windowsHide: true, stdio: ['ignore', 'pipe', 'pipe'] });
        }
        catch (error) {
            resolve({ exit: null, stdout: '', stderr: errorMessage(error) });
            return;
        }
        let settled = false;
        let grace;
        const finish = (result) => {
            if (settled)
                return;
            settled = true;
            clearTimeout(timer);
            clearTimeout(grace);
            resolve(result);
        };
        // SIGTERM first; a program that ignores it, or a helper that keeps the pipes open, is killed and left behind.
        const timer = setTimeout(() => {
            child.kill();
            grace = setTimeout(() => {
                child.kill('SIGKILL');
                child.stdout?.destroy();
                child.stderr?.destroy();
                finish({ exit: null, stdout, stderr: `${stderr}${program} ${args[0] ?? ''} timed out after ${Math.round(timeoutMs / 1000)}s.` });
            }, 5000);
            grace.unref?.();
        }, timeoutMs);
        child.stdout?.on('data', (chunk) => (stdout = (stdout + chunk.toString('utf8')).slice(-200000)));
        child.stderr?.on('data', (chunk) => (stderr = (stderr + chunk.toString('utf8')).slice(-20000)));
        child.on('error', (error) => finish({ exit: null, stdout, stderr: `${stderr}${error.message}` }));
        child.on('close', (code) => finish({ exit: code, stdout, stderr }));
    });
}
const quiet = () => ({ ...process.env, GH_PROMPT_DISABLED: '1', GH_NO_UPDATE_NOTIFIER: '1', GIT_TERMINAL_PROMPT: '0', NO_COLOR: '1' });
export const realGh = (args, { cwd }) => run('gh', args, cwd, quiet(), 60000);
export const realGitNet = (args, { cwd }) => run('git', args, cwd, quiet(), 300000);
const SHA = /^[0-9a-f]{40}$/;
const tail = (result) => (result.stderr || result.stdout).trim().slice(-400);
// GitHub's answers when auto-merge is asked for and there is nothing to wait for: the pull request is already clean,
// or the base branch has no protection at all.
const NOTHING_TO_WAIT_FOR = /clean status|is in clean|pull request is already mergeable|protected branch rules not configured/i;
// GitHub works out mergeability after the fact, so a new pull request reads UNKNOWN for a few seconds.
const SETTLE_READS = 3;
/** Hard-guard files the epic branch changes against `against` that no person released at their current content. */
export function unreleasedHardGuards(toplevel, tip, guard) {
    const diff = runGit(toplevel, ['diff', '--name-only', '--no-renames', '-z', `${guard.against}...${tip}`]);
    // A diff that cannot be read is not a clean one.
    if (!diff.ok)
        return ['(the diff against the base could not be read)'];
    return diff.stdout.split('\0').filter((path) => path && matchesAny(path, guard.paths)).filter((path) => {
        const blob = runGit(toplevel, ['rev-parse', '--verify', '-q', `${tip}:${path}`]);
        return !(guard.released[path] ?? []).includes(blob.ok ? blob.stdout.trim() : 'deleted');
    });
}
export const shipDone = (ship) => ship?.status === 'merged' || ship?.status === 'closed';
function event(input, outcome, reason, extra = {}) {
    appendFactoryEvent(input.directory, {
        at: (input.now ?? (() => new Date()))().toISOString(), issue: input.epic, session: 'auto', agent: 'factory-auto', source: 'ship', outcome,
        reason: reason.slice(0, 1000), ...extra,
    });
}
/**
 * Brings the epic's pull request one step forward and returns its new state: push the epic branch if it moved, open
 * the pull request if there is none, turn on auto-merge if the config asks and the gate allows, then read where it
 * stands. Every step is safe to repeat.
 */
export async function shipEpic(input) {
    const gh = input.gh ?? realGh;
    const git = input.git ?? realGitNet;
    const now = input.now ?? (() => new Date());
    const { config, branch, toplevel } = input;
    const previous = input.previous;
    if (shipDone(previous))
        return previous;
    const state = { ...(previous ?? { status: 'open' }), remote: config.remote, branch, base: input.baseRef, updatedAt: now().toISOString() };
    const fail = (note, outcome = 'ship-failed') => {
        if (state.note !== note)
            event(input, outcome, note, state.pr ? { url: state.pr.url } : {});
        return { ...state, status: outcome === 'ship-failed' ? 'failed' : 'waiting', note };
    };
    if (SHA.test(input.baseRef))
        return fail(`The epic started from a detached HEAD (${input.baseRef.slice(0, 12)}), so there is no branch to open a pull request into. Open one from ${branch} yourself.`);
    const tip = revParse(toplevel, `refs/heads/${branch}`);
    if (input.mergeBlocked) {
        const disarmed = await disarmShip(input, { ...state, status: 'waiting' });
        if (shipDone(disarmed) || disarmed.status === 'failed')
            return disarmed;
        state.pr = disarmed.pr;
        state.autoMerge = disarmed.autoMerge;
    }
    if (!tip) {
        // The branch goes once the pull request merges (here, or deleted by GitHub after a person merged it): ask GitHub
        // before calling it a failure, so a merged epic is recorded as merged and closed.
        if (state.pr) {
            const seen = await refreshShip({ ...input, previous: { ...state, status: state.status === 'failed' ? 'open' : state.status } });
            if (shipDone(seen))
                return seen;
        }
        return fail(`${branch} is missing, so there is nothing to push.`);
    }
    if (input.verifiedTip && tip !== input.verifiedTip) {
        return fail(`${branch} moved after base verification; retry before shipping.`);
    }
    if (state.pushed !== tip) {
        const unreleased = input.hardGuard ? unreleasedHardGuards(toplevel, tip, input.hardGuard) : [];
        if (unreleased.length) {
            return fail(`hard guard: ${branch} changes ${unreleased.slice(0, 8).join(', ')} without a person's release, so Factory does not push it. Inspect the diff, then run ${input.hints?.release ?? `factory auto ${input.epic} --release <issue> for the child that changed it`}.`, 'ship-waiting');
        }
        const push = await git(['push', '--porcelain', config.remote, `${input.verifiedTip ?? `refs/heads/${branch}`}:refs/heads/${branch}`], { cwd: toplevel });
        if (push.exit !== 0)
            return fail(`git push ${config.remote} ${branch} failed: ${tail(push)}`);
        state.pushed = tip;
        event(input, 'ship-pushed', `Pushed ${branch} to ${config.remote} at ${tip.slice(0, 12)}.`, { commit: tip });
    }
    if (!state.pr) {
        if (!input.mergeBlocked) {
            const found = await findShipPR(input);
            if ('error' in found)
                return fail(found.error);
            state.pr = found.pr;
        }
        if (!state.pr) {
            const args = ['pr', 'create', '--base', input.baseRef, '--head', branch, '--title', `${input.epic}: ${input.title}`.slice(0, 250), '--body', input.body];
            if (config.pr === 'draft')
                args.push('--draft');
            const created = await gh(args, { cwd: toplevel });
            const url = /https?:\/\/\S+\/pull\/(\d+)/.exec(created.stdout);
            if (created.exit !== 0 || !url)
                return fail(`gh pr create failed: ${tail(created)}`);
            state.pr = { number: Number(url[1]), url: url[0] };
            input.persist?.(state);
            event(input, 'pr-opened', `Opened pull request #${state.pr.number} from ${branch} into ${input.baseRef}.`, { url: state.pr.url, pr: state.pr.number });
        }
        else
            input.persist?.(state);
    }
    if (!input.mergeBlocked && config.autoMerge && !state.autoMerge) {
        if (config.requireChecks) {
            const gate = await requiresChecks(gh, toplevel, input.baseRef);
            if (!gate.required) {
                return fail(`Auto-merge stays off: ${gate.error ?? `${input.baseRef} requires no status checks, so GitHub would merge at once`}. Add a required check to ${input.baseRef}, set "requireChecks": false in the ship config, or merge #${state.pr.number} yourself.`, 'ship-waiting');
            }
        }
        let merge = await gh(['pr', 'merge', state.pr.url, '--auto', `--${config.autoMerge}`, '--match-head-commit', tip], { cwd: toplevel });
        // With nothing required, GitHub may refuse auto-merge ("clean status", or an unprotected base branch).
        // requireChecks: false accepts merging without checks, so merge it directly, still pinned to the pushed commit.
        if (merge.exit !== 0 && !config.requireChecks && NOTHING_TO_WAIT_FOR.test(`${merge.stderr}\n${merge.stdout}`)) {
            merge = await gh(['pr', 'merge', state.pr.url, `--${config.autoMerge}`, '--match-head-commit', tip], { cwd: toplevel });
            if (merge.exit === 0)
                event(input, 'pr-merge-direct', `Merged #${state.pr.number} (${config.autoMerge}) directly: ${input.baseRef} requires nothing, and requireChecks is off.`, { url: state.pr.url, pr: state.pr.number });
        }
        if (merge.exit !== 0) {
            const note = `Auto-merge did not turn on for #${state.pr.number}: ${tail(merge)}`;
            // Still read the pull request: a conflict or a failing check is what full auto can fix. Earlier findings are
            // dropped first, so a failed read cannot pass them off as current.
            const seen = await refreshShip({ ...input, previous: { ...state, checks: undefined, failing: undefined, conflict: undefined } }, true);
            if (shipDone(seen) || seen.conflict || seen.checks === 'failing')
                return seen;
            if (state.note !== note)
                event(input, 'ship-waiting', note, { url: state.pr.url });
            return { ...seen, status: 'waiting', note };
        }
        state.autoMerge = config.autoMerge;
        state.note = undefined;
        event(input, 'auto-merge-on', `Auto-merge (${config.autoMerge}) is on for #${state.pr.number}; GitHub merges it once ${input.baseRef}'s requirements pass.`, { url: state.pr.url, pr: state.pr.number });
    }
    // Nothing watches a pull request without auto-merge, so this read has to settle.
    return refreshShip({ ...input, previous: state }, !state.autoMerge);
}
async function findShipPR(input) {
    const gh = input.gh ?? realGh;
    const found = await gh(['pr', 'list', '--head', input.branch, '--base', input.baseRef, '--state', 'open', '--json', 'number,url', '--limit', '1'], { cwd: input.toplevel });
    if (found.exit !== 0)
        return { error: `gh could not list pull requests: ${tail(found)}` };
    const existing = parseJson(found.stdout);
    if (!Array.isArray(existing))
        return { error: 'gh returned an invalid pull request list.' };
    const first = existing[0];
    return { pr: isRecord(first) && typeof first.number === 'number' && typeof first.url === 'string' ? { number: first.number, url: first.url } : undefined };
}
/** Check the remote request even when the local record never captured it. */
export async function disarmShip(input, state) {
    if (shipDone(state))
        return state;
    let pr = state.pr;
    if (!pr) {
        const found = await findShipPR(input);
        if ('error' in found)
            return { ...state, status: 'failed', note: found.error };
        if (!found.pr)
            return state;
        pr = found.pr;
        state = { ...state, pr };
    }
    const gh = input.gh ?? realGh;
    const args = { cwd: input.toplevel };
    const number = String(pr.number);
    const view = await gh(['pr', 'view', pr.url, '--json', 'state,autoMergeRequest,url'], args);
    const data = view.exit === 0 ? parseJson(view.stdout) : undefined;
    const fail = (note) => ({ ...state, status: 'failed', note });
    if (!isRecord(data))
        return fail(`Could not check auto-merge on #${number}: ${tail(view)}`);
    if (data.url !== pr.url)
        return fail(`Pull request response URL does not match the recorded URL for #${number}.`);
    if (data.state === 'MERGED' || data.state === 'CLOSED')
        return refreshShip({ ...input, previous: state });
    if (data.state !== 'OPEN' || (data.autoMergeRequest !== null && !isRecord(data.autoMergeRequest))) {
        return fail(`Could not confirm auto-merge state on #${number}.`);
    }
    if (isRecord(data.autoMergeRequest)) {
        const disabled = await gh(['pr', 'merge', pr.url, '--disable-auto'], args);
        if (disabled.exit !== 0)
            return fail(`Could not disable auto-merge on #${number}: ${tail(disabled)}`);
    }
    return { ...state, autoMerge: undefined };
}
/**
 * Reads the pull request and records what changed. On merge, cleans up the epic branch if the config says so. With
 * `settle`, reads a few more times while GitHub still reports the mergeability of an open pull request as unknown.
 */
export async function refreshShip(input, settle = false) {
    const gh = input.gh ?? realGh;
    const git = input.git ?? realGitNet;
    const now = input.now ?? (() => new Date());
    const previous = input.previous;
    if (!previous?.pr || shipDone(previous))
        return previous ?? { status: 'failed', remote: input.config.remote, branch: input.branch, base: input.baseRef, updatedAt: now().toISOString(), note: 'Nothing shipped yet.' };
    const state = { ...previous, updatedAt: now().toISOString() };
    const { number, url } = previous.pr;
    const read = async () => {
        const view = await gh(['pr', 'view', url, '--json', 'state,mergedAt,mergeCommit,autoMergeRequest,statusCheckRollup,mergeable,mergeStateStatus,headRefOid,url'], { cwd: input.toplevel });
        const data = view.exit === 0 ? parseJson(view.stdout) : undefined;
        if (isRecord(data) && data.url !== url)
            throw new Error(`Pull request response URL does not match the recorded URL for #${number}.`);
        return { view, data };
    };
    let { view, data } = await read();
    for (let left = settle ? SETTLE_READS : 0; left > 0 && isRecord(data) && data.state === 'OPEN' && data.mergeable === 'UNKNOWN'; left--) {
        await new Promise((resolve) => setTimeout(resolve, input.settleMs ?? 2000));
        ({ view, data } = await read());
    }
    if (!isRecord(data)) {
        const note = `gh could not read #${previous.pr.number}: ${tail(view)}`;
        return { ...state, note };
    }
    state.checks = checkState(data.statusCheckRollup);
    state.head = typeof data.headRefOid === 'string' && SHA.test(data.headRefOid) ? data.headRefOid : undefined;
    const failing = failingChecks(data.statusCheckRollup);
    state.failing = failing.length ? failing : undefined;
    state.conflict = data.mergeable === 'CONFLICTING' ? true : undefined;
    // BEHIND: the base requires up-to-date branches, so GitHub waits (auto-merge included) until the branch is updated.
    state.behind = data.mergeStateStatus === 'BEHIND' && !state.conflict ? true : undefined;
    if (data.state === 'MERGED') {
        state.status = 'merged';
        state.closePending = true;
        state.note = undefined;
        state.mergedAt = typeof data.mergedAt === 'string' ? data.mergedAt : state.updatedAt;
        const commit = isRecord(data.mergeCommit) && typeof data.mergeCommit.oid === 'string' ? data.mergeCommit.oid : undefined;
        if (commit)
            state.mergeCommit = commit;
        if (input.deferMerge)
            return state;
        input.persist?.(state);
        event(input, 'pr-merged', `Pull request #${previous.pr.number} merged into ${previous.base}.`, { url: previous.pr.url, pr: previous.pr.number, ...(commit ? { commit } : {}) });
        if (input.config.deleteBranch && input.persist && previous.pushed) {
            const ref = `refs/heads/${previous.branch}`;
            try {
                const deleted = await git(['push', `--force-with-lease=${ref}:${previous.pushed}`, input.config.remote, '--delete', previous.branch], { cwd: input.toplevel });
                if (deleted.exit !== 0 && !/remote ref does not exist/.test(deleted.stderr))
                    throw new Error(tail(deleted));
                if (!checkedOutBranches(input.toplevel).includes(previous.branch) && revParse(input.toplevel, ref)
                    && !runGit(input.toplevel, ['update-ref', '-d', ref, previous.pushed]).ok)
                    throw new Error('the local branch changed');
            }
            catch (error) {
                state.note = `Branch cleanup pending: ${errorMessage(error)}`;
                input.persist(state);
                event(input, 'ship-cleanup-pending', state.note);
            }
        }
        return state;
    }
    if (data.state === 'CLOSED') {
        state.status = 'closed';
        state.note = `Pull request #${previous.pr.number} was closed without merging.`;
        event(input, 'pr-closed', state.note, { url: previous.pr.url, pr: previous.pr.number });
        return state;
    }
    const autoOn = isRecord(data.autoMergeRequest);
    if (state.autoMerge && !autoOn)
        state.autoMerge = undefined;
    const problems = [
        state.checks === 'failing' ? `checks fail (${failing.slice(0, 5).map((check) => check.name).join(', ')})` : '',
        state.conflict ? `it conflicts with ${previous.base}` : '',
    ].filter(Boolean);
    if (problems.length) {
        state.status = 'waiting';
        const note = `#${previous.pr.number} cannot merge: ${problems.join('; ')}. Fix ${previous.branch}, then run ${input.hints?.rerun ?? `factory auto ${input.epic}`} again.`;
        if (note !== previous.note)
            event(input, 'ship-waiting', note, { url: previous.pr.url, pr: previous.pr.number });
        state.note = note;
        return state;
    }
    if (state.behind) {
        state.status = 'waiting';
        const note = `#${previous.pr.number} is behind ${previous.base}, which requires up-to-date branches. Factory merges ${previous.base} into ${previous.branch} and pushes again.`;
        if (note !== previous.note)
            event(input, 'ship-behind', note, { url: previous.pr.url, pr: previous.pr.number });
        state.note = note;
        return state;
    }
    if (state.autoMerge) {
        state.status = 'auto-merge';
        state.note = undefined;
    }
    else if (previous.status === 'waiting' && previous.note && !previous.behind && !previous.conflict && previous.checks !== 'failing') {
        // A wait from a refused step (auto-merge off, a gate) keeps its note; a wait this read no longer sees clears.
        state.status = 'waiting';
    }
    else {
        state.status = 'open';
        state.note = undefined;
    }
    return state;
}
function parseJson(text) {
    try {
        return JSON.parse(text);
    }
    catch {
        return undefined;
    }
}
const FAILED = new Set(['FAILURE', 'TIMED_OUT', 'CANCELLED', 'ACTION_REQUIRED', 'STARTUP_FAILURE', 'ERROR']);
function checkResult(item) {
    if (typeof item.state === 'string')
        return FAILED.has(item.state) ? 'failing' : item.state === 'SUCCESS' ? 'passing' : 'pending';
    if (item.status !== 'COMPLETED')
        return 'pending';
    return typeof item.conclusion === 'string' && FAILED.has(item.conclusion) ? 'failing' : 'passing';
}
/** The combined state of a pull request's checks, from `statusCheckRollup`. */
export function checkState(rollup) {
    const items = Array.isArray(rollup) ? rollup.filter(isRecord) : [];
    if (!items.length)
        return 'none';
    const results = items.map(checkResult);
    return results.includes('failing') ? 'failing' : results.includes('pending') ? 'pending' : 'passing';
}
function failingChecks(rollup) {
    return (Array.isArray(rollup) ? rollup.filter(isRecord) : [])
        .filter((item) => checkResult(item) === 'failing')
        .map((item) => {
        const url = typeof item.detailsUrl === 'string' ? item.detailsUrl : typeof item.targetUrl === 'string' ? item.targetUrl : undefined;
        return { name: String(item.name ?? item.context ?? 'check'), ...(url ? { url } : {}) };
    });
}
/**
 * True when the pull request needs a fix round: a failing check, a conflict, or a base merge that fails `integrate`,
 * on the commit Factory pushed.
 */
export function shipNeedsFix(ship) {
    if (!ship?.pr || ship.status !== 'waiting' || (ship.checks !== 'failing' && !ship.conflict && !ship.baseCheck))
        return false;
    return !ship.head || !ship.pushed || ship.head === ship.pushed;
}
/**
 * The tail of the failed steps' logs for failing GitHub Actions checks, through `gh run view --log-failed`, at most
 * `max` characters. Checks from other CI systems have no log here; their names and links still reach the fix.
 */
export async function failedCheckLogs(gh, cwd, failing, max = 3000) {
    const runs = [...new Set(failing.map((check) => /\/actions\/runs\/(\d+)/.exec(check.url ?? '')?.[1]).filter((id) => Boolean(id)))].slice(0, 3);
    const parts = [];
    for (const id of runs) {
        const log = await gh(['run', 'view', id, '--log-failed'], { cwd });
        if (log.exit === 0 && log.stdout.trim())
            parts.push(`run ${id}:\n${log.stdout.trim().slice(-Math.floor(max / runs.length))}`);
    }
    return parts.join('\n\n').slice(-max);
}
const REVIEW_QUERY = 'query($owner:String!,$repo:String!,$number:Int!){repository(owner:$owner,name:$repo){pullRequest(number:$number){reviewThreads(first:50){nodes{id isResolved isOutdated comments(first:1){nodes{author{login __typename} authorAssociation body path line url databaseId}}}}}}}';
const WRITE_ACCESS = new Set(['OWNER', 'MEMBER', 'COLLABORATOR']);
/**
 * The pull request's unresolved review threads, through `gh api graphql`. A thread counts only when it is unresolved,
 * not outdated, and its first comment is from a human (not a bot) whose association is OWNER, MEMBER, or COLLABORATOR.
 * Only that first comment is read, so a later reply from someone else never reaches a prompt.
 */
export async function readReviewThreads(gh, cwd, number) {
    const result = await gh(['api', 'graphql', '-f', `query=${REVIEW_QUERY}`, '-F', 'owner={owner}', '-F', 'repo={repo}', '-F', `number=${number}`], { cwd });
    const data = result.exit === 0 ? parseJson(result.stdout) : undefined;
    const request = isRecord(data) && isRecord(data.data) && isRecord(data.data.repository) && isRecord(data.data.repository.pullRequest) ? data.data.repository.pullRequest : undefined;
    const nodes = request && isRecord(request.reviewThreads) && Array.isArray(request.reviewThreads.nodes) ? request.reviewThreads.nodes : undefined;
    if (!nodes)
        return { qualifying: [], others: [], error: `gh could not read the review threads of #${number}: ${tail(result)}` };
    const qualifying = [];
    const others = [];
    for (const node of nodes) {
        if (!isRecord(node) || node.isResolved !== false || node.isOutdated === true || typeof node.id !== 'string')
            continue;
        const comments = isRecord(node.comments) && Array.isArray(node.comments.nodes) ? node.comments.nodes : [];
        const first = comments[0];
        if (!isRecord(first))
            continue;
        const author = isRecord(first.author) ? first.author : {};
        const login = typeof author.login === 'string' ? author.login : 'unknown';
        const association = typeof first.authorAssociation === 'string' ? first.authorAssociation : 'NONE';
        const thread = {
            id: node.id, author: login, association, body: typeof first.body === 'string' ? first.body : '',
            ...(typeof first.path === 'string' ? { path: first.path } : {}), ...(typeof first.line === 'number' ? { line: first.line } : {}), ...(typeof first.url === 'string' ? { url: first.url } : {}),
        };
        const bot = login.endsWith('[bot]') || author.__typename === 'Bot';
        (!bot && WRITE_ACCESS.has(association) ? qualifying : others).push(thread);
    }
    return { qualifying, others };
}
/**
 * True when the base branch requires status checks, through a ruleset or classic branch protection. Without one,
 * `gh pr merge --auto` merges a clean pull request at once, so auto-merge would skip CI.
 */
export async function requiresChecks(gh, cwd, base) {
    const branch = encodeURIComponent(base);
    const rules = await gh(['api', `repos/{owner}/{repo}/rules/branches/${branch}`], { cwd });
    const ruleList = rules.exit === 0 ? parseJson(rules.stdout) : undefined;
    if (Array.isArray(ruleList) && ruleList.some((rule) => isRecord(rule) && rule.type === 'required_status_checks'))
        return { required: true };
    const info = await gh(['api', `repos/{owner}/{repo}/branches/${branch}`], { cwd });
    const data = info.exit === 0 ? parseJson(info.stdout) : undefined;
    if (!isRecord(data))
        return { required: false, error: `gh could not read ${base}'s protection (${tail(rules.exit === 0 ? info : rules)})` };
    const checks = isRecord(data.protection) && isRecord(data.protection.required_status_checks) ? data.protection.required_status_checks : undefined;
    const count = (value) => (Array.isArray(value) ? value.length : 0);
    return { required: Boolean(checks && (count(checks.contexts) + count(checks.checks)) > 0) };
}
/** One line on where the pull request stands. */
export function describeShip(ship, epic = '<epic>', rerun = `factory auto ${epic}`) {
    const pr = ship.pr ? `#${ship.pr.number} ${ship.pr.url}` : `${ship.branch} (no pull request yet)`;
    const checks = ship.checks && ship.checks !== 'none' ? `, checks ${ship.checks}` : '';
    switch (ship.status) {
        case 'merged':
            return `Shipped: ${pr} merged into ${ship.base}${ship.mergeCommit ? ` at ${ship.mergeCommit.slice(0, 12)}` : ''}.${ship.note ? ` ${ship.note}` : ''}`;
        case 'closed':
            return `Pull request ${pr} was closed without merging.`;
        case 'auto-merge':
            return `Pull request ${pr} into ${ship.base}: auto-merge (${ship.autoMerge}) is on${checks}; GitHub merges it when ${ship.base}'s requirements pass.`;
        case 'open':
            return `Pull request ${pr} into ${ship.base} is open${checks}; merge it when you are ready.`;
        case 'waiting':
            return `Pull request ${pr} waits for you${checks}: ${ship.note ?? ''}`;
        case 'fixing':
            return `Pull request ${pr} into ${ship.base}: ${ship.note ?? `fix round ${ship.fixRounds ?? 1} in progress.`}`;
        case 'failed':
            return `Shipping failed: ${ship.note ?? ''} Fix it, then run ${rerun} again.`;
    }
}
