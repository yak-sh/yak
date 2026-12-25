// What a declared worker composes (./config.ts `workers`), on any machine: its
// plugins' `./vocab` and `./effects`, and nothing that opens a graph. A
// machine's plugin starts it and hands it a stack's door as it is rung.
import type { Clock } from '@yaks/fp'
import type { Handlers, Report } from '@yaks/effects'
import { remote, worker, type WorkerOpts } from '@yaks/effects/work'
import { CallError } from '@yaks/tools/errors'
import { effectsIn } from '@yaks/vocab'
import type { ChildDoor } from './children.ts'
import {
  chosen,
  type Config,
  configured,
  given,
  type Options,
  type Plug,
  used,
} from './config.ts'
import { entered } from './documents.ts'
import type { Load } from './facets.ts'
import { lending } from './lending.ts'
import type { Host } from './mod.ts'
import { type Taken, taking, wordsOf } from './words.ts'

/** What a machine lends the workers it runs. */
export type Lent = {
  /** What the plugins are lent: senders, a report, artifacts. */
  host?: Partial<Host>
  /** Each plugin's options as this machine reads them, such as with its
   * secrets revealed. */
  options?: (plugin: string, options: Options) => Options
  /** The headers that make a stack's door trust this worker. */
  headers?: Record<string, string>
  /** Where the door reads committed rows whole (default `/query`). */
  query?: string
  /** The code this worker runs (@yaks/effects `PoolOpts.version`). */
  version?: string
  /** How many runs it takes at once. */
  max?: number
  clock?: Clock
  /** What it could not say through the store (@yaks/effects `work`). */
  report?: Report
}

/** A worker, composed. */
export type Hired = {
  /** the effects it has the code of */
  handlers: Handlers
  /** Take a stack's ready runs through its door until there are none, or the
   * signal aborts, and settle once each taken is answered: how many. `more`
   * hears rings meanwhile and says when it is full (@yaks/effects `work`). */
  work: (
    door: ChildDoor,
    signal?: AbortSignal,
    more?: Pick<WorkerOpts, 'hear' | 'full'>,
  ) => Promise<number>
}

// An entry as the worker composes it: with the stack's options and words where
// it says none.
let filled = (config: Config) => (plug: Plug): Plug => {
  let own = (config.plugins ?? []).find((p) => used(p) == used(plug))
  let words = chosen(plug) ?? (own && chosen(own))
  return {
    ...typeof plug == 'string' ? { use: plug } : plug,
    ...words ? { words } : {},
    with: Object.keys(given(plug)).length ? given(plug) : own ? given(own) : {},
  }
}

/** The worker `name` of a stack's `config`, its facets from `load`. */
export let hired = async (
  config: Config,
  name: string,
  load: Load,
  lent: Lent = {},
): Promise<Hired> => {
  let declared = config.workers && Object.hasOwn(config.workers, name)
    ? config.workers[name]
    : undefined
  if (!declared) {
    throw new CallError('config', `this config declares no worker ${name}`)
  }
  let plugins = configured({ plugins: declared.plugins.map(filled(config)) })
  let [vocabs, effects] = await Promise.all([
    taking(plugins, 'vocab', load),
    taking(plugins, 'effects', load),
  ])
  let { vocab } = wordsOf(vocabs)
  let host = Object.defineProperty(
    { ...lent.host, config, roles: ['effects'], vocab },
    'graph',
    {
      get: () => {
        throw new Error(`the worker ${name} opens no graph: use tx and write`)
      },
    },
  ) as Host
  // A provider is lent only where the worker's own entry names its `graph`
  // facet: the stack's others stay unread.
  let lenders = (await taking(
    plugins.filter(([, , , facets]) => facets?.includes('graph')),
    'graph',
    load,
  )).map(([mod, options, plugin, words, facets]): Taken<'graph'>[number] => [
    mod,
    lent.options?.(plugin, options) ?? options,
    plugin,
    words,
    facets,
  ])
  host.senders = lending(lenders, host, 'senders', host.senders)
  host.texters = lending(lenders, host, 'texters', host.texters)
  host.chatters = lending(lenders, host, 'chatters', host.chatters)
  host.embedders = lending(lenders, host, 'embedders', host.embedders)
  let handlers: Handlers = {}
  for (let [mod, options, plugin, words] of effects) {
    let facet = vocabs.find(([, , p]) => p == plugin)?.[0]
    let known = effectsIn([...facet?.docs ?? [], ...facet?.named ?? []])
    let taken = effectsIn(entered(facet, words, plugin))
    let made = mod.effects?.(host, lent.options?.(plugin, options) ?? options)
    for (let [id, run] of Object.entries(made ?? {})) {
      // The stack rings a worker for what its plugins declare, so it would
      // never be rung for another's.
      if (!known.some((e) => e.name == id)) {
        throw new CallError(
          'config',
          `${plugin} handles ${id}, which it does not declare: ` +
            `the worker ${name} is never rung for it`,
        )
      }
      if (taken.some((e) => e.name == id)) handlers[id] = run
    }
  }
  return {
    handlers,
    work: (door, signal, more) => {
      let go = (path: string, init: RequestInit = {}) =>
        door.fetch(
          new Request(new URL(path, 'http://store'), {
            ...init,
            headers: {
              ...init.headers as Record<string, string>,
              ...lent.headers,
            },
          }),
        )
      let { query, version, max, clock, report } = lent
      return worker(remote(go, { query, vocab }), handlers, {
        version,
        max,
        ...more,
        clock,
        report,
      }).work(signal)
    },
  }
}
