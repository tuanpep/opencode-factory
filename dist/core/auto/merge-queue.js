import { existsSync } from 'node:fs';
import { pendingApprovals } from '../approvals.js';
import { decideApproval, moveIssue, parseVerdict, phaseOf } from '../board.js';
import { commandEnv } from '../stations.js';
import { appendFactoryEvent } from '../state.js';
import { errorMessage } from '../types.js';
import { addWorktree, changedFiles, checkedOutBranches, commitAll, mergeInto, moveBranch, mustGit, removeWorktree, resetIntegration, revParse, runGit } from '../worktree.js';
import { holdoutFailureCount, holdoutFinding, holdoutLogTail, resolveHoldout } from '../holdout.js';
import { guardReasons, hardGuardHits, hardGuardReason, weakeningFindings } from './guards.js';
import { AUTO_AGENT, autoActor, commandNotFound, setupWarning, save, hold, autoReleaseCommand, takeSlot } from './epic-state.js';
// ---- merge queue ------------------------------------------------------------------------------------------------
// Commits the child's work, checks it against the guards, merges it into the epic tip in the integration worktree,
// runs the integrate check, and moves the epic branch only if nobody else moved it meanwhile.
export async function mergeChild(rt, id) {
    const state = rt.state;
    const child = state.children[id];
    if (!child || child.merged || child.hold)
        return;
    const issue = await rt.beads.show(rt.directory, id);
    const approval = pendingApprovals(rt.directory).find((item) => item.report.issue === id && item.report.phase === 'review' && item.report.outcome === 'approve');
    const closed = issue.status === 'closed' || phaseOf(issue.labels) === 'done';
    if (!closed && !approval)
        return;
    const tip = revParse(rt.toplevel, `refs/heads/${state.branch}`);
    if (!tip)
        return hold(rt, child, `${state.branch} is missing.`);
    if (checkedOutBranches(rt.toplevel).includes(state.branch))
        return hold(rt, child, `${state.branch} is checked out; switch that worktree away so Factory can move the branch.`);
    let head;
    try {
        head = existsSync(child.worktree) ? commitAll(child.worktree, `${id}: ${child.title}\n\nBuilt by Factory auto for epic ${state.epic}.`) : (revParse(rt.toplevel, `refs/heads/${child.branch}`) ?? child.base);
    }
    catch (error) {
        return sendBack(rt, state, child, approval, closed, `Factory could not commit the change: ${errorMessage(error)}`, 'none', tip);
    }
    const changed = changedFiles(rt.toplevel, tip, head);
    // No file differs, yet the child may carry commits the epic lacks: a fix round's base merge whose resolution matches
    // the epic's files. Only a head already on the epic branch has nothing to land.
    if (!changed.length && runGit(rt.toplevel, ['merge-base', '--is-ancestor', head, tip]).ok) {
        rt.log(`${id}: no change to merge.`);
        return finish(rt, state, child, approval, closed, tip);
    }
    // A release covers only the commit the person inspected; any later build faces the guards again.
    const waived = child.releasedHead !== undefined ? child.releasedHead === head : child.released === true;
    const hard = hardGuardHits(changed, rt.config.hardGuardedPaths);
    if (!waived && hard.length) {
        // No autoApprove path past a hard guard: only a person's release merges it. The hold is a failure hold so autoApprove
        // does not clear it.
        child.guardHead = head;
        return hold(rt, child, `${hardGuardReason(hard)}. Inspect ${child.worktree}, then run ${autoReleaseCommand(state.epic, id)} to merge it.`, 'failure');
    }
    if (!waived) {
        const findings = weakeningFindings(rt.toplevel, tip, head, changed);
        for (const finding of findings.filter((item) => item.rule === 'snapshot'))
            rt.log(`${id} ${finding.file}: ${finding.detail}.`);
        const reasons = guardReasons(changed, rt.config.guardedPaths, child.claims, findings);
        if (reasons.length && rt.config.autoApprove) {
            rt.log(`${id} ${reasons.join('; ')}; merging anyway (autoApprove).`);
            appendFactoryEvent(rt.directory, {
                at: rt.now().toISOString(), issue: id, ...autoActor, source: 'auto', outcome: 'auto-approve-merge', approvedBy: `${AUTO_AGENT} (autoApprove)`,
                reason: `Merged without a person: ${reasons.join('; ')}`.slice(0, 1000),
            });
        }
        else if (reasons.length) {
            child.guardHead = head;
            return hold(rt, child, `${reasons.join('; ')}. Inspect ${child.worktree}, then run ${autoReleaseCommand(state.epic, id)} to merge it.`, 'approval');
        }
    }
    // The integrate and holdout checks run agent-written code, so they take a run slot like a phase run. When every slot is
    // busy, the merge waits for the next pass; nothing has changed yet, so nothing is lost.
    const release = takeSlot(rt, id, 'integrate');
    if (!release)
        return 'waits';
    try {
        await land(rt, { id, state, child, approval, closed, tip, head, hard });
    }
    finally {
        release();
    }
}
// Merges the child into the integration worktree, runs the integrate and holdout checks, and moves the epic branch.
async function land(rt, { id, state, child, approval, closed, tip, head, hard }) {
    resetIntegration(rt.toplevel, state.integration, tip);
    const merge = mergeInto(state.integration, head, `Merge ${id}: ${child.title}`);
    if (!merge.ok) {
        const files = merge.conflicts.length ? merge.conflicts.join(', ') : merge.output;
        return sendBack(rt, state, child, approval, closed, `Merging into ${state.branch} conflicts in: ${files}. A merge of ${state.branch} into this worktree is in progress; resolve every conflict so both changes hold, run the checks, then report review. Do not commit.`, 'conflict', tip);
    }
    const options = { cwd: state.integration, env: commandEnv(rt.config.env), timeoutSeconds: rt.config.timeoutSeconds };
    if (rt.config.setup) {
        const setup = await rt.runCommand(rt.config.setup, options);
        if (setup.exit !== 0)
            return hold(rt, child, `the setup command failed in ${state.integration}: ${setup.output.slice(-600)}`, 'failure', { retry: true });
    }
    const integrate = rt.config.integrate ?? [];
    const check = await rt.runCommand(integrate, options);
    if (!check.timedOut && commandNotFound(check)) {
        // The agent cannot fix a missing tool in the integrate worktree; sending the child back would only repeat it.
        const tail = (check.error ?? check.output).slice(-600);
        return hold(rt, child, `\`${integrate.join(' ')}\` could not find a program in ${state.integration} (${check.exit === 127 ? 'exit 127' : 'not found'}): ${tail}${rt.config.setup ? '' : ` ${setupWarning(rt.config, state.integration)}`} Then run ${autoReleaseCommand(state.epic, id)}.`);
    }
    if (check.exit !== 0) {
        return sendBack(rt, state, child, approval, closed, `The merged result fails \`${integrate.join(' ')}\`${check.timedOut ? ' (timed out)' : ` (exit ${check.exit ?? 'none'})`}. Factory merged ${state.branch} into this worktree; make the combined code pass. Output tail:\n${check.output.slice(-1500)}`, 'merge', tip);
    }
    if (rt.config.holdout) {
        let holdout;
        try {
            holdout = resolveHoldout(rt.config.holdout, rt.toplevel);
        }
        catch (error) {
            return hold(rt, child, errorMessage(error));
        }
        const result = await rt.runCommand(holdout.command, { ...options, env: { ...options.env, ...holdout.env } });
        if (!result.timedOut && commandNotFound(result))
            return hold(rt, child, `the holdout command could not find a program in ${state.integration} (${result.exit === 127 ? 'exit 127' : 'not found'}). Then run ${autoReleaseCommand(state.epic, id)}.`);
        if (result.exit !== 0) {
            // The tail goes to the auto log only. Prompts, events, holds, and Beads get the count.
            rt.log(`${id}: holdout exit ${result.exit ?? 'none'}${result.timedOut ? ' (timed out)' : ''}. Last lines:\n${holdoutLogTail(result.output)}`);
            return sendBack(rt, state, child, approval, closed, holdoutFinding(holdoutFailureCount(result.output)), 'merge', tip);
        }
    }
    const merged = mustGit(state.integration, ['rev-parse', 'HEAD']).trim();
    if (!moveBranch(rt.toplevel, state.branch, merged, tip)) {
        rt.log(`${id}: ${state.branch} moved during the merge; it will retry.`);
        return;
    }
    child.merged = merged;
    // A person released these hard-guard files; ship pushes them only at the content recorded here.
    if (hard.length) {
        const released = (state.hardReleased ??= {});
        for (const path of hard) {
            const blob = runGit(rt.toplevel, ['rev-parse', '--verify', '-q', `${merged}:${path}`]);
            const id = blob.ok ? blob.stdout.trim() : 'deleted';
            released[path] = [...new Set([...(released[path] ?? []), id])];
        }
    }
    rt.log(`${id} merged into ${state.branch} at ${merged.slice(0, 12)}.`);
    return finish(rt, state, child, approval, closed, merged);
}
export async function finish(rt, state, child, approval, closed, at) {
    child.merged ??= at;
    save(rt);
    removeWorktree(rt.toplevel, child.worktree, child.branch);
    if (approval && !closed) {
        await decideApproval(rt.directory, approval.id, 'approve', { by: `factory auto (epic ${state.epic} approved by ${state.approvedBy})`, channel: 'auto', credential: 'none', beads: rt.beads });
    }
}
async function sendBack(rt, state, child, approval, closed, finding, prepare, tip) {
    child.mergeAttempts += 1;
    // The change goes back for another build, so an earlier release no longer describes what will merge.
    child.guardHead = undefined;
    child.releasedHead = undefined;
    child.released = undefined;
    save(rt);
    if (closed && rt.config.autoApprove) {
        // Full auto: the issue closed before it landed. Reopen it so a building run resolves what the merge found.
        try {
            await reopenToBuilding(rt, child, finding, tip);
        }
        catch (error) {
            return hold(rt, child, `the closed issue did not merge, and reopening it failed: ${errorMessage(error)}. Merge finding: ${finding.slice(0, 400)}`, 'failure', { retry: true });
        }
    }
    else if (closed || !approval) {
        return hold(rt, child, `the closed issue did not merge: ${finding.slice(0, 600)}`);
    }
    else {
        await decideApproval(rt.directory, approval.id, 'reject', { by: AUTO_AGENT, note: finding.slice(0, 1000), channel: 'auto', credential: 'none', beads: rt.beads });
        const { report, extra } = parseVerdict({ issue: child.issue, verdict: 'request-changes', reason: 'The reviewed change did not land on the epic branch.', blocking: [finding.slice(0, 1000)], summary: finding });
        await moveIssue(rt.directory, report, { beads: rt.beads, actor: autoActor, extra });
    }
    if (prepare === 'conflict')
        runGit(child.worktree, ['merge', '--no-ff', '--no-commit', tip]);
    if (prepare === 'merge')
        runGit(child.worktree, ['merge', '--no-ff', '--no-edit', '-m', `Merge ${state.branch} into ${child.branch}`, tip]);
    rt.log(`${child.issue} went back to building: ${finding.split('\n')[0]}`);
    if (child.mergeAttempts >= rt.config.maxMergeAttempts) {
        hold(rt, child, `failed to merge ${child.mergeAttempts} time(s). Fix it in ${child.worktree}, then run ${autoReleaseCommand(state.epic, child.issue)}.`);
    }
}
async function reopenToBuilding(rt, child, finding, tip) {
    const reason = 'Factory auto reopened it: the approved change did not land on the epic branch.';
    await rt.beads.reopen(rt.directory, child.issue, reason);
    const issue = await rt.beads.show(rt.directory, child.issue);
    await rt.beads.addLabel(rt.directory, child.issue, 'factory:building');
    for (const label of (issue.labels ?? []).filter((item) => item.startsWith('factory:') && item !== 'factory:building'))
        await rt.beads.removeLabel(rt.directory, child.issue, label);
    if (!existsSync(child.worktree))
        addWorktree(rt.toplevel, child.worktree, child.branch, tip);
    appendFactoryEvent(rt.directory, {
        at: rt.now().toISOString(), issue: child.issue, ...autoActor, source: 'auto', phase: 'done', outcome: 'request-changes', to: 'building',
        approvedBy: `${AUTO_AGENT} (autoApprove)`, reason, blocking: [finding.slice(0, 1000)],
    });
}
