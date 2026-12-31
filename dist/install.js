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
const SKIP_COPY_DIRS = new Set(['node_modules']);
const SKIP_COPY_FILES = new Set(['.DS_Store', 'Thumbs.db']);
function copyDirectory(source, target, install, safeDirectory) {
    if (!existsSync(source) || !statSync(source).isDirectory())
        return;
    safeDirectory(target);
    for (const entry of readdirSync(source, { withFileTypes: true })) {
        if (SKIP_COPY_FILES.has(entry.name))
            continue;
        const from = join(source, entry.name);
        const to = join(target, entry.name);
        if (entry.isDirectory()) {
            if (SKIP_COPY_DIRS.has(entry.name))
                continue;
            copyDirectory(from, to, install, safeDirectory);
        }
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
function byName(left, right) {
    if (left.name < right.name)
        return -1;
    if (left.name > right.name)
        return 1;
    return 0;
}
const MANIFEST_PATH = '.opencode-factory-assets.json';
const STAMP_PATH = '.opencode-factory-stamp.json';
function bundleVersion(root) {
    try {
        const parsed = JSON.parse(readFileSync(join(root, 'package.json'), 'utf8'));
        if (isObject(parsed) && typeof parsed.version === 'string')
            return parsed.version;
    }
    catch {
        // A test bundle has no package.json. The file fingerprint still changes when its files do.
    }
    return '';
}
// Path, size, and mtime of the files an install would copy. Skips node_modules so a warm load does not read them.
function sourceFingerprint(root, plugins) {
    const lines = [];
    const visit = (directory, prefix) => {
        if (!existsSync(directory))
            return;
        const info = lstatSync(directory);
        if (!info.isDirectory())
            return;
        const entries = readdirSync(directory, { withFileTypes: true }).sort(byName);
        for (const entry of entries) {
            if (SKIP_COPY_FILES.has(entry.name) || entry.isSymbolicLink())
                continue;
            const path = join(directory, entry.name);
            if (entry.isDirectory()) {
                if (SKIP_COPY_DIRS.has(entry.name))
                    continue;
                visit(path, `${prefix}${entry.name}/`);
            }
            else if (entry.isFile()) {
                const file = statSync(path);
                lines.push(`${prefix}${entry.name}\t${file.size}\t${Math.round(file.mtimeMs)}`);
            }
        }
    };
    for (const name of plugins) {
        const pluginRoot = join(root, name);
        visit(join(pluginRoot, 'skills'), `${name}/skills/`);
        visit(join(pluginRoot, 'opencode', 'agent'), `${name}/opencode/agent/`);
        visit(join(pluginRoot, 'opencode', 'command'), `${name}/opencode/command/`);
        const workflow = join(pluginRoot, 'WORKFLOW.md');
        if (existsSync(workflow) && lstatSync(workflow).isFile()) {
            const file = statSync(workflow);
            lines.push(`${name}/WORKFLOW.md\t${file.size}\t${Math.round(file.mtimeMs)}`);
        }
    }
    return sha256(Buffer.from(lines.join('\n')));
}
function readManifest(path) {
    if (!existsSync(path))
        return {};
    if (!lstatSync(path).isFile())
        throw new Error('Unsafe installer manifest');
    const loaded = readJson(path);
    if (!isObject(loaded) || Array.isArray(loaded))
        throw new Error('Invalid installer asset manifest');
    const manifest = {};
    for (const [key, digest] of Object.entries(loaded)) {
        if (typeof digest !== 'string')
            throw new Error('Invalid installer asset manifest');
        manifest[key] = digest;
    }
    return manifest;
}
function readStamp(path) {
    if (!existsSync(path))
        return undefined;
    try {
        const parsed = JSON.parse(readFileSync(path, 'utf8'));
        if (!isObject(parsed) || typeof parsed.version !== 'string' || typeof parsed.fingerprint !== 'string' || typeof parsed.configure !== 'boolean' || typeof parsed.reconcile !== 'boolean')
            return undefined;
        if (!Array.isArray(parsed.plugins))
            return undefined;
        const plugins = [];
        for (const name of parsed.plugins) {
            if (typeof name !== 'string')
                return undefined;
            plugins.push(name);
        }
        return { version: parsed.version, plugins, configure: parsed.configure, reconcile: parsed.reconcile, fingerprint: parsed.fingerprint };
    }
    catch {
        return undefined;
    }
}
// A manifest key the installer may read or delete. Undefined when the key could escape the destination.
function assetTarget(destination, key) {
    const parts = key.split('/');
    const top = parts[0] ?? '';
    const allowed = (top === 'WORKFLOW.md' && parts.length === 1) || (['agents', 'skills', 'commands'].includes(top) && parts.length > 1);
    if (/[\\:]/.test(key) || parts.some((part) => !part || part === '.' || part === '..') || !allowed)
        return undefined;
    return join(destination, ...parts);
}
function ownedFilesPresent(destination, manifest) {
    for (const key of Object.keys(manifest)) {
        if (key.split('/').includes('node_modules'))
            return false;
        const target = assetTarget(destination, key);
        if (!target)
            return false;
        try {
            if (!lstatSync(target).isFile())
                return false;
        }
        catch (error) {
            if (errorCode(error) === 'ENOENT')
                return false;
            throw error;
        }
    }
    return true;
}
function forgetNodeModules(destination, manifest, safeDirectory) {
    for (const [key, digest] of Object.entries(manifest)) {
        if (!key.split('/').includes('node_modules'))
            continue;
        const target = assetTarget(destination, key);
        if (target) {
            safeDirectory(dirname(target));
            try {
                if (lstatSync(target).isFile() && sha256(readFileSync(target)) === digest)
                    rmSync(target);
            }
            catch (error) {
                if (errorCode(error) !== 'ENOENT')
                    throw error;
            }
        }
        delete manifest[key];
    }
}
function copyModelsExample(root, plugins, destination) {
    if (!samePath(destination, globalConfigDir()))
        return;
    for (const name of plugins) {
        const modelsExample = join(root, name, 'models.conf.example');
        const modelsDest = join(homedir(), '.pstack', 'models.conf');
        if (existsSync(modelsExample) && !existsSync(modelsDest)) {
            mkdirSync(dirname(modelsDest), { recursive: true });
            copyFileSync(modelsExample, modelsDest);
        }
    }
}
// Manifest keys of every file any bundle ships, whether or not this load selects it.
function shippedAssets(root, destination) {
    const keys = new Set();
    const add = (_source, target) => keys.add(relative(destination, target).split(sep).join('/'));
    for (const name of DEFAULT_PLUGINS) {
        const pluginRoot = join(root, name);
        copyDirectory(join(pluginRoot, 'skills'), join(destination, 'skills'), add, () => { });
        copyDirectory(join(pluginRoot, 'opencode', 'agent'), join(destination, 'agents'), add, () => { });
        copyDirectory(join(pluginRoot, 'opencode', 'command'), join(destination, 'commands'), add, () => { });
        const workflow = join(pluginRoot, 'WORKFLOW.md');
        if (existsSync(workflow))
            add(workflow, join(destination, 'WORKFLOW.md'));
    }
    return keys;
}
// Copies the bundled skills, agents, and commands into an OpenCode config directory. A file the user edited
// since the last install is left alone: the manifest records the hash of every file this installer wrote.
// A later load with the same bundle returns after statting those files. node_modules is never copied.
export function installPlugins(options = {}) {
    const root = options.root ?? packageRoot();
    const plugins = options.plugins?.length ? options.plugins : DEFAULT_PLUGINS;
    const destination = options.destination ?? resolveDestination(options.directory ?? process.cwd(), options);
    const configure = options.configure !== false;
    const reconcile = options.reconcile === true;
    for (const name of plugins) {
        if (!DEFAULT_PLUGINS.includes(name))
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
    const manifestPath = join(destination, MANIFEST_PATH);
    const stampPath = join(destination, STAMP_PATH);
    const fingerprint = sourceFingerprint(root, plugins);
    const version = bundleVersion(root);
    const stamp = readStamp(stampPath);
    const sameStamp = stamp?.version === version && stamp.fingerprint === fingerprint && stamp.configure === configure && stamp.reconcile === reconcile && JSON.stringify(stamp.plugins) === JSON.stringify(plugins);
    if (sameStamp && existsSync(manifestPath) && ownedFilesPresent(destination, readManifest(manifestPath))) {
        if (configure) {
            for (const name of plugins) {
                const template = join(root, name, 'opencode.json.template');
                if (existsSync(template))
                    mergeJsonFile(template, configFilePath(destination));
            }
        }
        copyModelsExample(root, plugins, destination);
        return { destination, plugins };
    }
    const lock = join(destination, '.opencode-factory-install.lock');
    acquireInstallLock(lock, options.staleLockMs ?? STALE_LOCK_MS);
    try {
        const manifest = readManifest(manifestPath);
        const initialManifest = JSON.stringify(manifest);
        const install = (source, target) => {
            const key = relative(destination, target).split(sep).join('/');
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
                if (configure && existsSync(template))
                    mergeJsonFile(template, configFilePath(destination));
            }
            copyModelsExample(root, plugins, destination);
            forgetNodeModules(destination, manifest, safeDirectory);
            if (reconcile) {
                // Only files that no bundle ships any more. Projects with other `plugins` options share this directory.
                const shipped = shippedAssets(root, destination);
                for (const [key, digest] of Object.entries(manifest)) {
                    if (shipped.has(key))
                        continue;
                    const target = assetTarget(destination, key);
                    if (!target)
                        throw new Error('Invalid installer asset path');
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
        const recorded = { version, plugins, configure, reconcile, fingerprint };
        const stampFile = join(lock, 'stamp.json');
        writeFileSync(stampFile, `${JSON.stringify(recorded)}\n`);
        renameSync(stampFile, stampPath);
    }
    finally {
        rmSync(lock, { recursive: true, force: true });
    }
    return { destination, plugins };
}
export function loadWorkflowTemplate(root = packageRoot()) {
    return readJson(join(root, 'opencode-workflow', 'opencode.json.template'));
}
