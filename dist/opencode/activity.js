// Inside a headless phase run (FACTORY_RUN), the plugin watches its own OpenCode server's events and keeps
// `runs/<run>.host.json` current: provider retries, permission requests nobody can answer, compaction, and the
// session's cost. `opencode run --standalone` gives each run a private server, so every event here is this run's.
import { channelEnabled, channelRequest } from '../core/channel.js';
import { HOST_ACTIVITY_FILE, HOST_EVENT_TYPES, applyHostEvent, createActivityWriter } from '../core/activity.js';
import { factoryStatePath } from '../core/state.js';
import { errorMessage } from '../core/types.js';
const RUN_ID = /^run-\d{14}-[0-9a-f]{6}$/;
/** Starts the watcher and returns its stop function, or undefined outside a run or on a host without events. */
export function watchRunActivity(ctx, { env = process.env, now = () => new Date(), cwd = process.cwd(), intervalMs } = {}) {
    const run = env.FACTORY_RUN;
    if (!run || !RUN_ID.test(run) || typeof ctx.event?.subscribe !== 'function')
        return undefined;
    const controller = new AbortController();
    // Inside a run with a channel, the parent writes the host activity file; each event is posted to it in order.
    const viaChannel = channelEnabled(env);
    let posted = Promise.resolve();
    let warned = false;
    const post = (event) => {
        posted = posted.then(() => channelRequest('activity', { event: { type: event.type, data: event.data, location: event.location } }, env).then(() => undefined, (error) => {
            if (!warned)
                console.warn(`opencode-factory: run activity not delivered: ${errorMessage(error)}`);
            warned = true;
        }));
    };
    let writer;
    const open = (event) => {
        const directory = typeof event.location?.directory === 'string' && event.location.directory ? event.location.directory : cwd;
        writer = createActivityWriter(factoryStatePath(directory, HOST_ACTIVITY_FILE(run)), run, { now, ...(intervalMs ? { intervalMs } : {}) });
        return writer;
    };
    const loop = (async () => {
        try {
            for await (const event of ctx.event.subscribe({ types: HOST_EVENT_TYPES, signal: controller.signal })) {
                if (!event || typeof event.type !== 'string')
                    continue;
                if (viaChannel) {
                    post(event);
                    continue;
                }
                const target = writer ?? open(event);
                target.update((activity, at) => applyHostEvent(activity, event, at));
            }
        }
        catch (error) {
            if (!controller.signal.aborted)
                console.warn(`opencode-factory: run activity stopped: ${errorMessage(error)}`);
        }
        finally {
            writer?.flush();
        }
    })();
    return async () => {
        controller.abort();
        writer?.flush();
        await Promise.race([loop.then(() => posted), new Promise((resolve) => setTimeout(resolve, 1000).unref?.())]);
    };
}
