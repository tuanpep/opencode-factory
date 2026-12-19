// Inside a headless phase run (FACTORY_RUN), the plugin watches its own OpenCode server's events and keeps
// `runs/<run>.host.json` current: provider retries, permission requests nobody can answer, compaction, and the
// session's cost. `opencode run --standalone` gives each run a private server, so every event here is this run's.
import { HOST_ACTIVITY_FILE, HOST_EVENT_TYPES, applyHostEvent, createActivityWriter, type ActivityWriter } from '../core/activity.ts'
import { factoryStatePath } from '../core/state.ts'
import { errorMessage } from '../core/types.ts'
import type { HostContext, HostEvent } from './host.ts'

const RUN_ID = /^run-\d{14}-[0-9a-f]{6}$/

export interface ActivityOverrides {
  env?: NodeJS.ProcessEnv
  now?: () => Date
  /** The checkout, when the first event names none. */
  cwd?: string
  intervalMs?: number
}

/** Starts the watcher and returns its stop function, or undefined outside a run or on a host without events. */
export function watchRunActivity(ctx: HostContext, { env = process.env, now = () => new Date(), cwd = process.cwd(), intervalMs }: ActivityOverrides = {}): (() => Promise<void>) | undefined {
  const run = env.FACTORY_RUN
  if (!run || !RUN_ID.test(run) || typeof ctx.event?.subscribe !== 'function') return undefined
  const controller = new AbortController()
  let writer: ActivityWriter | undefined
  const open = (event: HostEvent): ActivityWriter => {
    const directory = typeof event.location?.directory === 'string' && event.location.directory ? event.location.directory : cwd
    writer = createActivityWriter(factoryStatePath(directory, HOST_ACTIVITY_FILE(run)), run, { now, ...(intervalMs ? { intervalMs } : {}) })
    return writer
  }
  const loop = (async () => {
    try {
      for await (const event of ctx.event!.subscribe({ types: HOST_EVENT_TYPES, signal: controller.signal })) {
        if (!event || typeof event.type !== 'string') continue
        const target = writer ?? open(event)
        target.update((activity, at) => applyHostEvent(activity, event, at))
      }
    } catch (error) {
      if (!controller.signal.aborted) console.warn(`opencode-factory: run activity stopped: ${errorMessage(error)}`)
    } finally {
      writer?.flush()
    }
  })()
  return async () => {
    controller.abort()
    writer?.flush()
    await Promise.race([loop, new Promise((resolve) => setTimeout(resolve, 1000).unref?.())])
  }
}
