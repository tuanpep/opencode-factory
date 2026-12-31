import { existsSync } from 'node:fs';
import { pendingApprovals } from '../approvals.js';
import { decideApproval, moveIssue, parseVerdict, phaseOf } from '../board.js';
import { commandEnv } from '../stations.js';
import { appendFactoryEvent } from '../state.js';
import { errorMessage } from '../types.js';
import { addWorktree, assertOwned, assertOwnedTip, changedFiles, checkedOutBranches, commitAll, mergeInto, moveBranch, mustGit, prepareIntegration, removeWorktree, revParse, runGit } from '../worktree.js';
import { holdoutFailureCount, holdoutFinding, holdoutLogTail, resolveHoldout } from '../holdout.js';
import { guardReasons, hardGuardHits, hardGuardReason, weakeningFindings } from './guards.js';
import { AUTO_AGENT, autoActor, commandNotFound, setupWarning, save, saveAutoState, hold, autoReleaseCommand, takeSlot, issueApprovalScope, epicApprovalScope, isWorkItem, noteCleanupDebt } from './epic-state.js';
// ---- merge queue ------------------------------------------------------------------------------------------------
const latestReviewApproval = (directory, id) => pendingApprovals(directory)
    .filter((item) => item.report.issue === id && item.report.phase === 'review' && item.report.outcome === 'approve').at(-1);
// Commits the child's work, checks it against the guards, merges it into the epic tip in the integration worktree,
// runs the integrate check, and moves the epic branch only if nobody else moved it meanwhile.
export async function mergeChild(rt, id) {
    const state = rt.state;
    const child = state.children[id];
    if (!child || child.merged)
        return;
    if (state.mergeIntent && state.mergeIntent.issue !== id)
        return;
    if (state.mergeIntent) {
        if (child.hold && revParse(rt.toplevel, `refs/heads/${state.branch}`) !== state.mergeIntent.newTip)
            return;
        return reconcileMerge(rt, child, state.mergeIntent);
    }
    if (child.hold)
        return;
    // Reserve atomically before authorization, Git preflight, or guard events. A miss leaves the queue head intact.
    // Reconciliation above does not rerun checks and must still be able to recover an already-checked merge.
    const release = takeSlot(rt, id, 'integrate');
    if (!release)
        return 'waits';
    try {
        await preflightAndLand(rt, state, child);
    }
    finally {
        release();
    }
}
async function preflightAndLand(rt, state, child) {
    const id = child.issue;
    const authorization = await mergeAuthorization(rt, id);
    if (authorization.problem)
        return;
    const { approval, closed } = authorization;
    const tip = revParse(rt.toplevel, `refs/heads/${state.branch}`);
    if (!tip)
        return hold(rt, child, `${state.branch} is missing.`);
    if (checkedOutBranches(rt.toplevel).includes(state.branch))
        return hold(rt, child, `${state.branch} is checked out; switch that worktree away so Factory can move the branch.`);
    let head;
    try {
        if (existsSync(child.worktree))
            assertOwned(rt.toplevel, child.worktree, child.branch);
        head = existsSync(child.worktree) ? commitAll(child.worktree, `${id}: ${child.title}\n\nBuilt by Factory auto for epic ${state.epic}.`) : (revParse(rt.toplevel, `refs/heads/${child.branch}`) ?? child.base);
    }
    catch (error) {
        return sendBack(rt, state, child, approval, closed, `Factory could not commit the change: ${errorMessage(error)}`, 'none', tip);
    }
    // A skipped review covers only the commit Factory measured. Anything written since then is reviewed.
    if (child.reviewSkipped && child.reviewSkipped !== head) {
        return sendBack(rt, state, child, approval, closed, 'The worktree changed after Factory decided that the change needs no review. Check the whole diff, then report review.', 'none', tip);
    }
    const changed = changedFiles(rt.toplevel, tip, head);
    // No file differs, yet the child may carry commits the epic lacks: a fix round's base merge whose resolution matches
    // the epic's files. Only a head already on the epic branch has nothing to land.
    if (!changed.length && runGit(rt.toplevel, ['merge-base', '--is-ancestor', head, tip]).ok) {
        if (changedFiles(rt.toplevel, child.base, head).length) {
            return hold(rt, child, `${state.branch} already contains ${id}'s changes without a checked merge intent. Inspect the branch; ancestry does not authorize the merge.`);
        }
        rt.log(`${id}: no change to merge.`);
        return finish(rt, state, child, approval, closed, tip, head);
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
    await land(rt, { id, state, child, approval, closed, tip, head, hard, epicScope: authorization.epicScope, childScope: authorization.childScope });
}
async function mergeAuthorization(rt, id) {
    const { beads, directory, state, config } = rt;
    const [epic, issue, children] = await Promise.all([beads.show(directory, state.epic), beads.show(directory, id), beads.children(directory, state.epic)]);
    const epicScope = epicApprovalScope(epic, config, state.base, state.baseRef);
    const childScope = issueApprovalScope(issue);
    const canceled = [epic, issue].some((item) => item.labels?.includes('factory:canceled'));
    const phase = canceled ? 'canceled' : phaseOf(issue.labels);
    const closed = issue.status === 'closed' || phase === 'done';
    const approval = latestReviewApproval(directory, id);
    const problem = canceled ? 'the issue or epic was canceled.'
        : epic.id !== state.epic || issue.id !== id || !children.some((entry) => entry.id === id && isWorkItem(entry)) ? 'the epic or child scope no longer matches.'
            : !config.autoApprove && (epicScope !== state.approvedEpicScope || childScope !== state.approvedScopes?.[id]) ? 'the epic or child scope changed.'
                : !closed && (phase !== 'review' || !approval) ? 'the review approval changed.' : undefined;
    return { epicScope, childScope, approval, closed, problem };
}
// Merges the child into the integration worktree, runs the integrate and holdout checks, and moves the epic branch.
async function land(rt, { id, state, child, approval, closed, tip, head, hard, epicScope, childScope }) {
    state.integration = prepareIntegration(rt.toplevel, state.integration, tip, (path, error) => noteCleanupDebt(state, path, error, rt.log), state.integrationTip);
    state.integrationTip = tip;
    save(rt);
    const merge = mergeInto(state.integration, head, `Merge ${id}: ${child.title}`);
    if (!merge.ok) {
        const files = merge.conflicts.length ? merge.conflicts.join(', ') : merge.output;
        return sendBack(rt, state, child, approval, closed, `Merging into ${state.branch} conflicts in: ${files}. A merge of ${state.branch} into this worktree is in progress; resolve every conflict so both changes hold, run the checks, then report review. Do not commit.`, 'conflict', tip, head);
    }
    const candidate = mustGit(state.integration, ['rev-parse', 'HEAD']).trim();
    state.integrationTip = candidate;
    save(rt);
    const stillChecked = () => {
        try {
            assertOwnedTip(rt.toplevel, state.integration, undefined, candidate);
            return matchesCheckout(state.integration, candidate);
        }
        catch {
            return false;
        }
    };
    const options = { cwd: state.integration, env: commandEnv(rt.config.env), timeoutSeconds: rt.config.timeoutSeconds };
    if (rt.config.setup) {
        const setup = await rt.runCommand(rt.config.setup, options);
        if (setup.exit !== 0)
            return hold(rt, child, `the setup command failed in ${state.integration}: ${setup.output.slice(-600)}`, 'failure', { retry: true });
        if (!stillChecked())
            return hold(rt, child, 'Setup changed the checked integration checkout, commit or tracked files.');
    }
    const integrate = rt.config.integrate ?? [];
    const check = await rt.runCommand(integrate, options);
    if (!stillChecked())
        return hold(rt, child, 'The integration check changed the checked checkout, commit or tracked files.');
    if (!check.timedOut && commandNotFound(check)) {
        // The agent cannot fix a missing tool in the integrate worktree; sending the child back would only repeat it.
        const tail = (check.error ?? check.output).slice(-600);
        return hold(rt, child, `\`${integrate.join(' ')}\` could not find a program in ${state.integration} (${check.exit === 127 ? 'exit 127' : 'not found'}): ${tail}${rt.config.setup ? '' : ` ${setupWarning(rt.config, state.integration)}`} Then run ${autoReleaseCommand(state.epic, id)}.`);
    }
    if (check.exit !== 0) {
        return sendBack(rt, state, child, approval, closed, `The merged result fails \`${integrate.join(' ')}\`${check.timedOut ? ' (timed out)' : ` (exit ${check.exit ?? 'none'})`}. Factory merged ${state.branch} into this worktree; make the combined code pass. Output tail:\n${check.output.slice(-1500)}`, 'merge', tip, head);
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
        if (!stillChecked())
            return hold(rt, child, 'The holdout changed the checked integration checkout, commit or tracked files.');
        if (!result.timedOut && commandNotFound(result))
            return hold(rt, child, `the holdout command could not find a program in ${state.integration} (${result.exit === 127 ? 'exit 127' : 'not found'}). Then run ${autoReleaseCommand(state.epic, id)}.`);
        if (result.exit !== 0) {
            // The tail goes to the auto log only. Prompts, events, holds, and Beads get the count.
            rt.log(`${id}: holdout exit ${result.exit ?? 'none'}${result.timedOut ? ' (timed out)' : ''}. Last lines:\n${holdoutLogTail(result.output)}`);
            return sendBack(rt, state, child, approval, closed, holdoutFinding(holdoutFailureCount(result.output)), 'merge', tip, head);
        }
    }
    const released = [];
    // Compare the actual landing diff, not just the child's source diff. A release must not authorize different content.
    for (const path of hardGuardHits(changedFiles(rt.toplevel, tip, candidate), rt.config.hardGuardedPaths)) {
        const blob = pathObject(rt.toplevel, candidate, path);
        if (!hard.includes(path) || blob !== pathObject(rt.toplevel, head, path)) {
            return hold(rt, child, `The checked merge changes hard-guarded ${path} to content outside the child's release. Reconcile the child with ${state.branch} before merging.`);
        }
        released.push([path, blob]);
    }
    const intent = { issue: id, oldTip: tip, newTip: candidate, childHead: head, released, config: JSON.stringify(rt.config), epicScope, childScope, approval: closed ? undefined : approval?.id };
    saveAutoState(rt.directory, { ...state, mergeIntent: intent });
    state.mergeIntent = intent;
    return reconcileMerge(rt, child, intent);
}
function pathObject(directory, commit, path) {
    const entry = mustGit(directory, ['ls-tree', '-z', commit, '--', `:(literal)${path}`]);
    if (!entry)
        return 'deleted';
    const object = /^\d+ \w+ ([0-9a-f]+)\t/.exec(entry)?.[1];
    if (!object)
        throw new Error(`Could not read the checked tree entry for ${path}.`);
    return object;
}
function matchesCheckout(directory, commit) {
    return revParse(directory, 'HEAD') === commit && runGit(directory, ['diff', '--quiet', 'HEAD', '--']).ok;
}
async function reconcileMerge(rt, child, intent) {
    const { state, toplevel } = rt;
    const ref = `refs/heads/${state.branch}`;
    const tip = revParse(toplevel, ref);
    const block = (reason) => hold(rt, child, `Checked merge ${intent.newTip.slice(0, 12)} is pending: ${reason} Inspect the refs and resolve the mismatch before retrying.`);
    if (tip !== intent.oldTip && tip !== intent.newTip)
        return block(`${state.branch} moved unexpectedly (now ${tip ?? 'missing'}).`);
    let approval;
    let closed = true;
    if (tip !== intent.newTip) {
        const latest = await mergeAuthorization(rt, child.issue);
        const reason = latest.problem ?? (intent.config !== JSON.stringify(rt.config) ? 'the check configuration changed.'
            : latest.epicScope !== intent.epicScope || latest.childScope !== intent.childScope ? 'the checked epic or child scope changed.'
                : !latest.closed && latest.approval?.id !== intent.approval ? 'the checked review approval changed.' : undefined);
        if (reason) {
            state.mergeIntent = undefined;
            return hold(rt, child, `Checked merge was not landed: ${reason} Review and retry with current approval.`);
        }
        approval = latest.approval;
        closed = latest.closed;
        const head = revParse(toplevel, `refs/heads/${child.branch}`);
        if ((head ?? child.base) !== intent.childHead)
            return block(`${child.branch} changed.`);
        if (existsSync(child.worktree)) {
            try {
                assertOwnedTip(toplevel, child.worktree, child.branch, intent.childHead);
                if (mustGit(child.worktree, ['status', '--porcelain', '--untracked-files=normal']).trim())
                    return block(`${child.worktree} no longer contains only the checked child commit.`);
            }
            catch (error) {
                return block(errorMessage(error));
            }
        }
        if (checkedOutBranches(toplevel).includes(state.branch))
            return block(`${state.branch} is checked out.`);
        if (revParse(toplevel, intent.newTip) !== intent.newTip)
            return block('the exact checked commit is unavailable.');
        if (!closed && latestReviewApproval(rt.directory, child.issue)?.id !== approval?.id)
            return block('the checked review approval changed.');
        if (intent.config !== JSON.stringify(rt.currentConfig?.() ?? rt.config)) {
            state.mergeIntent = undefined;
            return hold(rt, child, 'Committed policy changed during integration. Review the current plan and retry with fresh approval.');
        }
        if (!moveBranch(toplevel, state.branch, intent.newTip, intent.oldTip))
            return block(`${state.branch} could not be advanced from the recorded old tip.`);
    }
    if (revParse(toplevel, ref) !== intent.newTip)
        return block(`${state.branch} did not stay at the checked tip.`);
    const releases = new Map(Object.entries(state.hardReleased ?? {}));
    for (const [path, blob] of intent.released) {
        releases.set(path, [...new Set([...(releases.get(path) ?? []), blob])]);
    }
    const hardReleased = releases.size ? Object.fromEntries(releases) : undefined;
    saveAutoState(rt.directory, { ...state, mergeIntent: undefined, hardReleased, children: { ...state.children, [child.issue]: { ...child, merged: intent.newTip } } });
    child.merged = intent.newTip;
    state.hardReleased = hardReleased;
    state.mergeIntent = undefined;
    rt.log(`${child.issue} merged into ${state.branch} at ${intent.newTip.slice(0, 12)}.`);
    return finish(rt, state, child, approval, closed, intent.newTip, intent.childHead);
}
export async function finish(rt, state, child, approval, closed, at, childHead) {
    child.merged ??= at;
    save(rt);
    try {
        removeWorktree(rt.toplevel, child.worktree, child.branch, true, childHead);
    }
    catch (error) {
        noteCleanupDebt(state, child.worktree, error, rt.log);
        save(rt);
    }
    if (approval && !closed) {
        await decideApproval(rt.directory, approval.id, 'approve', { by: `factory auto (epic ${state.epic} approved by ${state.approvedBy})`, channel: 'auto', credential: 'none', beads: rt.beads });
    }
}
async function sendBack(rt, state, child, approval, closed, finding, prepare, tip, head) {
    child.mergeAttempts += 1;
    child.reviewSkipped = undefined;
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
        const { report, extra } = parseVerdict({ issue: child.issue, verdict: 'request-changes', reason: 'The change did not land on the epic branch.', blocking: [finding.slice(0, 1000)], summary: finding });
        await moveIssue(rt.directory, report, { beads: rt.beads, actor: autoActor, extra });
    }
    if (head) {
        try {
            assertOwnedTip(rt.toplevel, child.worktree, child.branch, head);
        }
        catch (error) {
            return hold(rt, child, errorMessage(error));
        }
        if (prepare === 'conflict')
            runGit(child.worktree, ['merge', '--no-ff', '--no-commit', '--no-overwrite-ignore', tip]);
        if (prepare === 'merge')
            runGit(child.worktree, ['merge', '--no-ff', '--no-edit', '--no-overwrite-ignore', '-m', `Merge ${state.branch} into ${child.branch}`, tip]);
    }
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
