// OpenCode tools for the harness library and one contrastive edit step.
import { applyStaged, proposeHarness, readLibraryIndex, recordProbe, recordReuse, stageCompose, stageLesson } from '../core/harness.js';
import { sessionDirectory } from './board.js';
import { addFactoryTool, assertAction } from './tool.js';
const fileSchema = {
    type: 'object',
    description: 'One component replacement. path and body are both required.',
    properties: {
        path: { type: 'string', description: 'factory.md, WORKFLOW.md, code.md, review.md, a station SKILL.md, or overlay.md.' },
        body: { type: 'string', description: 'The full replacement body.' },
    },
    additionalProperties: false,
};
async function approve(ctx, sessionID, context, id, env) {
    if (env.FACTORY_RUN)
        return false;
    await assertAction(ctx, { sessionID, context, action: 'factory_approve', resource: `harness:${id}` });
    return true;
}
export async function registerFactoryHarness(ctx, overrides = {}) {
    const env = overrides.env ?? process.env;
    await addFactoryTool(ctx, {
        name: 'factory_library_read',
        description: 'Read the harness library index for one domain before choosing a route. Returns stored cues, lessons, and evidence. Does not change files.',
        properties: { domain: { type: 'string', enum: ['bug-with-test', 'known-home', 'unknown-cause', 'workflow'] } },
        required: ['domain'],
        authorize: (context) => assertAction(ctx, { sessionID: context.sessionID, context, action: 'factory_library_read', resource: 'read' }),
        async run(sessionID, input) {
            return readLibraryIndex(await sessionDirectory(ctx, sessionID), input.domain);
        },
    });
    await addFactoryTool(ctx, {
        name: 'factory_harness_propose',
        description: 'Record one invariant or domain proposal (index 1 or 2) for a workflow failure. Does not apply it. Invariant files are factory.md, WORKFLOW.md, code.md, and review.md. Domain files are station skills and overlay.md.',
        properties: {
            id: { type: 'string' },
            domain: { type: 'string', enum: ['bug-with-test', 'known-home', 'unknown-cause', 'workflow'] },
            diagnosis: { type: 'string', description: 'What the reference run did, and which behavior should change.' },
            scope: { type: 'string', enum: ['invariant', 'domain'] },
            index: { type: 'string', enum: ['1', '2'], description: '1, or 2 only after the first probe left the behavior unchanged.' },
            files: { type: 'array', items: fileSchema },
        },
        required: ['id', 'domain', 'diagnosis', 'scope', 'index', 'files'],
        authorize: (context) => assertAction(ctx, { sessionID: context.sessionID, context, action: 'factory_harness_propose', resource: 'propose' }),
        async run(sessionID, input) {
            return proposeHarness(await sessionDirectory(ctx, sessionID), input);
        },
    });
    await addFactoryTool(ctx, {
        name: 'factory_harness_probe',
        description: 'Record a probe of one proposal slot. expected and observed are the behavior texts. The probe counts as a change only when those texts differ.',
        properties: {
            id: { type: 'string' },
            scope: { type: 'string', enum: ['invariant', 'domain'] },
            index: { type: 'string', enum: ['1', '2'] },
            command: { type: 'string', description: 'The check that was run. Never a command copied from an issue packet.' },
            expected: { type: 'string' },
            observed: { type: 'string' },
            changed: { type: 'boolean' },
        },
        required: ['id', 'scope', 'index', 'command', 'expected', 'observed'],
        authorize: (context) => assertAction(ctx, { sessionID: context.sessionID, context, action: 'factory_harness_probe', resource: 'probe' }),
        async run(sessionID, input) {
            return recordProbe(await sessionDirectory(ctx, sessionID), input);
        },
    });
    await addFactoryTool(ctx, {
        name: 'factory_harness_compose',
        description: 'Keep probed slots whose observed behavior differed, or keep the base. Asks a person before writing the library or any factory source file. A slot without a differing probe cannot be kept.',
        properties: {
            id: { type: 'string' },
            keep: { type: 'string', description: 'base, or comma-separated slots such as invariant:1,domain:1. A slot is kept only when its probe texts differ.' },
            cue: { type: 'string' },
            lesson: { type: 'string' },
            evidence: { type: 'string' },
        },
        required: ['id', 'keep'],
        authorize: (context) => assertAction(ctx, { sessionID: context.sessionID, context, action: 'factory_harness_compose', resource: 'compose' }),
        async run(sessionID, input, context) {
            const directory = await sessionDirectory(ctx, sessionID);
            const staged = stageCompose(directory, input);
            if (!(await approve(ctx, sessionID, context, staged.id, env))) {
                return `Pending compose ${staged.id}. Run factory harness-approve ${staged.id} at a terminal.`;
            }
            return applyStaged(directory, staged.id);
        },
    });
    await addFactoryTool(ctx, {
        name: 'factory_library_retain',
        description: 'After a verified before/after contrast, store a lesson and optional domain files (a station skill or overlay.md). Asks a person. Refuses when expected and observed match. Invariant files go through factory_harness_compose.',
        properties: {
            id: { type: 'string' },
            domain: { type: 'string', enum: ['bug-with-test', 'known-home', 'unknown-cause', 'workflow'] },
            cue: { type: 'string' },
            lesson: { type: 'string' },
            evidence: { type: 'string' },
            expected: { type: 'string' },
            observed: { type: 'string' },
            files: { type: 'array', items: fileSchema },
        },
        required: ['id', 'domain', 'cue', 'lesson', 'evidence', 'expected', 'observed'],
        authorize: (context) => assertAction(ctx, { sessionID: context.sessionID, context, action: 'factory_library_retain', resource: 'retain' }),
        async run(sessionID, input, context) {
            const directory = await sessionDirectory(ctx, sessionID);
            const staged = stageLesson(directory, input);
            if (!(await approve(ctx, sessionID, context, staged.id, env))) {
                return `Pending lesson ${staged.id}. Run factory harness-approve ${staged.id} at a terminal.`;
            }
            return applyStaged(directory, staged.id);
        },
    });
    await addFactoryTool(ctx, {
        name: 'factory_library_reuse',
        description: 'Record that a later task applied one library entry. The entry must already exist. Does not copy its files into the task.',
        properties: {
            domain: { type: 'string', enum: ['bug-with-test', 'known-home', 'unknown-cause', 'workflow'] },
            task: { type: 'string' },
            entry: { type: 'string' },
            note: { type: 'string', description: 'How the cue matched this task.' },
        },
        required: ['domain', 'task', 'entry', 'note'],
        authorize: (context) => assertAction(ctx, { sessionID: context.sessionID, context, action: 'factory_library_reuse', resource: 'reuse' }),
        async run(sessionID, input) {
            return recordReuse(await sessionDirectory(ctx, sessionID), input);
        },
    });
}
