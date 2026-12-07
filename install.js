import { copyFileSync, existsSync, lstatSync, mkdirSync, readdirSync, readFileSync, renameSync, rmSync, statSync, writeFileSync } from 'node:fs'
import { createHash } from 'node:crypto'
import { homedir } from 'node:os'
import { dirname, join, relative, resolve, sep } from 'node:path'
import { fileURLToPath } from 'node:url'

export const PLUGIN_PACKAGE_NAME = 'opencode-factory'
export const PLUGIN_SPECIFIERS = [
  PLUGIN_PACKAGE_NAME,
  'opencode-pstack',
  'github:tuanpep/opencode-pstack',
]
export const DEFAULT_PLUGINS = ['pstack', 'thermos', 'opencode-workflow']
export const ALL_PLUGINS = [...DEFAULT_PLUGINS]

export function packageRoot() {
  return dirname(fileURLToPath(import.meta.url))
}

export function samePath(left, right) {
  const normalizePath = (value) => {
    const resolved = resolve(value)
    return process.platform === 'win32' ? resolved.toLowerCase() : resolved
  }
  return normalizePath(left) === normalizePath(right)
}

export function xdgConfigHome() {
  const fromEnv = process.env.XDG_CONFIG_HOME?.trim()
  if (fromEnv) {
    return fromEnv
  }
  return join(homedir(), '.config')
}

export function globalConfigDir() {
  const fromEnv = process.env.OPENCODE_CONFIG_DIR?.trim()
  if (fromEnv) {
    return resolve(fromEnv)
  }

  if (process.env.XDG_CONFIG_HOME?.trim()) {
    return join(process.env.XDG_CONFIG_HOME.trim(), 'opencode')
  }

  const defaults = [join(homedir(), '.config', 'opencode')]
  if (process.platform === 'win32' && process.env.APPDATA) {
    defaults.push(join(process.env.APPDATA, 'opencode'))
  }
  if (process.platform === 'darwin') {
    defaults.push(join(homedir(), 'Library', 'Application Support', 'opencode'))
  }

  const existing = defaults.find((dir) =>
    ['opencode.json', 'opencode.jsonc', 'agents', 'skills', 'commands'].some((name) => existsSync(join(dir, name))),
  )
  return existing ?? defaults[0]
}

export function mergeConfig(dest, template) {
  const out = { ...dest }
  for (const [key, value] of Object.entries(template)) {
    if (key === 'agents') {
      const agents = { ...(dest.agents && typeof dest.agents === 'object' ? dest.agents : {}) }
      if (value && typeof value === 'object') {
        for (const [agentId, templateAgent] of Object.entries(value)) {
          const existing = agents[agentId]
          if (existing && typeof existing === 'object' && templateAgent && typeof templateAgent === 'object') {
            const merged = { ...templateAgent, ...existing }
            if (Array.isArray(templateAgent.permissions)) {
              const current = Array.isArray(existing.permissions) ? existing.permissions : []
              merged.permissions = [...current]
              for (const rule of templateAgent.permissions) {
                if (!merged.permissions.some((item) => JSON.stringify(item) === JSON.stringify(rule))) {
                  merged.permissions.push(rule)
                }
              }
            }
            agents[agentId] = merged
          } else {
            agents[agentId] = templateAgent
          }
        }
      }
      out.agents = agents
      continue
    }
    if (!(key in out)) out[key] = value
  }
  return out
}

function copyDirectory(source, target, install, safeDirectory) {
  if (!existsSync(source) || !statSync(source).isDirectory()) {
    return
  }
  safeDirectory(target)
  for (const entry of readdirSync(source, { withFileTypes: true })) {
    if (entry.name === '.DS_Store' || entry.name === 'Thumbs.db') {
      continue
    }
    const from = join(source, entry.name)
    const to = join(target, entry.name)
    if (entry.isDirectory()) {
      copyDirectory(from, to, install, safeDirectory)
    } else if (entry.isFile()) {
      install(from, to)
    }
  }
}

function parseJsonLike(text) {
  try {
    return JSON.parse(text)
  } catch {
    const stripped = text.replace(/\/\*[\s\S]*?\*\//g, '').replace(/^\s*\/\/.*$/gm, '').replace(/,\s*([}\]])/g, '$1')
    return JSON.parse(stripped)
  }
}

function readJson(path) {
  return parseJsonLike(readFileSync(path, 'utf8'))
}

function configFilePath(destination) {
  const json = join(destination, 'opencode.json')
  const jsonc = join(destination, 'opencode.jsonc')
  if (existsSync(json)) {
    return json
  }
  if (existsSync(jsonc)) {
    return jsonc
  }
  return json
}

function configMentionsPlugin(text) {
  return PLUGIN_SPECIFIERS.some((specifier) => text.includes(specifier))
}

function findGitRoot(directory) {
  let current = directory
  while (true) {
    if (existsSync(join(current, '.git'))) {
      return current
    }
    const parent = dirname(current)
    if (parent === current) {
      return directory
    }
    current = parent
  }
}

export function resolveDestination(directory, options = {}) {
  if (options.destination) {
    return options.destination
  }
  if (options.scope === 'project') {
    return join(directory, '.opencode')
  }
  if (options.scope === 'global') {
    return globalConfigDir()
  }

  const gitRoot = findGitRoot(directory)
  const roots = gitRoot === directory ? [directory] : [directory, gitRoot]

  for (const root of roots) {
    for (const name of ['opencode.json', 'opencode.jsonc', join('.opencode', 'opencode.json'), join('.opencode', 'opencode.jsonc')]) {
      const path = join(root, name)
      if (existsSync(path) && configMentionsPlugin(readFileSync(path, 'utf8'))) {
        return join(root, '.opencode')
      }
    }
  }

  return globalConfigDir()
}

function mergeJsonFile(templatePath, destPath) {
  const template = readJson(templatePath)
  mkdirSync(dirname(destPath), { recursive: true })
  let dest = {}
  if (existsSync(destPath)) {
    dest = readJson(destPath)
  }
  writeFileSync(destPath, `${JSON.stringify(mergeConfig(dest, template), null, 2)}\n`, 'utf8')
}

export function installPlugins(options = {}) {
  const root = options.root ?? packageRoot()
  const plugins = options.plugins?.length ? options.plugins : DEFAULT_PLUGINS
  const destination = options.destination ?? resolveDestination(options.directory ?? process.cwd(), options)

  for (const name of plugins) {
    if (!ALL_PLUGINS.includes(name)) {
      throw new Error(`Unknown plugin: ${name}`)
    }
    const pluginRoot = join(root, name)
    if (!existsSync(pluginRoot)) {
      throw new Error(`Unknown plugin directory: ${name}`)
    }

  }

  mkdirSync(destination, { recursive: true })
  if (!lstatSync(destination).isDirectory()) throw new Error(`Unsafe installer destination: ${destination}`)
  const safeDirectory = (directory) => {
    const parts = relative(destination, directory).split(sep).filter(Boolean)
    let current = destination
    for (const part of parts) {
      if (part === '..') throw new Error('Unsafe installer path')
      current = join(current, part)
      try { mkdirSync(current) } catch (error) { if (error.code !== 'EEXIST') throw error }
      if (!lstatSync(current).isDirectory()) throw new Error(`Unsafe installer directory: ${current}`)
    }
  }
  const lock = join(destination, '.opencode-factory-install.lock')
  try {
    mkdirSync(lock)
  } catch (error) {
    if (error.code === 'EEXIST') throw new Error(`Installer lock exists: ${lock}; retry after the other installer finishes`)
    throw error
  }
  try {
    const manifestPath = join(destination, '.opencode-factory-assets.json')
    if (existsSync(manifestPath) && !lstatSync(manifestPath).isFile()) throw new Error('Unsafe installer manifest')
    const manifest = existsSync(manifestPath) ? readJson(manifestPath) : {}
    if (!manifest || Array.isArray(manifest) || typeof manifest !== 'object') throw new Error('Invalid installer asset manifest')
    const desired = new Set()
    const initialManifest = JSON.stringify(manifest)
    const hash = (content) => createHash('sha256').update(content).digest('hex')
    const install = (source, target) => {
      const key = relative(destination, target).split(sep).join('/')
      desired.add(key)
      const content = readFileSync(source)
      if (!existsSync(target)) {
        try {
          writeFileSync(target, content, { flag: 'wx' })
          manifest[key] = hash(content)
        } catch (error) {
          if (error.code !== 'EEXIST') throw error
        }
      } else if (Object.hasOwn(manifest, key) && lstatSync(target).isFile()) {
        const current = readFileSync(target)
        if (hash(current) === manifest[key]) {
          if (!current.equals(content)) {
            const temporary = join(lock, 'asset')
            writeFileSync(temporary, content)
            renameSync(temporary, target)
          }
          manifest[key] = hash(content)
        }
      }
    }
    try {
      for (const name of plugins) {
        const pluginRoot = join(root, name)
        copyDirectory(join(pluginRoot, 'skills'), join(destination, 'skills'), install, safeDirectory)
        copyDirectory(join(pluginRoot, 'opencode', 'agent'), join(destination, 'agents'), install, safeDirectory)
        copyDirectory(join(pluginRoot, 'opencode', 'command'), join(destination, 'commands'), install, safeDirectory)

        const workflow = join(pluginRoot, 'WORKFLOW.md')
        if (existsSync(workflow)) install(workflow, join(destination, 'WORKFLOW.md'))

        const template = join(pluginRoot, 'opencode.json.template')
        if (options.configure !== false && existsSync(template)) {
          mergeJsonFile(template, configFilePath(destination))
        }

        const modelsExample = join(pluginRoot, 'models.conf.example')
        const modelsDest = join(homedir(), '.pstack', 'models.conf')
        if (samePath(destination, globalConfigDir()) && existsSync(modelsExample) && !existsSync(modelsDest)) {
          mkdirSync(dirname(modelsDest), { recursive: true })
          copyFileSync(modelsExample, modelsDest)
        }
      }
      if (options.reconcile === true) {
        for (const [key, digest] of Object.entries(manifest)) {
          if (desired.has(key)) continue
          const parts = key.split('/')
          if (/[\\:]/.test(key) || parts.some((part) => !part || part === '.' || part === '..') || !(parts[0] === 'WORKFLOW.md' && parts.length === 1 || ['agents', 'skills', 'commands'].includes(parts[0]) && parts.length > 1)) throw new Error('Invalid installer asset path')
          const target = join(destination, ...parts)
          safeDirectory(dirname(target))
          if (existsSync(target) && lstatSync(target).isFile() && hash(readFileSync(target)) === digest) rmSync(target)
          delete manifest[key]
        }
      }
    } finally {
      if (JSON.stringify(manifest) !== initialManifest) {
        const temporary = join(lock, 'manifest.json')
        writeFileSync(temporary, `${JSON.stringify(manifest, null, 2)}\n`)
        renameSync(temporary, manifestPath)
      }
    }
  } finally {
    rmSync(lock, { recursive: true, force: true })
  }
  return { destination, plugins }
}

export function loadWorkflowTemplate(root = packageRoot()) {
  return readJson(join(root, 'opencode-workflow', 'opencode.json.template'))
}
