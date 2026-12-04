const workspacePattern = /^[A-Za-z0-9][A-Za-z0-9_-]{0,80}$/

export function planeSettingsFromSources({ env = {}, environment = {}, readFile = () => '' } = {}) {
  const apiKey = secret(env.PLANE_API_KEY || environment.PLANE_API_KEY, readFile)
  const workspace = text(env.PLANE_WORKSPACE_SLUG || environment.PLANE_WORKSPACE_SLUG)
  const host = text(env.PLANE_API_HOST_URL || environment.PLANE_API_HOST_URL)
  if (!apiKey || !workspace || !host) {
    throw new Error('Plane needs PLANE_API_KEY, PLANE_WORKSPACE_SLUG, and PLANE_API_HOST_URL.')
  }
  if (!workspacePattern.test(workspace)) throw new Error('Plane workspace slug is not a single path segment.')
  let url
  try {
    url = new URL(host)
  } catch {
    throw new Error('PLANE_API_HOST_URL is not an absolute URL.')
  }
  if (url.username || url.password || (url.protocol !== 'https:' && url.protocol !== 'http:')) {
    throw new Error('PLANE_API_HOST_URL must be an http(s) origin without credentials.')
  }
  return { apiKey, workspace, host: url.origin }
}

export function createPlaneClient({ apiKey, workspace, host, fetch: fetchImpl }) {
  const root = `${host}/api/v1/workspaces/${encodeURIComponent(workspace)}`
  async function request(method, path, body) {
    const response = await fetchImpl(`${root}/${path}`, {
      method,
      headers: {
        'X-API-Key': apiKey,
        ...(body ? { 'content-type': 'application/json' } : {}),
      },
      body: body ? JSON.stringify(body) : undefined,
      signal: AbortSignal.timeout(15000),
    })
    if (!response.ok) throw new Error(`Plane ${method} failed with HTTP ${response.status}.`)
    return response.json()
  }
  return {
    getIssue(project, number) {
      return request('GET', `issues/${encodeURIComponent(project)}-${encodeURIComponent(number)}/`)
    },
    async listStates(projectId) {
      const data = await request('GET', `projects/${encodeURIComponent(projectId)}/states/`)
      return Array.isArray(data) ? data : data?.results ?? []
    },
    comment(projectId, issueId, commentHtml) {
      return request(
        'POST',
        `projects/${encodeURIComponent(projectId)}/issues/${encodeURIComponent(issueId)}/comments/`,
        { comment_html: commentHtml },
      )
    },
  }
}

function text(value) {
  return typeof value === 'string' ? value.trim() : ''
}

function secret(value, readFile) {
  const raw = text(value)
  const file = /^\{file:(.+)\}$/.exec(raw)
  if (!file) return raw
  return text(readFile(file[1].trim()))
}
