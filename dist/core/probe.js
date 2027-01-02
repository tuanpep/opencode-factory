// The reviewer's probe (`reviewChecks`): the committed test command, run on the reviewed commit in a throwaway
// worktree, so a suspected defect can be confirmed without touching the work under review. The run's parent serves it.
import { existsSync, lstatSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { spawnSync } from 'node:child_process';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { isIssueID } from './beads.js';
import { phaseOf } from './board.js';
import { sandboxedRun } from './check-sandbox.js';
import { readFactoryConfig } from './config.js';
import { git, tryGit } from './git.js';
import { appendFactoryEvent, readFactoryEvents } from './state.js';
import { commandEnv, fill, overlayPath, runCommand, testPathPattern } from './stations.js';
import { tracker } from './tracker.js';
import { errorMessage, isRecord } from './types.js';
/** Probes one review run may start. */
export const PROBE_LIMIT = 5;
const MAX_CONTENT = 100_000;
// Calls still running count too, so concurrent requests cannot pass the limit together.
const running = new Map();
/** HEAD when the worktree is clean; otherwise a commit of what it holds now, made on a private index. */
function reviewedCommit(directory) {
    const head = git(directory, ['rev-parse', 'HEAD']).trim();
    if (!git(directory, ['status', '--porcelain', '--untracked-files=normal']).trim())
        return head;
    const scratch = mkdtempSync(join(tmpdir(), 'factory-index-'));
    const env = {
        ...process.env, GIT_INDEX_FILE: join(scratch, 'index'),
        GIT_AUTHOR_NAME: 'Factory', GIT_AUTHOR_EMAIL: 'factory@localhost', GIT_COMMITTER_NAME: 'Factory', GIT_COMMITTER_EMAIL: 'factory@localhost',
    };
    const run = (...args) => {
        const result = spawnSync('git', args, { cwd: directory, env, encoding: 'utf8', timeout: 30000, windowsHide: true });
        if (result.error || result.status !== 0)
            throw new Error(`git ${args[0]} failed while reading the change under review.`);
        return result.stdout.trim();
    };
    try {
        run('read-tree', head);
        run('add', '-A');
        return run('commit-tree', run('write-tree'), '-p', head, '-m', 'factory probe snapshot');
    }
    finally {
        rmSync(scratch, { recursive: true, force: true });
    }
}
export async function runProbe(directory, { session = 'cli', input, signal, project = directory, overrides = {} }) {
    const config = (overrides.readConfig ?? readFactoryConfig)(project);
    if (!config.reviewChecks)
        throw new Error(`Probes are off. Set "reviewChecks": true in ${config.path} and commit it.`);
    const testCommand = config.test;
    if (!testCommand)
        throw new Error(`${config.path} has no test command.`);
    const { issue, test, content } = isRecord(input) ? input : {};
    if (!isIssueID(issue))
        throw new Error('Factory needs a Beads issue ID.');
    const record = await (overrides.beads?.show ?? tracker.show)(directory, issue);
    if (record?.id !== issue || phaseOf(record.labels) !== 'review')
        throw new Error(`A probe runs only while ${issue} is in review.`);
    if (typeof test !== 'string' || test.length > 240 || !testPathPattern.test(test) || test.split('/').some((part) => part === '..' || part === '.' || part === '.git')) {
        throw new Error('The test must be one repo-relative file path.');
    }
    if (content !== undefined && (typeof content !== 'string' || !content || content.length > MAX_CONTENT))
        throw new Error(`content must be the test's text, at most ${MAX_CONTENT} characters.`);
    const commit = reviewedCommit(directory);
    const exists = tryGit(directory, ['cat-file', '-e', `${commit}:${test}`]) !== undefined;
    if (content === undefined && !exists)
        throw new Error(`${test} is not in the reviewed commit. Pass content to add a new test.`);
    if (content !== undefined && exists)
        throw new Error(`${test} is already in the reviewed commit; a probe never rewrites a file. Use a new path.`);
    const used = readFactoryEvents(directory).filter((event) => event.station === 'probe' && event.session === session).length + (running.get(session) ?? 0);
    if (used >= PROBE_LIMIT)
        throw new Error(`This review has used its ${PROBE_LIMIT} probes.`);
    running.set(session, (running.get(session) ?? 0) + 1);
    const parent = mkdtempSync(join(tmpdir(), 'factory-probe-'));
    const worktree = join(parent, 'worktree');
    let run;
    let failure = '';
    try {
        git(directory, ['worktree', 'add', '--detach', worktree, commit]);
        const options = { cwd: worktree, env: commandEnv(config.env), timeoutSeconds: config.timeoutSeconds, signal };
        const start = overrides.runCommand ?? runCommand;
        if (config.setup) {
            const setup = await start(config.setup, options);
            if (setup.exit !== 0)
                failure = `The setup command failed, so nothing was tested:\n${(setup.error ?? setup.output).slice(-1500)}`;
        }
        if (!failure) {
            if (content !== undefined) {
                const target = overlayPath(worktree, test);
                mkdirSync(dirname(target), { recursive: true });
                writeFileSync(target, content, { flag: 'wx' });
            }
            else if (!lstatSync(join(worktree, test), { throwIfNoEntry: false })?.isFile()) {
                throw new Error(`${test} is not a regular file.`);
            }
            run = await sandboxedRun(start, config)(fill(testCommand, test), options);
        }
    }
    catch (error) {
        failure = errorMessage(error);
    }
    finally {
        if (existsSync(worktree)) {
            try {
                git(directory, ['worktree', 'remove', '--force', worktree]);
            }
            catch { }
        }
        rmSync(parent, { recursive: true, force: true });
        const result = !run || run.timedOut || run.exit === null ? 'error' : run.exit === 0 ? 'passed' : 'failed';
        appendFactoryEvent(directory, { at: new Date().toISOString(), issue, session, station: 'probe', commit, test, verdict: result });
        running.set(session, (running.get(session) ?? 1) - 1);
    }
    if (!run)
        return `Probe did not run on ${commit.slice(0, 12)}. ${failure}`;
    return `Probe of ${test} on ${commit.slice(0, 12)}: exit ${run.exit ?? 'none'}${run.timedOut ? ' (timed out)' : ''}.\n${(run.output || run.error || '').slice(-1500)}`;
}
