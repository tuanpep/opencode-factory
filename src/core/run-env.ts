// Which environment variables a phase run inherits. A building agent's shell can read and send anything it
// inherits, so Factory's own credentials stay out of it by default.
export type RunEnvPolicy = 'scrub' | 'allowlist'
export const LINEAR_MCP_TOKEN = 'FACTORY_LINEAR_MCP_TOKEN'
export const isLinearMcpToken = (name: string): boolean => name.toUpperCase() === LINEAR_MCP_TOKEN

const DENIED_NAMES = new Set(
  ['GH_TOKEN', 'GITHUB_TOKEN', 'GH_ENTERPRISE_TOKEN', 'GITLAB_TOKEN', 'NPM_TOKEN', 'NODE_AUTH_TOKEN', 'GOOGLE_APPLICATION_CREDENTIALS', 'HEROKU_API_KEY', 'DOCKER_AUTH_CONFIG', 'KUBECONFIG', 'SSH_AUTH_SOCK', 'VAULT_TOKEN'],
)
const DENIED_PATTERNS = [/^AWS_/i, /^AZURE_/i, /^CLOUDSDK_/i, /^DIGITALOCEAN_/i, /_SECRET$/i, /_PASSWORD$/i, /_PRIVATE_KEY$/i]
// Windows names its variables case-insensitively (`Path`) and needs a few of its own to start any program.
const ALLOWED_NAMES = new Set(['PATH', 'HOME', 'USER', 'LANG', 'TERM', 'TMPDIR', 'SHELL', 'SYSTEMROOT', 'WINDIR', 'COMSPEC', 'PATHEXT', 'USERPROFILE', 'APPDATA', 'LOCALAPPDATA', 'TEMP', 'TMP'])
const ALLOWED_PATTERNS = [/^LC_/i, /^XDG_/i, /^FACTORY_/]

const isDenied = (name: string) => DENIED_NAMES.has(name.toUpperCase()) || DENIED_PATTERNS.some((pattern) => pattern.test(name))
const isAllowed = (name: string) => ALLOWED_NAMES.has(name.toUpperCase()) || ALLOWED_PATTERNS.some((pattern) => pattern.test(name))

/**
 * The parent environment a phase run gets, and the names left out (never values). A name in `passNames`
 * (`runner.env`) always passes under both policies.
 */
export function phaseEnvironment(env: NodeJS.ProcessEnv, policy: RunEnvPolicy, passNames: readonly string[] = []): { env: NodeJS.ProcessEnv; removed: string[] } {
  const pass = new Set(passNames)
  const kept: NodeJS.ProcessEnv = {}
  const removed: string[] = []
  for (const [name, value] of Object.entries(env)) {
    if (value === undefined) continue
    // The holdout path is for the holdout command alone; no phase run ever inherits it.
    // The approver directory and its settings are the same: only Factory's own processes use them.
    if (name === 'FACTORY_HOLDOUT' || name.startsWith('FACTORY_APPROVER') || isLinearMcpToken(name)) {
      removed.push(name)
      continue
    }
    if (pass.has(name) || (policy === 'allowlist' ? isAllowed(name) : !isDenied(name))) kept[name] = value
    else removed.push(name)
  }
  return { env: kept, removed: removed.sort() }
}
