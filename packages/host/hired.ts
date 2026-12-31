// What a declared worker composes (./config.ts `workers`), on any machine: its
// plugins' `./vocab` and `./effects`, and nothing that opens a graph. A
// machine's plugin starts it and hands it a stack's door as it is rung.
//
// Its `host.graph` is the stack's own, over that door. Plugins take it once, as
// they are composed, while several runs go at once and for several stacks, so
// each read and write finds the run it is made in, by the async context the
// handler was called in, and lands under that run's claim. Work a run leaves
// going still reads, and its writes are refused once the run has ended. Outside
// any run there is no claim and no door, so both are refused.
import { AsyncLocalStorage } from 'node:async_hooks'
import { type Clock, mapObj } from '@yaks/fp'
import type { Claim, Handler, Handlers, Report } from '@yaks/effects'
import { remoteGraph } from '@yaks/effects/remote-graph'
import { remote, worker, type WorkerOpts } from '@yaks/effects/work'
import type { Eid } from '@yaks/graph'
import { CallError } from '@yaks/tools/errors'
import { standOver } from '@yaks/tools/stand'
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
import { released } from './released.ts'
import type { Host } from './mod.ts'
import { type Taken, taking, wordsOf } from './words.ts'

/** What a machine lends the workers it runs. */
export type Lent = {
  /** What the plugins are lent: senders, a report, artifacts. */
  host?: Partial<Host>
  /** Add what is made over the worker's own graph, before any plugin is asked
   * for its handlers. */
  ready?: (host: Host) => void
  /** The plugins whose words it speaks (default those of its own entry). A
   * handler asks the vocabulary what its graph can hold, so one missing a word
   * does less and says nothing. */
  speaks?: Plug[]
  /** Each plugin's options as this machine reads them, such as with its
   * secrets revealed. */
  options?: (plugin: string, options: Options) => Options
  /** The headers that make a stack's door trust this worker. */
  headers?: Record<string, string>
  /** Where the door reads committed rows whole (default `/query`). */
  query?: string
  /** The process its claims name, so they are had at once when it ends
   * (default: a fresh id, whose claims stand until they expire). */
  owner?: Eid
  /** The code this worker runs (@yaks/effects `PoolOpts.version`). */
  version?: string
  /** How many runs it takes at once. */
  max?: number
  /** How late its thread may run (ms) before it takes no more
   * (@yaks/effects `work`). */
  late?: number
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
    more?: Pick<WorkerOpts, 'hear' | 'full' | 'parks'>,
  ) => Promise<number>
  /** Run what its plugins deferred (`Host.defer`), last first, while the doors
   * it worked still answer: once it takes no more runs. */
  close: () => Promise<void>
}

// The run some code is called in: its stack's door, and its claim.
type Go = (path: string, init?: RequestInit) => Promise<Response>
// `kept` is what it is still waited on for (`Host.keep`).
type Running = { go: Go; claim: Claim; kept: Set<Promise<unknown>> }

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
  let [vocabs, effects, spoken] = await Promise.all([
    taking(plugins, 'vocab', load),
    taking(plugins, 'effects', load),
    lent.speaks &&
    taking(configured({ plugins: lent.speaks }), 'vocab', load),
  ])
  let { vocab } = wordsOf(spoken ?? vocabs)
  let current = new AsyncLocalStorage<Running>()
  let running = (): Running => {
    let run = current.getStore()
    if (run) return run
    throw new Error(`the worker ${name} reaches its graph only within a run`)
  }
  let releases: (() => void | Promise<void>)[] = []
  let graph = remoteGraph(
    async (path, init) => await running().go(path, init),
    { vocab, claim: () => running().claim, query: lent.query },
  )
  let host = {
    ...lent.host,
    config,
    roles: ['effects'],
    vocab,
    graph,
    storage: graph.storage,
    stand: standOver(async (path, init) => await running().go(path, init)),
    keep: (work: Promise<unknown>) => {
      let { kept } = running()
      let done = () => void kept.delete(work)
      kept.add(work)
      work.then(done, done)
    },
    defer: (release: () => void | Promise<void>) => void releases.push(release),
  } as unknown as Host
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
  lent.ready?.(host)
  let handlers: Handlers = {}
  // One plugin may lend the code of an effect another declares, as a harness
  // does a session's, where this worker's entry names both.
  let known = vocabs.flatMap(([facet]) =>
    effectsIn([...facet.docs ?? [], ...facet.named ?? []])
  )
  let taken = vocabs.flatMap(([facet, , plugin, words]) =>
    effectsIn(entered(facet, words, plugin))
  )
  for (let [mod, options, plugin] of effects) {
    let made = mod.effects?.(host, lent.options?.(plugin, options) ?? options)
    for (let [id, run] of Object.entries(made ?? {})) {
      // The stack rings a worker for what its plugins declare, so it would
      // never be rung for another's.
      if (!known.some((e) => e.name == id)) {
        throw new CallError(
          'config',
          `${plugin} handles ${id}, which no plugin here declares: ` +
            `the worker ${name} is never rung for it`,
        )
      }
      if (taken.some((e) => e.name == id)) handlers[id] = run
    }
  }
  // Each handler as one door's runs call it, with what it says beside its code.
  let within = (go: Go) => (run: Handler): Handler =>
    Object.assign(
      (async (event, tx, write, attempt) => {
        let kept = new Set<Promise<unknown>>()
        await current.run(
          { go, claim: attempt!.claim!, kept },
          () => run(event, tx, write, attempt),
        )
        while (kept.size) await Promise.allSettled(kept)
      }) as Handler,
      run,
    )
  return {
    handlers,
    close: () => released(releases.splice(0)),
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
      let { query, owner, version, max, late, clock, report } = lent
      let bound = mapObj(within(go))(handlers)
      return worker(remote(go, { query, vocab }), bound, {
        owner,
        version,
        max,
        late,
        ...more,
        clock,
        report,
      }).work(signal)
    },
  }
}
