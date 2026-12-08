import { spawnSync } from 'node:child_process';
export const issuePattern = /^[a-zA-Z0-9][a-zA-Z0-9_-]{0,100}(?:\.[a-zA-Z0-9_-]+)*$/;
/** True for a string that can name a Beads issue. */
export function isIssueID(value) {
    return typeof value === 'string' && value.length <= 200 && issuePattern.test(value);
}
export function runBeads(directory, args) {
    const result = spawnSync('bd', args, { cwd: directory, encoding: 'utf8', timeout: 30000, windowsHide: true });
    if (result.error || result.status !== 0) {
        throw new Error('Beads command failed. Check bd, the local repository, issue readiness, and ownership; no claim is forcibly overwritten.');
    }
    try {
        return JSON.parse(result.stdout);
    }
    catch {
        throw new Error('Beads returned invalid JSON; check issue ownership before retrying.');
    }
}
export function readBeadsIssue(directory, key) {
    const data = runBeads(directory, ['show', key, '--json', '--readonly', '--sandbox']);
    const issues = Array.isArray(data) ? data : [data];
    if (issues.length !== 1)
        throw new Error('Beads did not return exactly one issue.');
    return issues[0];
}
export function isBeadsIssueReady(directory, key) {
    const issues = runBeads(directory, ['ready', '--json', '--readonly', '--sandbox', '--limit', '0']);
    if (!Array.isArray(issues))
        throw new Error('Beads returned an invalid ready queue.');
    return issues.some((issue) => issue?.id === key);
}
export function claimBeadsIssue(directory, key, sessionID) {
    if (!/^ses_[a-zA-Z0-9_-]+$/.test(sessionID))
        throw new Error('Factory needs a valid session ID to claim Beads work.');
    runBeads(directory, ['update', key, '--claim', '--actor', `factory-${sessionID}`, '--json', '--sandbox']);
}
export function addBeadsLabel(directory, key, label) {
    runBeads(directory, ['label', 'add', key, label, '--json', '--sandbox']);
}
export function removeBeadsLabel(directory, key, label) {
    runBeads(directory, ['label', 'remove', key, label, '--json', '--sandbox']);
}
export function closeBeadsIssue(directory, key, reason) {
    runBeads(directory, ['close', key, '--reason', reason, '--json', '--sandbox']);
}
export const realBeads = {
    show: readBeadsIssue,
    isReady: isBeadsIssueReady,
    claim: claimBeadsIssue,
    addLabel: addBeadsLabel,
    removeLabel: removeBeadsLabel,
    close: closeBeadsIssue,
};
