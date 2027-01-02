import { existsSync } from 'node:fs';
import { phaseOf } from '../board.js';
import { resolvePhaseLimit } from '../config.js';
import { commandEnv } from '../stations.js';
import { appendFactoryEvent } from '../state.js';
import { errorMessage } from '../types.js';
import { assertOwnedTip, commitAll, revParse, runGit } from '../worktree.js';
import { autoActor, autoReleaseCommand, commandNotFound, hold, save } from './epic-state.js';
// The check Factory runs itself when a builder reports `review`, before any reviewer session. A change that fails it
// goes back to building, so no review is spent on it. `integrate` still gates the merged result.
const VERIFY_FAILED = 'verify-failed';
export const verifyFailed = (event) => event.source === 'auto' && event.outcome === VERIFY_FAILED;
const pendingChanges = (worktree) => {
    const status = runGit(worktree, ['status', '--porcelain', '--untracked-files=normal']);
    return status.ok ? status.stdout.trim() : 'unreadable Git status';
};
/** True when the configured check already passed on exactly what the worktree holds now, or none is configured. */
export function isVerified(rt, child) {
    const { verify } = rt.config;
    if (!verify)
        return true;
    const passed = child.verified;
    return passed !== undefined && passed.command === JSON.stringify(verify) && existsSync(child.worktree)
        && revParse(child.worktree, 'HEAD') === passed.head && !pendingChanges(child.worktree);
}
/** Commits the child's work and runs `setup` and `verify` on it in its own worktree. The caller holds a run slot. */
export async function verifyChild(rt, child) {
    const { config, state } = rt;
    const verify = config.verify ?? [];
    const name = `\`${verify.join(' ')}\``;
    const release = `Then run ${autoReleaseCommand(state.epic, child.issue)}.`;
    let head;
    try {
        head = commitAll(child.worktree, `${child.issue}: ${child.title}\n\nBuilt by Factory auto for epic ${state.epic}.`);
    }
    catch (error) {
        return sendBack(rt, child, name, `Factory could not commit the change: ${errorMessage(error)}`);
    }
    // What was checked must be what is reviewed and merged, so a check that leaves changes behind proves nothing.
    const changedBy = (step) => {
        try {
            assertOwnedTip(rt.toplevel, child.worktree, child.branch, head);
        }
        catch (error) {
            return errorMessage(error);
        }
        const changes = pendingChanges(child.worktree);
        return changes ? `${step} changed the worktree ${child.worktree}: ${changes.split('\n').slice(0, 8).join(', ')}. Make it leave no changes, or ignore its output in Git. ${release}` : undefined;
    };
    const options = { cwd: child.worktree, env: commandEnv(config.env), timeoutSeconds: config.timeoutSeconds };
    if (config.setup) {
        const setup = await rt.runCommand(config.setup, options);
        if (setup.exit !== 0)
            return hold(rt, child, `the setup command failed in ${child.worktree}: ${(setup.error ?? setup.output).slice(-600)}`, 'failure', { retry: true });
        const changed = changedBy('Setup');
        if (changed)
            return hold(rt, child, changed);
    }
    const check = await rt.runCommand(verify, options);
    const changed = changedBy(name);
    if (changed)
        return hold(rt, child, changed);
    // The agent cannot install a missing program; sending the child back would only repeat it.
    if (!check.timedOut && commandNotFound(check))
        return hold(rt, child, `${name} could not find a program in ${child.worktree}: ${(check.error ?? check.output).slice(-600)} ${release}`);
    if (check.exit !== 0) {
        return sendBack(rt, child, name, `${name} fails${check.timedOut ? ' (timed out)' : ` (exit ${check.exit ?? 'none'})`}. Output tail:\n${(check.output || check.error || '').slice(-1500)}`, head);
    }
    const at = rt.now().toISOString();
    child.verified = { head, command: JSON.stringify(verify), at };
    child.verifyFailures = undefined;
    save(rt);
    appendFactoryEvent(rt.directory, { at, issue: child.issue, ...autoActor, source: 'auto', station: 'verify', verdict: 'passed', commit: head, command: verify });
    rt.log(`${child.issue}: ${name} passed on ${head.slice(0, 12)}; it goes to review.`);
}
async function sendBack(rt, child, name, finding, head) {
    // The check can take minutes. A person may have canceled, closed or moved the issue meanwhile; that stands.
    const issue = await rt.beads.show(rt.directory, child.issue);
    if (issue.status === 'closed' || phaseOf(issue.labels) !== 'review')
        return;
    const failures = (child.verifyFailures ?? 0) + 1;
    const limit = resolvePhaseLimit(rt.config, 'building', 'maxAttempts');
    await rt.beads.addLabel(rt.directory, child.issue, 'factory:building');
    await rt.beads.removeLabel(rt.directory, child.issue, 'factory:review');
    child.verifyFailures = failures;
    child.verified = undefined;
    save(rt);
    // Phase `building`: no reviewer ran, so this is not review rework in the stats.
    appendFactoryEvent(rt.directory, {
        at: rt.now().toISOString(), issue: child.issue, ...autoActor, source: 'auto', phase: 'building', outcome: VERIFY_FAILED, to: 'building',
        reason: `The change failed Factory's own check before review (${failures}/${limit}).`, blocking: [finding], ...(head ? { commit: head } : {}),
    });
    rt.log(`${child.issue} went back to building without a review: ${finding.split('\n')[0]}`);
    if (failures >= limit)
        hold(rt, child, `failed ${name} ${failures} time(s) before review. Inspect ${child.worktree}, then run ${autoReleaseCommand(rt.state.epic, child.issue)} to build again.`);
}
