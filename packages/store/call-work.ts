// What a store answers a kernel that runs its recorded calls
// (@yaks/tools/call-door). That runner claims a call as its run's lease token,
// fresh each time the run is taken, so a claim outlives neither its lease nor
// its run.
import { claimed } from '@yaks/effects'
import type { Actor, Graph, NamedTool } from '@yaks/graph'
import { Refused } from '@yaks/graph/errors'
import type { Calls, Standing } from '@yaks/tools/call-door'
import type { Tools } from '@yaks/tools/declared'

/** What a store lends the calls it answers for. */
export type CallWorkHost = {
  /** the plugins it stands on now: its tools and its graph */
  host: () => {
    registry: { get: (to: string) => NamedTool | undefined }
    graph: Graph
  }
  /** the app's own commands, as declared now */
  commands: () => Tools
  /** the app the store holds */
  app: () => string | null
  /** the graph calls are recorded in */
  records: (graph: Graph, app: string | null) => Graph
  /** who an actor is in the app, and their level there */
  caller: (app: string, actor: Actor | undefined) => Promise<Standing>
  /** the store's graph as the kernel reads it */
  kernel: () => Graph
  /** the holder this object's own claims name */
  incarnation: () => string
  now: () => number
}

export let callWork = (store: CallWorkHost): Calls => ({
  tool: (to) => store.host().registry.get(to),
  command: (name) => {
    let declared = store.commands()
    return Object.hasOwn(declared, name) ? declared[name] : undefined
  },
  graph: () => store.host().graph,
  records: () => store.records(store.host().graph, store.app()),
  caller: async (actor) => {
    let app = store.app()
    if (!app) throw new Refused('The app is unavailable.')
    let { person, level } = await store.caller(app, actor)
    return { person, level }
  },
  live: async (holder) =>
    holder == store.incarnation() ||
    await claimed(store.kernel(), holder, store.now()),
})
