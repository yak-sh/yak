// A store's whole graph as code elsewhere uses it, over the store's door
// (./door.ts). The store answers everything its plugins decide, such as what
// an id names and what a reader may see, so nothing here decides it again. A
// write lands under the run's claim, and is refused once that is lost.
import {
  type Bundle,
  type Eid,
  type Graph,
  namespaceViews,
  type ReadOpts,
  type Storage,
} from '@yaks/graph'
import { Refused } from '@yaks/graph/errors'
import type { Vocab } from '@yaks/vocab'
import { decode, stringify } from '@yaks/vocab/wire'
import { lapsed } from './door.ts'
import type { Claim } from './pool.ts'
import { answered, landing, remote, scope } from './work.ts'

/** A write refused because its run's claim is no longer held. It is no `Stale`:
 * a handler answers that by reading again and writing again, which a lost claim
 * would refuse forever. */
export class Lapsed extends Error {
  override name = 'Lapsed'
}

/** Where a store answers what only its composed graph can. */
export let GRAPH = '/effects/graph'

type Asked = {
  verb: 'get' | 'address' | 'named' | 'prose' | 'admit'
  ids?: string[]
  comps?: string[]
  kind?: string
  texts?: string[]
  was?: (string | undefined)[]
  bundles?: Bundle[]
  opts?: Record<string, unknown>
}

/** That path, for a host to serve beside its effects door to requests it
 * trusts and to nobody else. */
export let graphDoor: Record<
  string,
  (request: Request, graph: Graph) => Promise<Response>
> = {
  [GRAPH]: async (request, graph) => {
    let { verb, ids = [], comps, kind, texts = [], was, bundles = [], opts } =
      await request.json() as Asked
    let verbs = {
      get: () => graph.get(ids, comps, opts),
      address: async () => [...await graph.address(ids, kind, opts)],
      named: async () => [...await graph.named(ids)],
      // JSON has no undefined, so a text that replaces none came as null.
      prose: () => graph.prose(texts, was?.map((text) => text ?? undefined)),
      admit: () => graph.admit(decode(graph.vocab, bundles), opts),
    }
    if (!Object.hasOwn(verbs, verb)) {
      throw new Refused(`a graph's door answers no ${verb}`)
    }
    return new Response(stringify(await verbs[verb]()), {
      headers: { 'content-type': 'application/json' },
    })
  },
}

// A read's options as they cross. Its branch is refused (`scope`), and an
// abort and an activity parent are this process's own.
let crossing = (opts: ReadOpts = {}) => {
  scope(opts)
  let { signal: _, parent: __, ...said } = opts
  return said
}

/** The graph of the store `go` reaches, speaking `vocab`, written under
 * `claim`, or under the one `claim()` names as each write is made, for a graph
 * several runs share. It hears no commits, keeps no revision, and runs no plugin here. */
export let remoteGraph = (
  go: (path: string, init?: RequestInit) => Promise<Response>,
  { vocab, claim, query, over = (g) => g }: {
    vocab: Vocab
    claim: Claim | (() => Claim)
    /** where `go` reads committed rows whole (`remote`) */
    query?: string
    /** wraps the graph and every namespace of it, as `readAhead` does */
    over?: (g: Graph) => Graph
  },
): Graph => {
  let store = remote(go, { vocab, query })
  let ask = async <T>(asked: Asked): Promise<T> =>
    await answered(
      await go(GRAPH, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: stringify(asked),
      }),
    ) as T
  let refuse = (): never => {
    throw new Refused("a store's door does not carry this")
  }
  let storage = {
    read: store.tx.read,
    rows: store.rows,
    get: store.tx.get,
    bindings: store.tx.bindings,
    install: refuse,
    tx: refuse,
    // Callers read an absent archive as an empty one, and would forget nothing.
    trash: refuse,
    purgeTrash: refuse,
    purgeHistory: refuse,
  } as unknown as Storage
  let g = {
    vocab,
    storage,
    outside: store.tx,
    plugins: [],
    in: (ns, reader) => views(ns, reader),
    extend: () => false,
    worn: () => false,
    revision: () => undefined,
    use: () => g,
    install: refuse,
    // The store scopes, rewrites and screens each read as it answers it.
    rewrites: () => false,
    scope: (opts = {}) => opts,
    ask: (query) => query,
    answer: (bundles) => bundles,
    view: () => null,
    read: store.read,
    rows: store.rows,
    get: async (eids, comps, opts) =>
      eids.some(Boolean)
        ? decode(
          vocab,
          await ask<Bundle[]>({
            verb: 'get',
            ids: eids.filter(Boolean),
            comps,
            opts: crossing(opts),
          }),
        )
        : [],
    address: async (ids, kind, opts) =>
      new Map(
        ids.length
          ? await ask<[string, Eid][]>({
            verb: 'address',
            ids,
            kind,
            opts: crossing(opts),
          })
          : [],
      ),
    named: async (ids) =>
      new Map(
        ids.length ? await ask<[string, Eid][]>({ verb: 'named', ids }) : [],
      ),
    prose: (texts, was) => ask<string[]>({ verb: 'prose', texts, was }),
    apply: async (bundles, { when, ...opts } = {}) => {
      // A condition that takes no transaction reads no row of the store's, so
      // it is this process's to judge. Any other is refused (`landing`).
      if (when && !when.length) {
        if (!await (when as () => boolean | Promise<boolean>)()) return []
        when = undefined
      }
      let { run, token } = typeof claim == 'function' ? claim() : claim
      let how = landing({ ...opts, ...when ? { when } : {} })
      try {
        return await store.land(run, token, bundles, { ...how, own: true })
      } catch (cause) {
        if (!lapsed(cause, run)) throw cause
        throw new Lapsed(`the claim on run ${run} is no longer held`, { cause })
      }
    },
    admit: async (bundles, opts) =>
      decode(
        vocab,
        await ask<Bundle[]>({ verb: 'admit', bundles, opts: { ...opts } }),
      ),
    book: store.book,
  } as Graph
  let wrapped = over(g)
  // Storage read from here is the store's `outside` too, so it is read through
  // whatever wraps that.
  let whole: Graph = {
    ...wrapped,
    storage: {
      ...storage,
      read: wrapped.outside.read,
      get: wrapped.outside.get,
      rows: wrapped.rows,
    } as Storage,
  }
  let views = namespaceViews(whole)
  return whole
}
