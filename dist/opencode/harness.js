// OpenCode tools for the harness library and one contrastive edit step.
import { activeLibraryDomains, applyStaged, proposeHarness, readLibraryIndex, recordProbe, recordReuse, stageCompose, stageLesson } from '../core/harness.js';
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
const editSchema = {
    type: 'object',
    description: 'What one component edit did. component, change, observed, and verdict are all required.',
    properties: {
        component: { type: 'string', description: 'The component path, as in the proposal files.' },
        change: { type: 'string', description: 'What the edit changed.' },
        observed: { type: 'string', description: 'The execution difference it produced, and the probe moment where it showed.' },
        verdict: { type: 'string', enum: ['helped', 'hurt', 'no observed effect', 'confounded'], description: 'Prefer confounded when several components changed at once and no probe isolates this one.' },
    },
    additionalProperties: false,
};
const confidenceSchema = { type: 'string', enum: ['high', 'medium', 'low'], description: 'How strongly the edit rows support the lesson.' };
async function approve(ctx, sessionID, context, id, env) {
    if (env.FACTORY_RUN)
        return false;
    await assertAction(ctx, { sessionID, context, action: 'factory_approve', resource: `harness:${id}` });
    return true;
}
/**
 * One line telling the factory agent which library domains hold entries, so an empty library costs no tool calls.
 * Undefined when the library cannot be read; the agent then calls factory_library_read as usual.
 */
export async function libraryNote(ctx, sessionID) {
    if (!sessionID)
        return undefined;
    try {
        const domains = activeLibraryDomains(await sessionDirectory(ctx, sessionID));
        return domains.length ? `Harness library: entries in ${domains.join(', ')}.` : 'Harness library: empty.';
    }
    catch {
        return undefined;
    }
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
            delivered: { type: 'boolean', description: 'false when the probe run ended with no outcome. Such a slot cannot be kept.' },
        },
        required: ['id', 'scope', 'index', 'command', 'expected', 'observed'],
        authorize: (context) => assertAction(ctx, { sessionID: context.sessionID, context, action: 'factory_harness_probe', resource: 'probe' }),
        async run(sessionID, input) {
            return recordProbe(await sessionDirectory(ctx, sessionID), input);
        },
    });
    await addFactoryTool(ctx, {
        name: 'factory_harness_compose',
        description: 'Keep probed slots whose observed behavior differed, or keep the base. Asks a person before writing the library or any factory source file. A slot without a differing probe, or whose probe delivered nothing, cannot be kept. An adoption needs an edit row for every kept component, none marked hurt, and at least one marked helped.',
        properties: {
            id: { type: 'string' },
            keep: { type: 'string', description: 'base, or comma-separated slots such as invariant:1,domain:1. A slot is kept only when its probe texts differ.' },
            cue: { type: 'string' },
            lesson: { type: 'string' },
            evidence: { type: 'string', description: 'The edit rows the lesson rests on, and the execution contrast.' },
            confidence: confidenceSchema,
            edits: { type: 'array', items: editSchema, description: 'One row per changed component, kept or dropped.' },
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
            confidence: confidenceSchema,
            files: { type: 'array', items: fileSchema },
            edits: { type: 'array', items: editSchema, description: 'Optional rows for the stored files. A file marked hurt is refused.' },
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
        description: 'Record that a later task applied one library entry, and later its outcome. The entry must already exist. Does not copy its files into the task. The index flags entries that hurt at least as often as they helped.',
        properties: {
            domain: { type: 'string', enum: ['bug-with-test', 'known-home', 'unknown-cause', 'workflow'] },
            task: { type: 'string' },
            entry: { type: 'string' },
            note: { type: 'string', description: 'How the cue matched this task.' },
            outcome: { type: 'string', enum: ['helped', 'hurt', 'no-effect'], description: 'Set after verification: whether applying the entry helped this task.' },
        },
        required: ['domain', 'task', 'entry', 'note'],
        authorize: (context) => assertAction(ctx, { sessionID: context.sessionID, context, action: 'factory_library_reuse', resource: 'reuse' }),
        async run(sessionID, input) {
            return recordReuse(await sessionDirectory(ctx, sessionID), input);
        },
    });
}
