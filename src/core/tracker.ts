import type { AutoBeads } from './auto/epic-state.ts'
import { claimBeadsIssueAs, createBeadsChild, listBeadsChildrenAsync, listBeadsIssuesAsync, listReadyChildrenAsync, readBeadsIssueAsync, readBeadsIssuesAsync, realBeads, reopenBeadsIssue, validateSwarmAsync } from './beads.ts'
import { readFactoryConfig } from './config.ts'
import { createLinear, type LinearTracker } from './linear.ts'

type Tracker = Required<Omit<AutoBeads, 'shipped'>> & Pick<AutoBeads, 'shipped'>

// Reads spawn `bd` asynchronously, so the scheduler (and the Console) keep serving running agents meanwhile.
const beads: Tracker = {
  ...realBeads, show: readBeadsIssueAsync, children: listBeadsChildrenAsync, ready: listReadyChildrenAsync, claimAs: claimBeadsIssueAs, swarm: validateSwarmAsync, reopen: reopenBeadsIssue, showMany: readBeadsIssuesAsync, list: listBeadsIssuesAsync, create: createBeadsChild,
}

const clients = new Map<string, LinearTracker>()

/** The project's issue tracker: Linear when the committed config names a Linear project, else Beads. */
export function trackerFor(directory: string): Tracker {
  const linear = readFactoryConfig(directory, { requireTest: false }).linear
  if (!linear) return beads
  const client = clients.get(linear.project) ?? createLinear(linear)
  clients.set(linear.project, client)
  return client
}

/** Every call picks the tracker of the checkout it is about. */
export const tracker: AutoBeads = {
  show: (directory, id) => trackerFor(directory).show(directory, id),
  isReady: (directory, id) => trackerFor(directory).isReady(directory, id),
  claim: (directory, id, session) => trackerFor(directory).claim(directory, id, session),
  addLabel: (directory, id, label) => trackerFor(directory).addLabel(directory, id, label),
  removeLabel: (directory, id, label) => trackerFor(directory).removeLabel(directory, id, label),
  close: (directory, id, reason) => trackerFor(directory).close(directory, id, reason),
  children: (directory, epic) => trackerFor(directory).children(directory, epic),
  ready: (directory, epic) => trackerFor(directory).ready(directory, epic),
  claimAs: (directory, id, actor) => trackerFor(directory).claimAs(directory, id, actor),
  swarm: (directory, epic) => trackerFor(directory).swarm(directory, epic),
  reopen: (directory, id, reason) => trackerFor(directory).reopen(directory, id, reason),
  showMany: (directory, ids) => trackerFor(directory).showMany(directory, ids),
  list: (directory) => trackerFor(directory).list(directory),
  create: (directory, input) => trackerFor(directory).create(directory, input),
  shipped: async (directory, epic) => {
    const own = trackerFor(directory)
    return own.shipped ? own.shipped(directory, epic) : (await own.show(directory, epic)).status === 'closed'
  },
}
