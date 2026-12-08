import { createHash } from 'node:crypto';
import { copyFileSync, existsSync, lstatSync, mkdirSync, readdirSync, readFileSync, renameSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { homedir } from 'node:os';
import { dirname, join, relative, resolve, sep } from 'node:path';
import { fileURLToPath } from 'node:url';
import { parse as parseJsoncText, printParseErrorCode, visit } from 'jsonc-parser';
import { errorCode } from './core/types.js';
export const PLUGIN_PACKAGE_NAME = 'opencode-factory';
export const PLUGIN_SPECIFIERS = [PLUGIN_PACKAGE_NAME, 'opencode-pstack', 'github:tuanpep/opencode-pstack'];
export const DEFAULT_PLUGINS = ['pstack', 'thermos', 'opencode-workflow'];
export const ALL_PLUGINS = [...DEFAULT_PLUGINS];
// This module sits at <root>/src in a checkout and <root>/dist in a build; assets live at <root>.
export function packageRoot() {
    return dirname(dirname(fileURLToPath(import.meta.url)));
}
export function samePath(left, right) {
    const normalizePath = (value) => {
        const resolved = resolve(value);
        return process.platform === 'win32' ? resolved.toLowerCase() : resolved;
    };
    return normalizePath(left) === normalizePath(right);
}
export function globalConfigDir() {
    const fromEnv = process.env.OPENCODE_CONFIG_DIR?.trim();
    if (fromEnv)
        return resolve(fromEnv);
    const xdg = process.env.XDG_CONFIG_HOME?.trim();
    if (xdg)
        return join(xdg, 'opencode');
    const fallback = join(homedir(), '.config', 'opencode');
    const defaults = [fallback];
    if (process.platform === 'win32' && process.env.APPDATA)
        defaults.push(join(process.env.APPDATA, 'opencode'));
    if (process.platform === 'darwin')
        defaults.push(join(homedir(), 'Library', 'Application Support', 'opencode'));
    const existing = defaults.find((dir) => ['opencode.json', 'opencode.jsonc', 'agents', 'skills', 'commands'].some((name) => existsSync(join(dir, name))));
    return existing ?? fallback;
}
const isObject = (value) => Boolean(value) && typeof value === 'object';
// Adds template settings the user has not set. Agents merge one level deep, and permission rules are appended.
export function mergeConfig(dest, template) {
    const out = { ...dest };
    for (const [key, value] of Object.entries(template)) {
        if (key === 'agents') {
            const agents = { ...(isObject(dest.agents) ? dest.agents : {}) };
            if (isObject(value)) {
                for (const [agentId, templateAgent] of Object.entries(value)) {
                    const existing = agents[agentId];
                    if (isObject(existing) && isObject(templateAgent)) {
                        const merged = { ...templateAgent, ...existing };
                        if (Array.isArray(templateAgent.permissions)) {
                            const permissions = Array.isArray(existing.permissions) ? [...existing.permissions] : [];
                            for (const rule of templateAgent.permissions) {
                                if (!permissions.some((item) => JSON.stringify(item) === JSON.stringify(rule)))
                                    permissions.push(rule);
                            }
                            merged.permissions = permissions;
                        }
                        agents[agentId] = merged;
                    }
                    else {
                        agents[agentId] = templateAgent;
                    }
                }
            }
            out.agents = agents;
            continue;
        }
        if (!(key in out))
            out[key] = value;
    }
    return out;
}
function copyDirectory(source, target, install, safeDirectory) {
    if (!existsSync(source) || !statSync(source).isDirectory())
        return;
    safeDirectory(target);
    for (const entry of readdirSync(source, { withFileTypes: true })) {
        if (entry.name === '.DS_Store' || entry.name === 'Thumbs.db')
            continue;
        const from = join(source, entry.name);
        const to = join(target, entry.name);
        if (entry.isDirectory())
            copyDirectory(from, to, install, safeDirectory);
        else if (entry.isFile())
            install(from, to);
    }
}
/**
 * Parses JSON with comments and trailing commas, as OpenCode reads opencode.jsonc. Reports whether any comment
 * was present, since rewriting the file would drop it. Throws SyntaxError on malformed input.
 */
export function parseJsonc(text) {
    const errors = [];
    const value = parseJsoncText(text, errors, { allowTrailingComma: true, disallowComments: false, allowEmptyContent: false });
    const first = errors[0];
    if (first)
        throw new SyntaxError(`Invalid JSONC: ${printParseErrorCode(first.error)} at offset ${first.offset}`);
    let comments = false;
    visit(text, { onComment: () => { comments = true; } });
    return { value, comments };
}
function readJson(path) {
    return parseJsonc(readFileSync(path, 'utf8')).value;
}
function configFilePath(destination) {
    const json = join(destination, 'opencode.json');
    const jsonc = join(destination, 'opencode.jsonc');
    if (existsSync(json))
        return json;
    if (existsSync(jsonc))
        return jsonc;
    return json;
}
function configMentionsPlugin(text) {
    return PLUGIN_SPECIFIERS.some((specifier) => text.includes(specifier));
}
function findGitRoot(directory) {
    let current = directory;
    while (true) {
        if (existsSync(join(current, '.git')))
            return current;
        const parent = dirname(current);
        if (parent === current)
            return directory;
        current = parent;
    }
}
export function resolveDestination(directory, options = {}) {
    if (options.destination)
        return options.destination;
    if (options.scope === 'project')
        return join(directory, '.opencode');
    if (options.scope === 'global')
        return globalConfigDir();
    const gitRoot = findGitRoot(directory);
    const roots = gitRoot === directory ? [directory] : [directory, gitRoot];
    for (const root of roots) {
        for (const name of ['opencode.json', 'opencode.jsonc', join('.opencode', 'opencode.json'), join('.opencode', 'opencode.jsonc')]) {
            const path = join(root, name);
            if (existsSync(path) && configMentionsPlugin(readFileSync(path, 'utf8')))
                return join(root, '.opencode');
        }
    }
    return globalConfigDir();
}
function mergeJsonFile(templatePath, destPath) {
    const template = readJson(templatePath);
    if (!isObject(template))
        throw new Error(`${templatePath} must be a JSON object.`);
    mkdirSync(dirname(destPath), { recursive: true });
    let dest = {};
    let comments = false;
    if (existsSync(destPath)) {
        const parsed = parseJsonc(readFileSync(destPath, 'utf8'));
        comments = parsed.comments;
        if (isObject(parsed.value))
            dest = parsed.value;
    }
    const merged = mergeConfig(dest, template);
    if (JSON.stringify(merged) === JSON.stringify(dest))
        return;
    if (comments) {
        throw new Error(`${destPath} has comments that rewriting would delete. Merge these settings by hand, or rerun with configure: false: ${JSON.stringify(template)}`);
    }
    writeFileSync(destPath, `${JSON.stringify(merged, null, 2)}\n`, 'utf8');
}
// An install copies a few hundred small files; a lock older than this was left by a killed process.
const STALE_LOCK_MS = 2 * 60 * 1000;
function acquireInstallLock(lock, staleLockMs) {
    try {
        mkdirSync(lock);
        return;
    }
    catch (error) {
        if (errorCode(error) !== 'EEXIST')
            throw error;
    }
    let age;
    try {
        age = Date.now() - lstatSync(lock).mtimeMs;
    }
    catch (error) {
        if (errorCode(error) !== 'ENOENT')
            throw error;
        age = Infinity;
    }
    if (age < staleLockMs)
        throw new Error(`Installer lock exists: ${lock}; retry after the other installer finishes`);
    rmSync(lock, { recursive: true, force: true });
    try {
        mkdirSync(lock);
    }
    catch (error) {
        if (errorCode(error) === 'EEXIST')
            throw new Error(`Installer lock exists: ${lock}; retry after the other installer finishes`);
        throw error;
    }
}
const sha256 = (content) => createHash('sha256').update(content).digest('hex');
// Copies the bundled skills, agents, and commands into an OpenCode config directory. A file the user edited
// since the last install is left alone: the manifest records the hash of every file this installer wrote.
export function installPlugins(options = {}) {
    const root = options.root ?? packageRoot();
    const plugins = options.plugins?.length ? options.plugins : DEFAULT_PLUGINS;
    const destination = options.destination ?? resolveDestination(options.directory ?? process.cwd(), options);
    for (const name of plugins) {
        if (!ALL_PLUGINS.includes(name))
            throw new Error(`Unknown plugin: ${name}`);
        if (!existsSync(join(root, name)))
            throw new Error(`Unknown plugin directory: ${name}`);
    }
    mkdirSync(destination, { recursive: true });
    if (!lstatSync(destination).isDirectory())
        throw new Error(`Unsafe installer destination: ${destination}`);
    const safeDirectory = (directory) => {
        const parts = relative(destination, directory).split(sep).filter(Boolean);
        let current = destination;
        for (const part of parts) {
            if (part === '..')
                throw new Error('Unsafe installer path');
            current = join(current, part);
            try {
                mkdirSync(current);
            }
            catch (error) {
                if (errorCode(error) !== 'EEXIST')
                    throw error;
            }
            if (!lstatSync(current).isDirectory())
                throw new Error(`Unsafe installer directory: ${current}`);
        }
    };
    const lock = join(destination, '.opencode-factory-install.lock');
    acquireInstallLock(lock, options.staleLockMs ?? STALE_LOCK_MS);
    try {
        const manifestPath = join(destination, '.opencode-factory-assets.json');
        if (existsSync(manifestPath) && !lstatSync(manifestPath).isFile())
            throw new Error('Unsafe installer manifest');
        const loaded = existsSync(manifestPath) ? readJson(manifestPath) : {};
        if (!isObject(loaded) || Array.isArray(loaded))
            throw new Error('Invalid installer asset manifest');
        const manifest = loaded;
        const desired = new Set();
        const initialManifest = JSON.stringify(manifest);
        const install = (source, target) => {
            const key = relative(destination, target).split(sep).join('/');
            desired.add(key);
            const content = readFileSync(source);
            if (!existsSync(target)) {
                try {
                    writeFileSync(target, content, { flag: 'wx' });
                    manifest[key] = sha256(content);
                }
                catch (error) {
                    if (errorCode(error) !== 'EEXIST')
                        throw error;
                }
            }
            else if (Object.hasOwn(manifest, key) && lstatSync(target).isFile()) {
                const current = readFileSync(target);
                if (sha256(current) === manifest[key]) {
                    if (!current.equals(content)) {
                        const temporary = join(lock, 'asset');
                        writeFileSync(temporary, content);
                        renameSync(temporary, target);
                    }
                    manifest[key] = sha256(content);
                }
            }
        };
        try {
            for (const name of plugins) {
                const pluginRoot = join(root, name);
                copyDirectory(join(pluginRoot, 'skills'), join(destination, 'skills'), install, safeDirectory);
                copyDirectory(join(pluginRoot, 'opencode', 'agent'), join(destination, 'agents'), install, safeDirectory);
                copyDirectory(join(pluginRoot, 'opencode', 'command'), join(destination, 'commands'), install, safeDirectory);
                const workflow = join(pluginRoot, 'WORKFLOW.md');
                if (existsSync(workflow))
                    install(workflow, join(destination, 'WORKFLOW.md'));
                const template = join(pluginRoot, 'opencode.json.template');
                if (options.configure !== false && existsSync(template))
                    mergeJsonFile(template, configFilePath(destination));
                const modelsExample = join(pluginRoot, 'models.conf.example');
                const modelsDest = join(homedir(), '.pstack', 'models.conf');
                if (samePath(destination, globalConfigDir()) && existsSync(modelsExample) && !existsSync(modelsDest)) {
                    mkdirSync(dirname(modelsDest), { recursive: true });
                    copyFileSync(modelsExample, modelsDest);
                }
            }
            if (options.reconcile === true) {
                for (const [key, digest] of Object.entries(manifest)) {
                    if (desired.has(key))
                        continue;
                    const parts = key.split('/');
                    const top = parts[0] ?? '';
                    const allowed = (top === 'WORKFLOW.md' && parts.length === 1) || (['agents', 'skills', 'commands'].includes(top) && parts.length > 1);
                    if (/[\\:]/.test(key) || parts.some((part) => !part || part === '.' || part === '..') || !allowed)
                        throw new Error('Invalid installer asset path');
                    const target = join(destination, ...parts);
                    safeDirectory(dirname(target));
                    if (existsSync(target) && lstatSync(target).isFile() && sha256(readFileSync(target)) === digest)
                        rmSync(target);
                    delete manifest[key];
                }
            }
        }
        finally {
            if (JSON.stringify(manifest) !== initialManifest) {
                const temporary = join(lock, 'manifest.json');
                writeFileSync(temporary, `${JSON.stringify(manifest, null, 2)}\n`);
                renameSync(temporary, manifestPath);
            }
        }
    }
    finally {
        rmSync(lock, { recursive: true, force: true });
    }
    return { destination, plugins };
}
export function loadWorkflowTemplate(root = packageRoot()) {
    return readJson(join(root, 'opencode-workflow', 'opencode.json.template'));
}
