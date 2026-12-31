import { existsSync, readFileSync, readdirSync } from 'node:fs'
import type { NewChild, SwarmPlan } from './beads.ts'
import { writeJsonAtomic } from './json.ts'
import { factoryStatePath } from './state.ts'
import { errorMessage, isRecord, type BeadsIssue } from './types.ts'

// Linear as the issue tracker for epic automation, in place of Beads. Linear holds the plan and is never copied: a
// project milestone is the epic, and its issues in a Todo state are the children. Factory keeps only its own
// bookkeeping per issue (phase labels, claim, landed) in .git/factory/linear/, since Linear has no place for it.
//
// Landing on the epic branch is not done yet: the issue turns Done in Linear when the epic's pull request merges.

export interface LinearConfig {
  /** The project's UUID or the ID at the end of its URL. */
  project: string
}

interface LinearNode {
  uuid: string
  id: string
  title: string
  description: string
  priority: number
  state: string
  team: string
  milestone: string | undefined
  labels: string[]
  blockers: { id: string; closed: boolean; milestone: string | undefined }[]
}

interface Milestone {
  uuid: string
  epic: string
  name: string
  description: string
  order: number
}

/** What Factory records about an issue it builds. */
interface Local {
  epic: string
  actor?: string
  labels: string[]
  /** Merged into the epic branch. */
  landed?: boolean
  /** Its pull request merged and Linear was told. */
  shipped?: boolean
  canceled?: boolean
  /** The text of an issue Factory created. Linear reformats Markdown, and a fix round must match what was sent. */
  created?: { title: string; description: string; priority: number }
}

const CLOSED_STATES = new Set(['completed', 'canceled', 'duplicate'])
const PAGE = 25
const MEMO_MS = 3000
const TIMEOUT_MS = 30_000
const EPIC_ID = /^milestone-[0-9a-f]{8}$/

const ISSUE_FIELDS = `id identifier title description priority state { type } team { id } projectMilestone { id }
  labels(first: 25) { nodes { name } }
  children(first: 25) { nodes { identifier state { type } projectMilestone { id } } pageInfo { hasNextPage } }
  inverseRelations(first: 25) { nodes { type issue { identifier state { type } projectMilestone { id } } } pageInfo { hasNextPage } }`

export const LINEAR_QUERIES = {
  project: 'query($id: String!) { project(id: $id) { id projectMilestones(first: 100) { nodes { id name description sortOrder } pageInfo { hasNextPage } } } }',
  issue: `query($id: String!) { issue(id: $id) { ${ISSUE_FIELDS} project { id } } }`,
  issues: `query($filter: IssueFilter!, $after: String) { issues(filter: $filter, first: ${PAGE}, after: $after) { nodes { ${ISSUE_FIELDS} } pageInfo { hasNextPage endCursor } } }`,
  states: 'query($id: String!) { team(id: $id) { states(first: 100) { nodes { id name type position } } } }',
  update: 'mutation($id: String!, $input: IssueUpdateInput!) { issueUpdate(id: $id, input: $input) { success } }',
  create: 'mutation($input: IssueCreateInput!) { issueCreate(input: $input) { success issue { identifier } } }',
  comment: 'mutation($input: CommentCreateInput!) { commentCreate(input: $input) { success } }',
}

/** Undoes Linear's Markdown escapes and its links on file names (README.md is a domain to it), which break `Files:` globs. */
export const plainLinearText = (text: string): string =>
  text.replace(/\[([^\]\s]+)\]\(<?https?:\/\/([^)>\s]+?)\/?>?\)/g, (link, label: string, url: string) => (label === url ? label : link)).replace(/\\([*_~[\]`])/g, '$1')

// Beads counts 0 (highest) to 4. Linear counts 1 (urgent) to 4 (low), and 0 is no priority.
const fromLinearPriority = (value: number): number => (value >= 1 && value <= 4 ? value - 1 : 4)
const toLinearPriority = (value: number): number => (value >= 0 && value <= 3 ? value + 1 : 0)

const record = (value: unknown): Record<string, unknown> => (isRecord(value) ? value : {})
const text = (value: unknown): string => (typeof value === 'string' ? value : '')
const nodes = (value: unknown): Record<string, unknown>[] => {
  const list = record(value).nodes
  return Array.isArray(list) ? list.filter(isRecord) : []
}
const more = (value: unknown): boolean => record(record(value).pageInfo).hasNextPage === true
const stateType = (value: unknown): string => text(record(record(value).state).type)
const milestoneOf = (value: unknown): string | undefined => text(record(record(value).projectMilestone).id) || undefined

function parseNode(raw: unknown): LinearNode {
  const item = record(raw)
  const id = text(item.identifier)
  if (!id || !text(item.id) || !stateType(item)) throw new Error('Linear returned an invalid issue.')
  // A hidden blocker would let work start too early.
  if (more(item.inverseRelations) || more(item.children)) throw new Error(`${id} has more than 25 relations or sub-issues; Factory cannot read them all.`)
  const blocker = (issue: unknown) => ({ id: text(record(issue).identifier), closed: CLOSED_STATES.has(stateType(issue)), milestone: milestoneOf(issue) })
  return {
    uuid: text(item.id), id, title: text(item.title), description: plainLinearText(text(item.description)), priority: Number(item.priority ?? 0),
    state: stateType(item), team: text(record(item.team).id), milestone: milestoneOf(item),
    // Phase labels are Factory's own: one typed in Linear must not move work.
    labels: nodes(item.labels).map((label) => text(label.name)).filter((name) => name && !name.startsWith('factory:')),
    // A parent waits for its sub-issues.
    blockers: [...nodes(item.inverseRelations).filter((relation) => relation.type === 'blocks').map((relation) => blocker(relation.issue)), ...nodes(item.children).map(blocker)],
  }
}

const RATE_LIMIT_WAIT_S = 60

/** Linear refused a request for its hourly limit. Factory sends nothing more until `retryAfterSeconds` has passed. */
export class LinearRateLimit extends Error {
  readonly retryAfterSeconds: number
  constructor(retryAfterSeconds: number) {
    super(`Linear request failed: rate limit reached; Factory waits ${retryAfterSeconds}s before asking again.`)
    this.retryAfterSeconds = retryAfterSeconds
  }
}

export interface LinearDeps {
  fetch?: typeof fetch
  key?: () => string | undefined
  now?: () => number
}

export type LinearTracker = ReturnType<typeof createLinear>

export function createLinear({ project }: LinearConfig, deps: LinearDeps = {}) {
  const send = deps.fetch ?? fetch
  const key = deps.key ?? (() => process.env.LINEAR_API_KEY)
  const now = deps.now ?? Date.now
  const milestoneMemo = new Map<string, { at: number; value: Promise<LinearNode[]> }>()
  const states = new Map<string, Record<string, unknown>[]>()
  let limitedUntil = 0
  let projectMemo: { at: number; value: Promise<{ id: string; milestones: Milestone[] }> } | undefined

  async function call(query: string, variables: Record<string, unknown>): Promise<Record<string, unknown>> {
    const token = key()?.trim()
    if (!token) throw new Error('Factory reads issues from Linear and needs LINEAR_API_KEY in its environment. Create a key in Linear under Settings, Security & access.')
    if (now() < limitedUntil) throw new LinearRateLimit(Math.ceil((limitedUntil - now()) / 1000))
    let response: Response
    try {
      response = await send('https://api.linear.app/graphql', {
        method: 'POST', headers: { 'content-type': 'application/json', authorization: token }, body: JSON.stringify({ query, variables }), signal: AbortSignal.timeout(TIMEOUT_MS),
      })
    } catch (error) {
      throw new Error(error instanceof Error && error.name === 'TimeoutError' ? 'Linear request timed out.' : `Linear request failed: fetch failed (${errorMessage(error)}).`)
    }
    const body = record(await response.json().catch(() => undefined))
    const errors = Array.isArray(body.errors) ? body.errors.filter(isRecord) : []
    const limited = response.status === 429 || errors.some((error) => record(error.extensions).code === 'RATELIMITED')
    if (limited) {
      const asked = Number(response.headers.get('retry-after'))
      const seconds = asked > 0 && asked <= 3600 ? Math.ceil(asked) : RATE_LIMIT_WAIT_S
      limitedUntil = now() + seconds * 1000
      throw new LinearRateLimit(seconds)
    }
    if (!response.ok || errors.length) throw new Error(`Linear request failed: HTTP ${response.status}${errors.length ? ` ${errors.map((error) => text(error.message)).join('; ').slice(0, 400)}` : ''}.`)
    return record(body.data)
  }

  async function mutate(query: string, field: string, variables: Record<string, unknown>): Promise<Record<string, unknown>> {
    milestoneMemo.clear()
    const result = record((await call(query, variables))[field])
    if (result.success !== true) throw new Error(`Linear did not confirm ${field}.`)
    return result
  }

  function projectInfo(): Promise<{ id: string; milestones: Milestone[] }> {
    if (projectMemo && now() - projectMemo.at < 60_000) return projectMemo.value
    const value = (async () => {
      const found = record((await call(LINEAR_QUERIES.project, { id: project })).project)
      if (!text(found.id)) throw new Error(`Linear has no project ${project}.`)
      if (more(found.projectMilestones)) throw new Error('The Linear project has more than 100 milestones.')
      const milestones = nodes(found.projectMilestones)
        .map((item) => ({ uuid: text(item.id), epic: `milestone-${text(item.id).slice(0, 8)}`, name: text(item.name), description: text(item.description), order: Number(item.sortOrder ?? 0) }))
        .sort((a, b) => a.order - b.order)
      return { id: text(found.id), milestones }
    })()
    projectMemo = { at: now(), value }
    value.catch(() => { projectMemo = undefined })
    return value
  }

  async function milestone(epic: string): Promise<Milestone> {
    const matches = (await projectInfo()).milestones.filter((item) => item.epic === epic)
    if (matches.length !== 1 || !matches[0]) throw new Error(`Linear project ${project} has ${matches.length ? 'more than one' : 'no'} milestone ${epic}.`)
    return matches[0]
  }

  async function search(filter: Record<string, unknown>): Promise<LinearNode[]> {
    const found: LinearNode[] = []
    let after: string | undefined
    do {
      const page = record((await call(LINEAR_QUERIES.issues, { filter, ...(after ? { after } : {}) })).issues)
      found.push(...nodes(page).map(parseNode))
      const next = more(page) ? text(record(page.pageInfo).endCursor) : undefined
      if (next !== undefined && (!next || next === after)) throw new Error('Linear returned an invalid page.')
      after = next
    } while (after)
    return found
  }

  async function milestoneIssues(epic: string): Promise<LinearNode[]> {
    const hit = milestoneMemo.get(epic)
    if (hit && now() - hit.at < MEMO_MS) return hit.value
    const value = Promise.all([projectInfo(), milestone(epic)]).then(([info, item]) => search({ project: { id: { eq: info.id } }, projectMilestone: { id: { eq: item.uuid } } }))
    milestoneMemo.set(epic, { at: now(), value })
    value.catch(() => milestoneMemo.delete(epic))
    return value
  }

  async function read(id: string): Promise<LinearNode> {
    const raw = record((await call(LINEAR_QUERIES.issue, { id })).issue)
    if (text(record(raw.project).id) !== (await projectInfo()).id) throw new Error(`${id} is not in the Linear project ${project}.`)
    return parseNode(raw)
  }

  const localPath = (directory: string, id: string) => factoryStatePath(directory, `linear/${id}.json`)
  const local = (directory: string, id: string): Local | undefined => {
    const path = localPath(directory, id)
    return existsSync(path) ? JSON.parse(readFileSync(path, 'utf8')) as Local : undefined
  }
  const save = (directory: string, id: string, change: Partial<Local>): Local => {
    const next = { ...(local(directory, id) ?? { epic: '', labels: [] }), ...change }
    writeJsonAtomic(localPath(directory, id), next)
    milestoneMemo.clear()
    return next
  }
  const locals = (directory: string, epic: string): [string, Local][] => {
    const dir = factoryStatePath(directory, 'linear')
    if (!existsSync(dir)) return []
    return readdirSync(dir).filter((name) => name.endsWith('.json')).map((name) => name.slice(0, -5))
      .flatMap((id): [string, Local][] => {
        const mine = local(directory, id)
        return mine?.epic === epic ? [[id, mine]] : []
      })
  }

  async function setState(node: LinearNode, type: string, name?: RegExp): Promise<void> {
    let list = states.get(node.team)
    if (!list) {
      list = nodes(record((await call(LINEAR_QUERIES.states, { id: node.team })).team).states).sort((a, b) => Number(a.position) - Number(b.position))
      states.set(node.team, list)
    }
    const typed = list.filter((state) => state.type === type)
    const state = (name && typed.find((item) => name.test(text(item.name)))) ?? typed[0]
    if (!state) throw new Error(`The Linear team has no ${type} state.`)
    await mutate(LINEAR_QUERIES.update, 'issueUpdate', { id: node.uuid, input: { stateId: text(state.id) } })
  }

  const sameEpicLanded = (directory: string, node: LinearNode, blocker: LinearNode['blockers'][number]) =>
    blocker.milestone !== undefined && blocker.milestone === node.milestone && local(directory, blocker.id)?.landed === true

  function view(directory: string, node: LinearNode): BeadsIssue {
    const mine = local(directory, node.id)
    const tracked = Boolean(mine?.actor)
    // Closed in Linear while Factory builds it, by a person or by Linear's own GitHub automation: someone else finished
    // or dropped it. That must never read as a release of Factory's candidate, so Factory drops its own version.
    const dropped = !mine?.landed && tracked && (mine?.canceled || CLOSED_STATES.has(node.state))
    const closed = mine?.landed || dropped || CLOSED_STATES.has(node.state)
    const factory = dropped ? ['factory:canceled'] : (mine?.labels ?? [])
    return {
      id: node.id,
      title: mine?.created?.title ?? node.title,
      description: mine?.created?.description ?? node.description,
      priority: mine?.created?.priority ?? fromLinearPriority(node.priority),
      issue_type: node.labels.some((label) => label.toLowerCase() === 'bug') ? 'bug' : 'task',
      status: closed ? 'closed' : tracked || node.state === 'started' ? 'in_progress' : node.state === 'unstarted' ? 'open' : 'deferred',
      labels: [...new Set([...node.labels, ...factory])],
      ...(node.milestone ? { parent: `milestone-${node.milestone.slice(0, 8)}` } : {}),
      ...(mine?.actor ? { assignee: mine.actor } : {}),
      // Landed work is on this epic's branch only. For any other milestone it counts once the pull request merges.
      dependencies: node.blockers.map((blocker) => ({ id: blocker.id, status: blocker.closed || sameEpicLanded(directory, node, blocker) ? 'closed' : 'open', dependency_type: 'blocks' })),
    }
  }

  const openDeps = (issue: BeadsIssue): string[] => (issue.dependencies as { id: string; status: string }[]).filter((dep) => dep.status !== 'closed').map((dep) => dep.id)

  // The milestone's issues Factory may build: Todo, and waiting on nothing but each other. The rest stay the person's.
  async function plan(directory: string, epic: string): Promise<{ children: BeadsIssue[]; left: string[] }> {
    const all = (await milestoneIssues(epic)).map((node) => view(directory, node))
    const active = new Set(all.filter((issue) => issue.status === 'open' || (issue.assignee && issue.status !== 'closed')).map((issue) => issue.id))
    const left: string[] = []
    for (let changed = true; changed;) {
      changed = false
      for (const issue of all) {
        const outside = issue.status === 'open' && active.has(issue.id) ? openDeps(issue).filter((id) => !active.has(id)) : []
        if (!outside.length) continue
        active.delete(issue.id)
        left.push(`${issue.id} is left out: it waits for ${outside.join(', ')}.`)
        changed = true
      }
    }
    const parked = all.filter((issue) => issue.status !== 'closed' && issue.status !== 'open' && !issue.assignee).map((issue) => issue.id)
    if (parked.length) left.push(`Not in Todo, so not built: ${parked.join(', ')}.`)
    return { children: all.filter((issue) => issue.status === 'closed' || active.has(issue.id)), left }
  }

  function epicView(item: Milestone, index: number, issues: LinearNode[]): BeadsIssue {
    return {
      id: item.epic, title: item.name, description: item.description, issue_type: 'epic', labels: [], dependencies: [], priority: index,
      status: issues.length && issues.every((issue) => CLOSED_STATES.has(issue.state)) ? 'closed' : 'open',
    }
  }

  const unsupported = (): never => {
    throw new Error('With "linear" in the Factory config, issues build through factory auto <milestone> or factory over9. Single-issue intake works only with Beads.')
  }

  return {
    async show(directory: string, id: string): Promise<BeadsIssue> {
      if (!EPIC_ID.test(id)) return view(directory, await read(id))
      const item = await milestone(id)
      return epicView(item, (await projectInfo()).milestones.indexOf(item), await milestoneIssues(id))
    },
    async children(directory: string, epic: string): Promise<BeadsIssue[]> {
      return (await plan(directory, epic)).children
    },
    async ready(directory: string, epic: string): Promise<BeadsIssue[]> {
      return (await plan(directory, epic)).children.filter((issue) => issue.status === 'open' && !openDeps(issue).length)
    },
    async swarm(directory: string, epic: string): Promise<SwarmPlan> {
      const { children, left } = await plan(directory, epic)
      const waiting = new Map(children.filter((issue) => issue.status !== 'closed').map((issue) => [issue.id, openDeps(issue)]))
      const total = waiting.size
      const fronts: NonNullable<SwarmPlan['ready_fronts']> = []
      while (waiting.size) {
        const issues = [...waiting].filter(([, deps]) => !deps.some((id) => waiting.has(id))).map(([id]) => id)
        if (!issues.length) break
        for (const id of issues) waiting.delete(id)
        fronts.push({ wave: fronts.length, issues })
      }
      return {
        epic_id: epic, swarmable: waiting.size === 0, errors: waiting.size ? [`blocking relations form a cycle: ${[...waiting.keys()].join(', ')}`] : null, warnings: left.length ? left : null,
        total_issues: children.length, closed_issues: children.length - total, max_parallelism: Math.max(0, ...fronts.map((front) => front.issues.length)), ready_fronts: fronts,
      }
    },
    /** The project's milestones in order, then its issues. Only issues that count as planned work name their milestone. */
    async list(directory: string): Promise<BeadsIssue[]> {
      const { id, milestones } = await projectInfo()
      const all = await search({ project: { id: { eq: id } } })
      const issues = all.map((node) => {
        const issue = view(directory, node)
        if (issue.status === 'open' || issue.status === 'closed' || issue.assignee) return issue
        const { parent: _parent, ...rest } = issue
        return { ...rest, status: 'deferred' }
      })
      return [...milestones.map((item, index) => epicView(item, index, all.filter((node) => node.milestone === item.uuid))), ...issues]
    },
    async showMany(directory: string, ids: string[]): Promise<Map<string, BeadsIssue>> {
      const found = new Map<string, BeadsIssue>()
      const teams = new Map<string, number[]>()
      for (const id of new Set(ids)) {
        const match = /^([A-Z][A-Z0-9]*)-(\d+)$/i.exec(id)
        if (match?.[1]) teams.set(match[1], [...(teams.get(match[1]) ?? []), Number(match[2])])
      }
      const { id: projectID, milestones } = await projectInfo()
      for (const [index, item] of milestones.entries()) if (ids.includes(item.epic)) found.set(item.epic, epicView(item, index, []))
      for (const [team, numbers] of teams) {
        for (const node of await search({ project: { id: { eq: projectID } }, team: { key: { eq: team } }, number: { in: numbers } })) found.set(node.id, view(directory, node))
      }
      return found
    },
    async claimAs(directory: string, id: string, actor: string): Promise<void> {
      const node = await read(id)
      if (node.state !== 'unstarted' || local(directory, id)?.actor) throw new Error(`${id} is no longer in Todo`)
      await setState(node, 'started', /progress/i)
      save(directory, id, { actor, epic: node.milestone ? `milestone-${node.milestone.slice(0, 8)}` : '', labels: [] })
    },
    async addLabel(directory: string, id: string, label: string): Promise<void> {
      const labels = local(directory, id)?.labels ?? []
      const canceled = label === 'factory:canceled'
      if (label === 'factory:review' || label === 'factory:building' || canceled) {
        const node = await read(id)
        // Never pull back an issue someone closed.
        if (!CLOSED_STATES.has(node.state)) await setState(node, canceled ? 'canceled' : 'started', label === 'factory:review' ? /review/i : canceled ? undefined : /progress/i)
      }
      save(directory, id, { labels: [...new Set([...labels, label])], ...(canceled ? { canceled } : {}) })
    },
    removeLabel(directory: string, id: string, label: string): void {
      save(directory, id, { labels: (local(directory, id)?.labels ?? []).filter((item) => item !== label) })
    },
    /** An issue: it landed on the epic branch. An epic: its pull request merged, so everything that landed is Done. */
    async close(directory: string, id: string, reason: string): Promise<void> {
      if (!EPIC_ID.test(id)) {
        save(directory, id, { landed: true })
        return
      }
      for (const [issue, mine] of locals(directory, id)) {
        if (!mine.landed || mine.shipped) continue
        const node = await read(issue)
        if (!CLOSED_STATES.has(node.state)) {
          await setState(node, 'completed')
          await mutate(LINEAR_QUERIES.comment, 'commentCreate', { input: { issueId: node.uuid, body: `Built by Factory. ${reason}` } })
        }
        save(directory, issue, { shipped: true })
      }
    },
    /** True once Linear knows about everything the merged pull request carried, even if the milestone has other open issues. */
    shipped(directory: string, epic: string): boolean {
      return locals(directory, epic).every(([, mine]) => !mine.landed || mine.shipped === true)
    },
    async reopen(directory: string, id: string): Promise<void> {
      save(directory, id, { landed: false })
      const node = await read(id)
      if (!CLOSED_STATES.has(node.state)) await setState(node, 'started', /progress/i)
    },
    async create(directory: string, { parent, title, description, priority = 2 }: NewChild): Promise<string> {
      const [info, item, siblings] = await Promise.all([projectInfo(), milestone(parent), milestoneIssues(parent)])
      const team = siblings[0]?.team
      if (!team) throw new Error(`${parent} has no issue to take a team from.`)
      const todo = nodes(record((await call(LINEAR_QUERIES.states, { id: team })).team).states).find((state) => state.type === 'unstarted')
      if (!todo) throw new Error('The Linear team has no unstarted state.')
      const result = await mutate(LINEAR_QUERIES.create, 'issueCreate', {
        input: { teamId: team, projectId: info.id, projectMilestoneId: item.uuid, stateId: text(todo.id), title, description, priority: toLinearPriority(priority) },
      })
      const id = text(record(result.issue).identifier)
      if (!id) throw new Error('Linear did not return the new issue.')
      save(directory, id, { epic: parent, labels: [], created: { title, description, priority } })
      return id
    },
    isReady: unsupported,
    claim: unsupported,
  }
}
