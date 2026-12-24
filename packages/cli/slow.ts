import { type Measurements, measuring } from '@yaks/tools/measurements'
import type { Declared } from './words.ts'

/** Whether a tool has a short command lifecycle and its completion is useful
 * duration telemetry. */
export let shortLived = (tool: Pick<Declared, 'roles' | 'longRunning'>) =>
  !tool.longRunning && !tool.roles?.some((role) => role != 'graph')

// These commands spend their duration waiting for a remote operation or for a
// change to go live rather than doing local work themselves.
export let waiting = (name: string, args: Record<string, unknown>): boolean => {
  switch (name) {
    case 'session_listen':
    case 'session_wait':
      return true
    case 'session_peek':
      return args.follow === true
    case 'session_spawn':
      return args.wait === true
    case 'session_new':
    case 'session_send':
      return args.wait !== false
    case 'admin_deploys':
      // With `live` it polls until that commit is served; without, it waits on
      // Cloudflare's API, its own git reads done meanwhile in about 0.2 s.
      return true
    case 'admin_query':
      // A query reads a remote app's store: its wait is the network's and the store's, not this command's.
      return true
    case 'admin_logs':
      // Workers Logs and edge analytics are remote reads, not local command work.
      return true
    case 'admin_errors':
      // The tracker report reads the platform and every space's remote tracker.
      return true
    case 'admin_support':
      // Reads and answers go to yaks.app's remote support store.
      return true
    case 'image_draw':
      // Drawing waits on a paid remote image model.
      return true
    default:
      return false
  }
}

/** Report completed short-lived commands that took over a second. The name
 * comes from the tool declaration, never the command's argument values. The
 * elapsed time includes discovery and argument parsing when the caller
 * supplies the invocation start. */
export let slow = async <T>(
  name: string,
  args: Record<string, unknown>,
  run: () => Promise<T>,
  tell: (name: string, ms: number, measurements: Measurements) => Promise<void>,
  clock: () => number = () => performance.now(),
  start?: number,
): Promise<T> => {
  if (waiting(name, args)) return run()
  let measurements: Measurements = {}
  let started = start ?? clock()
  // Startup is the time before the command began running; it is reported
  // beside the command's own measurements so the two can be told apart.
  if (start !== undefined) measurements.startup_ms = clock() - start
  try {
    return await measuring(measurements, run)
  } finally {
    let ms = clock() - started
    if (ms > 1000) {
      try {
        await tell(name, ms, measurements)
      } catch { /* A report must not replace the command's answer or error. */ }
    }
  }
}
