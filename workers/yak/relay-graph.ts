// A store's graph as its own handlers use it, over its door: every property, as
// it now stands, each write the kernel's.
import type { Claim } from '@yaks/effects'
import { landing, remote, scope } from '@yaks/effects/work'
import type { ApplyOpts, Bundle, ReadOpts } from '@yaks/graph'
import { line, stringify } from '@yaks/query'
import { KERNEL, type Meta } from '@yaks/store/meta'
import type { Go } from '@yaks/tools/over'
import type { appStore } from './directory.ts'

// How many eids one lookup names: a store is asked by a URL.
let ASKED = 100

/** What a store answers the kernel at `path`: `/vocab`, the words its app
 * declares now, `/tools`, its commands, or `/expires`, the draft a preview
 * runs. */
export let declares = (
  door: ReturnType<typeof appStore>,
  path: '/vocab' | '/tools' | '/expires',
): Promise<string> =>
  door.consume(
    path,
    async (r) => {
      let body = await r.text()
      if (!r.ok) throw new Error(`${path} answered ${r.status}: ${body}`)
      return body
    },
    {},
    KERNEL,
  )

/** Reaches a store's kernel-only paths (@yaks/tools/over). */
export let reaching = (door: ReturnType<typeof appStore>): Go => (path, init) =>
  door.consume(
    path,
    async (r) => new Response(await r.text(), { status: r.status }),
    init,
    KERNEL,
  )

export let graphOver = (store: Meta) => {
  // The doors a store serves its own workers. A directory asked in its own
  // process has none.
  let { door } = store
  let doors = door && remote((path, init) =>
    door.consume(
      path,
      async (r) => new Response(await r.text(), { status: r.status }),
      init,
      KERNEL,
    )
  )
  // What reads under options its store must judge by, such as whose sight they
  // are read with: never the store's own read in their place.
  let within = (opts?: ReadOpts) => {
    let narrowed = scope(opts) || opts?.eids
    if (!narrowed && opts?.now == null) return
    if (narrowed && !doors) {
      throw new Error('this store carries no options of a read')
    }
    return doors
  }
  let read = async (q: unknown, opts?: ReadOpts): Promise<Bundle[]> => {
    let scoped = within(opts)
    return scoped ? await scoped.read(q as never, opts) : await store.query(
      (typeof q == 'string' ? q : stringify(q as never)) as never,
      { trusted: true, live: true },
    )
  }
  let graph = {
    read,
    // A deleted entity comes back with its `tombstone`, as a graph's own `get`
    // answers it. An empty eid, such as the source of a call that has none,
    // names nothing there, and a query line refuses it.
    get: async (
      eids: string[],
      comps?: string[],
      opts?: ReadOpts,
    ): Promise<Bundle[]> => {
      let scoped = within(opts)
      if (scoped) return await scoped.tx.get(eids, comps, opts)
      let wanted = comps
        ? [...comps, 'tombstone'].map((c) => `?${c}`).join('&')
        : '*'
      let named = eids.filter((eid) => eid.trim())
      let out: Bundle[] = []
      for (let at = 0; at < named.length; at += ASKED) {
        let ids = named.slice(at, at + ASKED)
        out.push(
          ...await store.query(
            `${line`.entity.eid=${ids}`}&${wanted}&.limit=${ids.length}` as never,
            { trusted: true, live: true, graves: true },
          ),
        )
      }
      return out
    },
    apply: (rows: Bundle[], { stamp, check }: ApplyOpts = {}) =>
      store.apply(rows, KERNEL, { stamp, check }),
    ...doors && {
      bindings: doors.tx.bindings,
      rows: doors.rows,
      book: doors.book,
      land: ({ run, token }: Claim, rows: Bundle[], opts?: ApplyOpts) =>
        doors.land(run, token, rows, opts && landing(opts)),
    },
  }
  return {
    ...graph,
    // What a handler is handed beside its graph: its reads answer whole rows.
    tx: {
      get: graph.get,
      read: doors?.tx.read ?? read,
      bindings: doors?.tx.bindings,
    },
  }
}
