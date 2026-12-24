import { type Measurements, measuring } from '@yaks/tools/measurements'
import type { Declared } from './words.ts'

/** Whether a tool has a short command lifecycle and its completion is useful
 * duration telemetry. */
export let shortLived = (tool: Pick<Declared, 'roles' | 'longRunning'>) =>
  !tool.longRunning && !tool.roles?.some((role) => role != 'graph')

/** Whether a command waits for something to happen, for as long as that takes:
 * a session's turn, a commit going live, a drawing. It keeps a process of its
 * own, which its caller can stop (./subcommands.ts). */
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
      // With `live`, the command polls until that commit is served.
      return typeof args.live == 'string' && args.live != ''
    case 'image_draw':
      // Drawing waits on a paid remote image model.
      return true
    default:
      return false
  }
}

// Commands whose time is a remote service's answer, not local work: the
// platform's stores, tracker and support store, Workers Logs, and Cloudflare's
// API. They end as soon as it answers, so a running server answers them like
// any other command; a process of their own costs them about 0.4 s.
let REMOTE = new Set([
  'admin_deploys',
  'admin_errors',
  'admin_logs',
  'admin_query',
  'admin_support',
])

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
  if (waiting(name, args) || REMOTE.has(name)) return run()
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
