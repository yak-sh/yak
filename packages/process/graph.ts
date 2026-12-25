// This package as a graph plugin, exported as `@yaks/process/graph` for a
// caller assembling a graph's plugin list.

import type { Plugin } from '@yaks/graph'
import type { Door, Options, Parent } from './children.ts'
import { processes } from './plugin.ts'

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
