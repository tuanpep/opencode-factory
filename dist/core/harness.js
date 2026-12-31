// Task-local harness edits and the cross-task library that remembers them.
// Each task still starts from the checked-in factory instructions. The library stores adopted
// files plus a cue, a lesson, and the execution contrast that justified them. A proposal is
// kept only when a probe's expected and observed texts differ, and only after a person approves.
// Following Harness² (google-research/harness2), an adoption also records what each edit did
// with a verdict, refuses edits whose probe delivered nothing or that hurt, and later reuse
// reports whether an entry helped, so the index can flag entries that do not transfer.
import { appendFileSync, existsSync, lstatSync, mkdirSync, readdirSync, readFileSync, renameSync, statSync, unlinkSync, writeFileSync } from 'node:fs';
import { dirname, join, relative, resolve } from 'node:path';
import { tryGit } from './git.js';
import { appendJsonLine, readJsonLines, writeJsonAtomic } from './json.js';
import { isRecord } from './types.js';
export const DOMAINS = ['bug-with-test', 'known-home', 'unknown-cause', 'workflow'];
export const SCOPES = ['invariant', 'domain'];
/** Parallel width: two invariant proposals and two domain proposals, then a selective compose. */
export const MAX_K = 2;
const TEXT_MAX = 4_000;
const BODY_MAX = 80_000;
const INDEX_MAX = 8_000;
const EDITS_MAX = 16;
/** Recorded reuse outcomes an entry needs before the hurt-at-least-as-often rule suspends it. */
export const SUSPEND_MIN_OUTCOMES = 3;
const SUSPENDED_HEADING = '## Suspended';
export const VERDICTS = ['helped', 'hurt', 'no observed effect', 'confounded'];
export const CONFIDENCES = ['high', 'medium', 'low'];
export const OUTCOMES = ['helped', 'hurt', 'no-effect'];
const COMPONENT_PATHS = [
    'factory.md',
    'WORKFLOW.md',
    'code.md',
    'review.md',
    'factory-board/SKILL.md',
    'factory-epic/SKILL.md',
    'factory-dispatch/SKILL.md',
    'factory-triage/SKILL.md',
    'factory-plan/SKILL.md',
    'factory-build/SKILL.md',
    'factory-repro/SKILL.md',
    'factory-fix/SKILL.md',
    'factory-self-review/SKILL.md',
    'factory-review/SKILL.md',
    'overlay.md',
];
const idPattern = /^[a-z0-9][a-z0-9-]{0,63}$/;
function text(value, label) {
    if (typeof value !== 'string' || !value.trim())
        throw new Error(`${label} must be non-empty text.`);
    if (value.length > TEXT_MAX)
        throw new Error(`${label} is longer than ${TEXT_MAX} characters.`);
    return value.trim();
}
function isDomain(value) {
    return DOMAINS.some((domain) => domain === value);
}
export function parseDomain(value) {
    if (typeof value === 'string' && isDomain(value))
        return value;
    throw new Error(`domain must be one of ${DOMAINS.join(', ')}.`);
}
export function parseScope(value) {
    if (value === 'invariant' || value === 'domain')
        return value;
    throw new Error('scope must be invariant or domain.');
}
function parseIndex(value) {
    const index = typeof value === 'number' ? value : typeof value === 'string' ? Number(value) : Number.NaN;
    if (index === 1 || index === 2)
        return index;
    throw new Error(`index must be 1 or ${MAX_K}.`);
}
function parseId(value) {
    if (typeof value === 'string' && idPattern.test(value))
        return value;
    throw new Error('id must be a short lowercase slug (letters, digits, hyphens).');
}
function parseConfidence(value) {
    if (value === undefined || value === '')
        return undefined;
    const found = CONFIDENCES.find((item) => item === value);
    if (found)
        return found;
    throw new Error(`confidence must be one of ${CONFIDENCES.join(', ')}.`);
}
export function parseExperience(value) {
    if (!isRecord(value))
        throw new Error('experience needs cue, lesson, and evidence.');
    const experience = { cue: text(value.cue, 'cue'), lesson: text(value.lesson, 'lesson'), evidence: text(value.evidence, 'evidence') };
    const confidence = parseConfidence(value.confidence);
    if (confidence)
        experience.confidence = confidence;
    return experience;
}
function parseVerdict(value) {
    const found = VERDICTS.find((item) => item === value);
    if (found)
        return found;
    throw new Error(`verdict must be one of ${VERDICTS.join(', ')}.`);
}
function parseOutcome(value) {
    if (value === undefined || value === '')
        return undefined;
    const found = OUTCOMES.find((item) => item === value);
    if (found)
        return found;
    throw new Error(`outcome must be one of ${OUTCOMES.join(', ')}.`);
}
function parseBoolean(value, label) {
    if (value === undefined)
        return undefined;
    if (value === true || value === 'true')
        return true;
    if (value === false || value === 'false')
        return false;
    throw new Error(`${label} must be true or false.`);
}
/** Edit rows: one per component, each naming what changed, what the probe showed, and a verdict. */
export function parseEdits(value) {
    if (value === undefined)
        return [];
    if (!Array.isArray(value))
        throw new Error('edits must be a list of {component, change, observed, verdict}.');
    if (value.length > EDITS_MAX)
        throw new Error(`at most ${EDITS_MAX} edit rows.`);
    const seen = new Set();
    return value.map((item) => {
        if (!isRecord(item))
            throw new Error('each edit row needs component, change, observed, and verdict.');
        if (typeof item.component !== 'string' || !isComponentPath(item.component)) {
            throw new Error(`unknown edit component ${String(item.component)}. Expected one of ${COMPONENT_PATHS.join(', ')}.`);
        }
        if (seen.has(item.component))
            throw new Error(`two edit rows for ${item.component}. Describe every form tried in one row.`);
        seen.add(item.component);
        return {
            component: item.component,
            change: text(item.change, `${item.component} change`),
            observed: text(item.observed, `${item.component} observed`),
            verdict: parseVerdict(item.verdict),
        };
    });
}
/** Refuse keeping an edit marked hurt. Keeping files also needs one of them marked helped. */
function checkEdits(edits, kept, requireRows) {
    for (const file of kept) {
        const row = edits.find((item) => item.component === file.path);
        if (!row) {
            if (requireRows)
                throw new Error(`${file.path} needs an edit row: what it changed, what the probe showed, and a verdict.`);
            continue;
        }
        if (row.verdict === 'hurt')
            throw new Error(`${file.path} is marked hurt. Drop it or keep the base.`);
    }
    if (requireRows && !kept.some((file) => edits.some((row) => row.component === file.path && row.verdict === 'helped'))) {
        throw new Error('an adoption needs at least one kept edit marked helped. A lesson that rests only on confounded or no-effect rows is a guess: narrow it, or keep the base.');
    }
}
function isComponentPath(value) {
    return COMPONENT_PATHS.some((path) => path === value);
}
function componentScope(path) {
    switch (path) {
        case 'factory.md':
        case 'WORKFLOW.md':
        case 'code.md':
        case 'review.md':
        case 'factory-board/SKILL.md':
        case 'factory-epic/SKILL.md':
        case 'factory-dispatch/SKILL.md':
            return 'invariant';
        case 'factory-triage/SKILL.md':
        case 'factory-plan/SKILL.md':
        case 'factory-build/SKILL.md':
        case 'factory-repro/SKILL.md':
        case 'factory-fix/SKILL.md':
        case 'factory-self-review/SKILL.md':
        case 'factory-review/SKILL.md':
        case 'overlay.md':
            return 'domain';
        default: {
            const neverPath = path;
            return neverPath;
        }
    }
}
function parseComponent(value, scope) {
    if (typeof value !== 'string' || !isComponentPath(value)) {
        throw new Error(`unknown component ${String(value)}. Expected one of ${COMPONENT_PATHS.join(', ')}.`);
    }
    const owner = componentScope(value);
    if (owner !== scope)
        throw new Error(`${value} belongs to the ${owner} scope, not ${scope}.`);
    return value;
}
function parseFiles(value, scope) {
    if (!Array.isArray(value) || value.length === 0 || value.length > 8)
        throw new Error('a proposal needs 1 to 8 files.');
    const seen = new Set();
    return value.map((item) => {
        if (!isRecord(item))
            throw new Error('each file needs a path and a body.');
        const path = parseComponent(item.path, scope);
        if (seen.has(path))
            throw new Error(`duplicate component ${path}.`);
        seen.add(path);
        if (typeof item.body !== 'string' || !item.body.trim())
            throw new Error(`${path} has an empty body.`);
        if (item.body.length > BODY_MAX)
            throw new Error(`${path} is longer than ${BODY_MAX} characters.`);
        return { path, body: item.body };
    });
}
function checkoutTarget(component) {
    switch (component) {
        case 'factory.md':
            return join('opencode-workflow', 'opencode', 'agent', 'factory.md');
        case 'WORKFLOW.md':
            return join('opencode-workflow', 'WORKFLOW.md');
        case 'code.md':
            return join('opencode-workflow', 'opencode', 'agent', 'code.md');
        case 'review.md':
            return join('opencode-workflow', 'opencode', 'agent', 'review.md');
        case 'factory-board/SKILL.md':
            return join('opencode-workflow', 'skills', 'factory-board', 'SKILL.md');
        case 'factory-epic/SKILL.md':
            return join('opencode-workflow', 'skills', 'factory-epic', 'SKILL.md');
        case 'factory-dispatch/SKILL.md':
            return join('opencode-workflow', 'skills', 'factory-dispatch', 'SKILL.md');
        case 'factory-triage/SKILL.md':
            return join('opencode-workflow', 'skills', 'factory-triage', 'SKILL.md');
        case 'factory-plan/SKILL.md':
            return join('opencode-workflow', 'skills', 'factory-plan', 'SKILL.md');
        case 'factory-build/SKILL.md':
            return join('opencode-workflow', 'skills', 'factory-build', 'SKILL.md');
        case 'factory-repro/SKILL.md':
            return join('opencode-workflow', 'skills', 'factory-repro', 'SKILL.md');
        case 'factory-fix/SKILL.md':
            return join('opencode-workflow', 'skills', 'factory-fix', 'SKILL.md');
        case 'factory-self-review/SKILL.md':
            return join('opencode-workflow', 'skills', 'factory-self-review', 'SKILL.md');
        case 'factory-review/SKILL.md':
            return join('opencode-workflow', 'skills', 'factory-review', 'SKILL.md');
        case 'overlay.md':
            return undefined;
        default: {
            const neverComponent = component;
            return neverComponent;
        }
    }
}
function factoryRoot(directory) {
    const root = resolve(directory, '.factory');
    const rootRelative = relative(resolve(directory), root);
    if (rootRelative.startsWith('..') || rootRelative === '')
        throw new Error('refusing to write outside the checkout.');
    // A committed `.factory` symlink could point anywhere; the library is written only into a real folder here.
    if (existsSync(root) && !lstatSync(root).isDirectory())
        throw new Error('refusing to use .factory: it is not a folder in the checkout (a symlink?).');
    return root;
}
function inside(root, target) {
    const resolved = resolve(target);
    const fromRoot = relative(root, resolved);
    if (fromRoot.startsWith('..') || resolve(root, fromRoot) !== resolved)
        throw new Error('refusing to write outside .factory.');
    return resolved;
}
function candidateDir(directory, id) {
    return inside(factoryRoot(directory), join(factoryRoot(directory), 'candidates', id));
}
function libraryDir(directory, domain) {
    return inside(factoryRoot(directory), join(factoryRoot(directory), 'library', domain));
}
function entryDir(directory, domain, id) {
    return inside(libraryDir(directory, domain), join(libraryDir(directory, domain), 'harnesses', id));
}
function readJson(path) {
    if (!existsSync(path))
        return undefined;
    const value = JSON.parse(readFileSync(path, 'utf8'));
    return value;
}
function hideFactoryDir(directory) {
    const output = tryGit(directory, ['rev-parse', '--git-path', 'info/exclude'], { timeout: 10000 });
    if (output === undefined)
        return;
    const exclude = output.trim();
    const path = exclude.startsWith('/') || /^[A-Za-z]:[\\/]/.test(exclude) ? exclude : join(directory, exclude);
    let current = '';
    try {
        current = existsSync(path) ? readFileSync(path, 'utf8') : '';
    }
    catch {
        return;
    }
    if (current.split(/\r?\n/).some((line) => line.trim() === '/.factory/'))
        return;
    const prefix = current.trim() ? `${current.replace(/\s*$/, '')}\n` : '';
    try {
        mkdirSync(dirname(path), { recursive: true });
        writeFileSync(path, `${prefix}# factory harness library\n/.factory/\n`);
    }
    catch {
        // A missing exclude list must not block the library write.
    }
}
function oneLine(value) {
    return value.replace(/\s+/g, ' ').slice(0, 160);
}
function writeExperience(directory, domain, id, experience, files, edits) {
    hideFactoryDir(directory);
    const dir = entryDir(directory, domain, id);
    mkdirSync(join(dir, 'harness'), { recursive: true });
    const flat = (value) => value.replace(/\s+/g, ' ');
    const lines = [`# ${id}`, '', `- Cue: ${flat(experience.cue)}`, `- Lesson: ${flat(experience.lesson)}`, `- Evidence: ${flat(experience.evidence)}`];
    if (experience.confidence)
        lines.push(`- Confidence: ${experience.confidence}`);
    if (edits.length) {
        lines.push('', '## What each edit did', '');
        for (const row of edits)
            lines.push(`- \`${row.component}\` (${row.verdict}): ${flat(row.change)} Observed: ${flat(row.observed)}`);
    }
    writeFileSync(join(dir, 'EXPERIENCE.md'), `${lines.join('\n')}\n`);
    writeJsonAtomic(join(dir, 'experience.json'), experience);
    writeJsonAtomic(join(dir, 'edits.json'), edits);
    for (const file of files) {
        const path = join(dir, 'harness', file.path);
        mkdirSync(dirname(path), { recursive: true });
        writeFileSync(path, file.body);
    }
    return rebuildIndex(directory, domain);
}
function rebuildIndex(directory, domain) {
    const dir = libraryDir(directory, domain);
    const names = libraryEntries(directory, domain);
    const reuse = readJsonLines(join(dir, 'reuse.jsonl'));
    const lines = [`# ${domain}`, ''];
    const suspended = [];
    for (const id of names) {
        const experience = readJson(join(entryDir(directory, domain, id), 'experience.json'));
        if (!experience)
            continue;
        const harness = join(entryDir(directory, domain, id), 'harness');
        const components = existsSync(harness)
            ? namesIn(harness)
            : [];
        // One use per task; a later record for the same task (adding its outcome) replaces the earlier one.
        const byTask = new Map();
        for (const record of reuse)
            if (record.entry === id)
                byTask.set(record.task, { ...byTask.get(record.task), ...record });
        const uses = [...byTask.values()];
        const count = (outcome) => uses.filter((record) => record.outcome === outcome).length;
        const helped = count('helped');
        const hurt = count('hurt');
        const noEffect = count('no-effect');
        const recorded = helped + hurt + noEffect;
        const isSuspended = recorded >= SUSPEND_MIN_OUTCOMES && hurt > 0 && hurt >= helped;
        if (isSuspended) {
            suspended.push(`- \`${id}\` (suspended): ${oneLine(experience.cue)}`, `  Reuse: ${uses.length} (helped ${helped}, hurt ${hurt}, no-effect ${noEffect}). It hurt at least as often as it helped, so it no longer loads.`, `  A later helped outcome resumes it. To retire it: factory library-forget ${domain} ${id} --reason "<why>"`);
            continue;
        }
        lines.push(`- \`${id}\`: ${oneLine(experience.cue)}`);
        lines.push(`  Lesson: ${oneLine(experience.lesson)}`);
        lines.push(`  Evidence: ${oneLine(experience.evidence)}`);
        if (experience.confidence)
            lines.push(`  Confidence: ${experience.confidence}`);
        if (components.length)
            lines.push(`  Components: ${components.join(', ')}`);
        if (uses.length) {
            lines.push(`  Reuse: ${uses.length} (helped ${helped}, hurt ${hurt}, no-effect ${noEffect})`);
            if (hurt > 0 && hurt >= helped)
                lines.push('  Caution: this entry hurt at least as often as it helped. Re-verify it before applying it.');
        }
    }
    if (lines.length === 2)
        lines.push(suspended.length ? 'No active entries.' : 'No entries.');
    if (suspended.length)
        lines.push('', SUSPENDED_HEADING, '', ...suspended);
    mkdirSync(dir, { recursive: true });
    writeFileSync(join(dir, 'INDEX.md'), `${lines.join('\n')}\n`);
    return names;
}
function namesIn(directory) {
    const found = [];
    const walk = (current, prefix) => {
        for (const name of readdirSync(current)) {
            const path = join(current, name);
            const rel = prefix ? `${prefix}/${name}` : name;
            if (statSync(path).isDirectory())
                walk(path, rel);
            else
                found.push(rel.split('\\').join('/'));
        }
    };
    walk(directory, '');
    return found.sort();
}
export function libraryEntries(directory, domain) {
    const root = join(libraryDir(directory, domain), 'harnesses');
    if (!existsSync(root))
        return [];
    return readdirSync(root)
        .filter((name) => statSync(join(root, name)).isDirectory() && existsSync(join(root, name, 'EXPERIENCE.md')))
        .sort();
}
/** The index agents load omits suspended entries. A person listing the library asks for them too. */
export function readLibraryIndex(directory, domainInput, options = {}) {
    const domain = parseDomain(domainInput);
    const index = join(libraryDir(directory, domain), 'INDEX.md');
    if (!existsSync(index))
        return `No harness library entries for ${domain}.`;
    const full = readFileSync(index, 'utf8');
    if (options.includeSuspended)
        return full.slice(0, INDEX_MAX);
    const at = full.indexOf(`\n${SUSPENDED_HEADING}\n`);
    return (at < 0 ? full : `${full.slice(0, at)}\n`).slice(0, INDEX_MAX);
}
/** Retire an entry: keep its files under .retired, log why, and drop it from the index. */
export function forgetEntry(directory, input, by) {
    if (!isRecord(input))
        throw new Error('forget input must be an object.');
    const domain = parseDomain(input.domain);
    const entry = parseId(input.entry);
    const reason = text(input.reason, 'reason');
    if (!libraryEntries(directory, domain).includes(entry))
        throw new Error(`no library entry ${entry} in ${domain}.`);
    const retired = inside(libraryDir(directory, domain), join(libraryDir(directory, domain), '.retired'));
    const target = join(retired, entry);
    if (existsSync(target))
        throw new Error(`${entry} was already retired in ${domain}.`);
    mkdirSync(retired, { recursive: true });
    renameSync(entryDir(directory, domain, entry), target);
    const flat = reason.replace(/\s+/g, ' ');
    appendFileSync(join(retired, 'RETIRED.md'), `- ${new Date().toISOString().slice(0, 10)} \`${entry}\` retired by ${by}: ${flat}\n`);
    rebuildIndex(directory, domain);
    return `Retired ${entry} from the ${domain} library. Its files are in .factory/library/${domain}/.retired/${entry}.`;
}
function loadProposal(directory, id) {
    const proposal = readJson(join(candidateDir(directory, id), 'proposal.json'));
    if (!proposal)
        throw new Error(`no proposal ${id}. Run factory harness-propose first.`);
    return proposal;
}
function loadProbes(directory, id) {
    return readJson(join(candidateDir(directory, id), 'probes.json')) ?? [];
}
export function proposeHarness(directory, input) {
    if (!isRecord(input))
        throw new Error('proposal input must be an object.');
    const id = parseId(input.id);
    const domain = parseDomain(input.domain);
    const scope = parseScope(input.scope);
    const index = parseIndex(input.index);
    const diagnosis = text(input.diagnosis, 'diagnosis');
    const files = parseFiles(input.files, scope);
    const dir = candidateDir(directory, id);
    const existing = readJson(join(dir, 'proposal.json'));
    if (existing && existing.domain !== domain)
        throw new Error(`proposal ${id} is already in domain ${existing.domain}.`);
    if (existing && existing.diagnosis !== diagnosis)
        throw new Error(`proposal ${id} already has a diagnosis. Keep it.`);
    const slots = (existing?.slots ?? []).filter((slot) => !(slot.scope === scope && slot.index === index));
    slots.push({ scope, index, files });
    const proposal = { id, domain, diagnosis: existing?.diagnosis ?? diagnosis, slots };
    mkdirSync(dir, { recursive: true });
    writeJsonAtomic(join(dir, 'proposal.json'), proposal);
    hideFactoryDir(directory);
    return `Recorded ${scope} proposal ${index} for ${id} (${files.map((file) => file.path).join(', ')}).`;
}
export function recordProbe(directory, input) {
    if (!isRecord(input))
        throw new Error('probe input must be an object.');
    const id = parseId(input.id);
    const scope = parseScope(input.scope);
    const index = parseIndex(input.index);
    const proposal = loadProposal(directory, id);
    if (!proposal.slots.some((slot) => slot.scope === scope && slot.index === index)) {
        throw new Error(`no ${scope} proposal ${index} on ${id}.`);
    }
    const command = text(input.command, 'command');
    const expected = text(input.expected, 'expected');
    const observed = text(input.observed, 'observed');
    const changed = expected !== observed;
    if (input.changed !== undefined && input.changed !== changed && input.changed !== String(changed)) {
        throw new Error('changed must match whether expected and observed differ.');
    }
    const delivered = parseBoolean(input.delivered, 'delivered') ?? true;
    const probes = loadProbes(directory, id).filter((probe) => !(probe.scope === scope && probe.index === index));
    probes.push({ scope, index, command, expected, observed, changed, delivered });
    writeJsonAtomic(join(candidateDir(directory, id), 'probes.json'), probes);
    if (!delivered)
        return `Probe ${scope}:${index} on ${id} produced no outcome. That slot cannot be kept.`;
    return changed
        ? `Probe ${scope}:${index} on ${id} changed the observed behavior.`
        : `Probe ${scope}:${index} on ${id} left the observed behavior unchanged.`;
}
function parseKeep(value) {
    if (value === 'base')
        return 'base';
    if (typeof value === 'string') {
        if (value.trim() === 'base')
            return 'base';
        return value.split(',').filter(Boolean).map((part) => {
            const [scope, index] = part.split(':');
            return { scope: parseScope(scope), index: parseIndex(index) };
        });
    }
    if (!Array.isArray(value) || value.length === 0)
        throw new Error('keep must be "base" or a list of {scope, index}.');
    return value.map((item) => {
        if (!isRecord(item))
            throw new Error('each keep entry needs scope and index.');
        return { scope: parseScope(item.scope), index: parseIndex(item.index) };
    });
}
/** Check probes and write a pending compose. Nothing is adopted until `applyStaged`. */
export function stageCompose(directory, input) {
    if (!isRecord(input))
        throw new Error('compose input must be an object.');
    const id = parseId(input.id);
    const proposal = loadProposal(directory, id);
    const decision = parseKeep(input.keep ?? input.decision);
    if (decision === 'base') {
        const staged = { id, domain: proposal.domain, decision: 'base', keep: [], files: [] };
        writeJsonAtomic(join(candidateDir(directory, id), 'pending.json'), staged);
        return staged;
    }
    if (decision.length === 0)
        throw new Error('an adoption needs at least one probed slot, or keep "base".');
    const seen = new Set();
    const files = [];
    const probes = loadProbes(directory, id);
    for (const keep of decision) {
        const key = `${keep.scope}:${keep.index}`;
        if (seen.has(key))
            throw new Error(`duplicate keep ${key}.`);
        seen.add(key);
        const slot = proposal.slots.find((item) => item.scope === keep.scope && item.index === keep.index);
        if (!slot)
            throw new Error(`no ${key} proposal to keep.`);
        const probe = probes.find((item) => item.scope === keep.scope && item.index === keep.index);
        if (!probe?.changed)
            throw new Error(`${key} has no probe whose observed behavior differs from expected.`);
        if (probe.delivered === false)
            throw new Error(`${key}'s probe produced no outcome. An edit whose run delivered nothing is unsafe to keep.`);
        for (const file of slot.files) {
            if (files.some((existing) => existing.path === file.path))
                throw new Error(`two kept slots both edit ${file.path}.`);
            files.push(file);
        }
    }
    const edits = parseEdits(input.edits);
    const proposed = new Set(proposal.slots.flatMap((slot) => slot.files.map((file) => file.path)));
    const stray = edits.find((row) => !proposed.has(row.component));
    if (stray)
        throw new Error(`edit row ${stray.component} is not in any proposal on ${id}.`);
    checkEdits(edits, files, true);
    const staged = {
        id,
        domain: proposal.domain,
        decision: 'adopt',
        keep: decision,
        experience: parseExperience(input),
        edits,
        files,
    };
    writeJsonAtomic(join(candidateDir(directory, id), 'pending.json'), staged);
    return staged;
}
function applyFiles(directory, files) {
    const written = [];
    for (const file of files) {
        const target = checkoutTarget(file.path);
        if (!target)
            continue;
        const path = join(directory, target);
        if (!existsSync(path))
            continue;
        writeFileSync(path, file.body);
        written.push(target.split('\\').join('/'));
    }
    return written;
}
/** Adopt a staged compose: library entry when the decision is adopt, and source files that already exist. */
export function applyStaged(directory, idInput) {
    const id = parseId(idInput);
    const pendingPath = join(candidateDir(directory, id), 'pending.json');
    const staged = readJson(pendingPath);
    if (!staged || staged.id !== id)
        throw new Error(`no pending compose for ${id}.`);
    if (staged.decision === 'base') {
        writeJsonAtomic(join(candidateDir(directory, id), 'applied.json'), { decision: 'base' });
        unlinkSync(pendingPath);
        return `Kept the base instructions for ${id}. Nothing was added to the library.`;
    }
    if (!staged.experience)
        throw new Error(`pending compose ${id} is missing cue, lesson, and evidence.`);
    writeExperience(directory, staged.domain, id, staged.experience, staged.files, staged.edits ?? []);
    const written = applyFiles(directory, staged.files);
    writeJsonAtomic(join(candidateDir(directory, id), 'applied.json'), { decision: 'adopt', written });
    unlinkSync(pendingPath);
    const applied = written.length ? ` Updated ${written.join(', ')}.` : ' Stored in the library only. This checkout has no matching factory source to overwrite.';
    return `Adopted ${id} into the ${staged.domain} library.${applied} The next task still starts from the base instructions.`;
}
/** Store a lesson from a verified before/after contrast. Invariant files go through propose, probe, and compose. */
export function stageLesson(directory, input) {
    if (!isRecord(input))
        throw new Error('lesson input must be an object.');
    const id = parseId(input.id);
    const domain = parseDomain(input.domain);
    const expected = text(input.expected, 'expected');
    const observed = text(input.observed, 'observed');
    if (expected === observed)
        throw new Error('no behavior contrast: expected and observed are the same, so nothing is stored.');
    const files = input.files === undefined ? [] : parseFiles(input.files, 'domain');
    const edits = parseEdits(input.edits);
    const stray = edits.find((row) => !files.some((file) => file.path === row.component));
    if (stray)
        throw new Error(`edit row ${stray.component} is not one of this lesson's files.`);
    checkEdits(edits, files, false);
    const staged = { id, domain, decision: 'adopt', keep: [], experience: parseExperience(input), edits, files };
    mkdirSync(candidateDir(directory, id), { recursive: true });
    writeJsonAtomic(join(candidateDir(directory, id), 'pending.json'), staged);
    hideFactoryDir(directory);
    return staged;
}
export function recordReuse(directory, input) {
    if (!isRecord(input))
        throw new Error('reuse input must be an object.');
    const domain = parseDomain(input.domain);
    const task = parseId(input.task);
    const entry = parseId(input.entry);
    if (!libraryEntries(directory, domain).includes(entry))
        throw new Error(`no library entry ${entry} in ${domain}.`);
    const note = text(input.note, 'note');
    const outcome = parseOutcome(input.outcome);
    const record = { at: new Date().toISOString(), domain, task, entry, note };
    if (outcome)
        record.outcome = outcome;
    appendJsonLine(join(libraryDir(directory, domain), 'reuse.jsonl'), record);
    rebuildIndex(directory, domain);
    return outcome
        ? `Recorded reuse of ${entry} on ${task} in ${domain}: ${outcome}.`
        : `Recorded reuse of ${entry} on ${task} in ${domain}. Record the outcome once the task is verified.`;
}
