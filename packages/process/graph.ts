// This package as a graph plugin, exported as `@yaks/process/graph` for a
// caller assembling a graph's plugin list.

import type { Plugin } from '@yaks/graph'
import type { Door, Options, Parent } from './children.ts'
import { processes } from './plugin.ts'
import type { Parent as Owner } from './workers.ts'

export type { Options } from './children.ts'

/** `process`, `service` and `exit`, as a graph plugin. */
export let plugins = (): Plugin[] => [processes()]

/** The `process` children (@yaks/host/children), where the config has stacks:
 * each a process of this computer. What runs them (./children.ts) is loaded by
 * the first request, since most commands ask for none. */
export let children = (
  host: Parent,
  options: Options = {},
): Record<string, { child: (kind: string, name: string) => Door }> => {
  if (!host.config.stacks) return {}
  let made: Promise<import('./children.ts').Kept> | undefined
  let kept = () =>
    made ??= import('./children.ts').then((m) => m.children(host, options))
  return {
    process: {
      child: (kind, name) => ({
        fetch: async (request, init) =>
          await (await kept()).child(kind, name).fetch(request, init),
        stop: async () => await (await kept()).child(kind, name).stop(),
      }),
    },
  }
}

/** What lending the workers' bell needs of its host. */
export type Hiring = Pick<Owner, 'graph' | 'room' | 'report'> & {
  config: { workers?: Readonly<Record<string, { realtime?: boolean }>> }
  roles: readonly string[]
  works?: Owner['works']
  stopping: AbortSignal
  defer: (release: () => void | Promise<void>) => void
}

/** The `process` bell (@yaks/host/workers), where the config has workers: each
 * a process of this computer. Only a host that works the effects lends it, so
 * a passing command that owes a run never starts the process that runs it. */
export let workers = (
  host: Hiring,
  options: Options = {},
): Record<string, { ring: (worker: string) => Promise<void> }> => {
  let { works } = host
  if (!host.config.workers || !works || !host.roles.includes('effects')) {
    return {}
  }
  let made: Promise<import('./workers.ts').Working> | undefined
  let kept = () =>
    made ??= import('./workers.ts').then((m) =>
      m.workers({
        graph: host.graph,
        works,
        room: host.room,
        realtime: (worker) => !!host.config.workers?.[worker]?.realtime,
        report: (error) => host.report?.(error),
      }, options)
    )
  // Told to finish as soon as the host is, and waited for before it closes.
  let closing: Promise<void> | undefined
  let close = () => closing ??= Promise.resolve(made).then((w) => w?.close())
  host.stopping.addEventListener(
    'abort',
    () => void close().catch(() => {}),
    { once: true },
  )
  host.defer(close)
  return {
    process: {
      ring: async (worker) => {
        if (!host.stopping.aborted) await (await kept()).ring(worker)
      },
    },
  }
}
