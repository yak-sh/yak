import { applyBatches } from '@yaks/api'
import { UNREAD } from '@yaks/api/headers'

// A store as a graph (T-33814, T-33815): bundles in, bundles out, and one
// filter line for a read. Every caller that reaches the meta space — the
// directory part's door, sign-in, the platform's own crash reports, the
// feedback tool, the invitation that mints a person — speaks this, and so does
// every caller that writes the platform's own rows into an app's store
// (unseen.ts). None of them writes a store path or a mutation envelope.
//
// A bundle is `{entity: {eid}, comp: {...}}`, the read shape written back: an
// omitted property is untouched, a null property is cleared, a null component
// is dropped, and `tombstone: {}` is death. An eid the batch mints is a
// `$alias`, and the applied bundle says what it became. A filter line is the
// dot-param grammar @yaks/query parses — `.space.slug=ada&?doc` — with values
// written RAW: this door does the escaping, so no caller reaches for
// encodeURIComponent again.
//
// `KERNEL` is the platform writing about its own data — a `plan`, a `meter`, a
// `signin`, an `exception` — whose properties are server-owned and refused at
// the ordinary door. It is never forwarded from anywhere a client can reach
// (directory.ts vouch), so it cannot arrive from outside.
import type { Bundle } from '@yaks/graph'
import type { Trash, TrashPage } from '@yaks/graph/trash'
import { type Restored, trashSearch } from '@yaks/platform/trash-wire'
import { knownOptions, Stale, STATUS } from '@yaks/graph/errors'
import { type QueryVocab, storeOf } from './door.ts'
import { coalesced, type Door, type Namespace } from '@yaks/durable-object/door'
import { PLATFORM_STORE } from '@yaks/platform/names'
import { changingRoutes } from '@yaks/platform/route-memory'
import { KERNEL } from '@yaks/platform/store-wake'
import { jittered } from '@yaks/durable-object/resets'
import type { Clock } from '@yaks/fp'
import { Pending, said } from '@yaks/api/log'
import { background, reported } from '@yaks/workerd/defects'
import { FILED, staleRefusal } from '@yaks/api/refuse'
import { setImmediate } from 'node:timers'
import { waiting } from '@yaks/workerd/waits'
import { recall } from '@yaks/workerd/hops'
import type { Asked } from '@yaks/query'

/** The meta store, in the graph's own wire. */
export type Meta = {
  /** The same transport for reads whose response carries serving metadata. */
  door?: Door
  trash?: (eids?: string[], page?: TrashPage) => Promise<Trash[]>
  restoreTrash?: (
    id: string,
    eids: string[],
    headers?: Record<string, string>,
  ) => Promise<Restored>
  purgeTrash?: (id: string, eids: string[]) => Promise<void>
  purgeTrashEntities?: (eids: string[]) => Promise<void>
  /** A filter line → the entities it selects, with canonical reference ids.
   * Public page adapters request names explicitly. A listing asks the Store
   * to screen platform bookkeeping using its authoritative vocabulary. */
  query: <Q extends string>(
    line: Q & Asked<Q>,
    opts?: {
      live?: boolean
      listing?: boolean
      trusted?: boolean
      graves?: boolean
      names?: boolean
      signal?: AbortSignal
    },
  ) => Promise<Bundle[]>
  /** a batch of bundles → the batch as applied, aliases resolved; with
   * `check`, rehearsed and kept nowhere. `unread` hears how many deleted rows
   * the batch as applied leaves out, this caller not one to read them. */
  apply: (
    bundles: Bundle[],
    headers?: Record<string, string>,
    opts?: {
      stamp?: boolean
      check?: boolean
      unread?: (rows: number) => void
    },
  ) => Promise<Bundle[]>
}

export { KERNEL }

// A door's no, carrying the status it was answered with: a 4xx is the
// caller's (defects.ts `refused`), anything else is the store falling over. A
// store says no as `{error, message}` (@yaks/api), and its message is the
// sentence a caller is owed — a door hands it on as it came, never wrapped in
// the envelope it travelled in. A body that is not one is the message whole.
// The original body and status also travel with the error so a catch that
// answers a JSON client can return the door's refusal intact, and so do the
// fields the refusal carried: a write that did not fit the store's vocabulary
// still says `misfit` (@yaks/graph `misfit`). A failure the door reported
// where it caught it (@yaks/api `FILED`) is that one occurrence, relayed, and
// no caller's catch files it again (defects.ts `reported`).
export let answeredBody = (r: Response, text: string) => {
  let { error, message, ...carried } = refusal(text)
  let no = Object.assign(
    new Error(typeof message == 'string' ? message : text),
    {
      ...carried,
      status: r.status,
      body: text,
      ...(typeof error == 'string' ? { name: error } : {}),
    },
  )
  if (r.headers.has(FILED)) reported(no)
  return no
}

export let answered = async (r: Response) => answeredBody(r, await r.text())

// A store's `{error, message, …}`, or nothing when the body is not one.
let refusal = (text: string): Record<string, unknown> => {
  try {
    let said = JSON.parse(text)
    return typeof said?.message == 'string' ? said : {}
  } catch {
    return {}
  }
}

/** A write door's answer, as its caller hears it: the batch as applied, or the
 * reason there is none. Every door that relays a store's write (the
 * directory's included) answers in the store's own terms. */
export let written = async (r: Response): Promise<Bundle[]> => {
  // A precondition that no longer holds (409, @yaks/api refuse.ts) comes back
  // as the graph's own `Stale`, so a caller that wrote on `$was` can tell
  // "read again" from a failure.
  // Another 409 (a home's, said across a reach) is its refusal as it came.
  if (r.status == STATUS.Stale) {
    let text = await r.text()
    let s = refusal(text)
    if (staleRefusal(r.status, s)) {
      throw new Stale(s.eid, s.comp, s.prop, s.current)
    }
    throw answeredBody(r, text)
  }
  // Kept by the store's write log and applied later (@yaks/api/log): the batch as
  // applied does not exist yet, so there is nothing to return, but how long
  // a stopped store keeps it waiting.
  if (r.status == 202) {
    let after = Number(r.headers.get('retry-after')) * 1000
    throw new Pending(await said(r), after)
  }
  if (!r.ok) throw await answered(r)
  return await r.json() as Bundle[]
}

/** A restoration keeps applied patches beside any names it changed. */
export let restored = async (r: Response): Promise<Restored> => {
  if (!r.ok) throw await answered(r)
  return await r.json() as Restored
}

/**
 * The graph's own doors over a store: `POST /apply` takes the bundles as they
 * are and answers the batch as applied, `GET /query?q=` takes the whole filter
 * line as one parameter. This is what graph.ts's Store serves, at the
 * directory and at every app alike — {@link meta} is it aimed at
 * `yak/platform`, and unseen.ts aims it at one app's own store.
 *
 * Over a door that counts its writes to the store `named` (door.ts `doorOf`),
 * a request asks each line once: asked again, it is answered from the first
 * asking until the request writes there (lib/hops.ts `recall`). A live read
 * asks the store now, every time.
 */
export let metaOf = (
  store: Door,
  base: Record<string, string> = {},
  named?: string,
): Meta & {
  tally: <Q extends string>(
    line: Q & Asked<Q>,
  ) => Promise<Record<string, number>>
} => {
  let read = <T>(line: string, opts?: Parameters<Meta['query']>[1]) => {
    let path = `/query?q=${encodeURIComponent(line)}${
      opts?.names ? '' : '&names=0'
    }${opts?.live ? '&live=1' : ''}${opts?.listing ? '&listing=1' : ''}${
      opts?.trusted ? '&trusted=1' : ''
    }${opts?.graves ? '&graves=1' : ''}`
    // The Store requires the kernel header for a trusted read.
    let fetch = () =>
      store.consume(
        path,
        async (r) => {
          if (!r.ok) throw await answered(r)
          return await r.text()
        },
        { signal: opts?.signal },
        opts?.trusted ? { ...base, ...KERNEL } : base,
      )
    // Each caller parses its own rows from the text the request kept.
    let rows = (text: string) => JSON.parse(text) as T
    return named && !opts?.live && !opts?.signal
      ? recall(named, `meta ${path}`, fetch, true, rows)
      : fetch().then(rows)
  }
  return {
    door: store,
    trash: (eids, page) =>
      eids && !eids.length ? Promise.resolve([]) : store.consume(
        `/trash?${trashSearch(eids, page)}`,
        async (r) => {
          if (!r.ok) throw await answered(r)
          return await r.json() as Trash[]
        },
        {},
        { ...base, ...KERNEL },
      ),
    restoreTrash: (id, eids, headers = {}) =>
      store.consume(
        '/trash/restore',
        restored,
        { method: 'POST', body: JSON.stringify({ id, eids }) },
        { ...base, ...headers, ...KERNEL },
      ),
    purgeTrash: (id, eids) =>
      store.consume(
        '/trash/purge',
        async (r) => {
          if (!r.ok) throw await answered(r)
        },
        { method: 'POST', body: JSON.stringify({ id, eids }) },
        { ...base, ...KERNEL },
      ),
    purgeTrashEntities: (eids) =>
      !eids.length ? Promise.resolve() : store.consume(
        '/trash/purge-entities',
        async (r) => {
          if (!r.ok) throw await answered(r)
        },
        { method: 'POST', body: JSON.stringify({ eids }) },
        { ...base, ...KERNEL },
      ),
    query: (line, opts) => read<Bundle[]>(line, opts),
    tally: async (line) =>
      (await read<{ tally: Record<string, number> }>(line)).tally,
    apply: (bundles, headers = {}, opts = {}) => {
      knownOptions(opts, ['stamp', 'check', 'unread'])
      let asked = new URLSearchParams({
        ...opts.stamp === false ? { stamp: '0' } : {},
        ...opts.check ? { check: '1' } : {},
      })
      return applyBatches(
        bundles,
        { ...base, ...headers },
        (body, sent) =>
          store.consume(`/apply${asked.size ? `?${asked}` : ''}`, (r) => {
            let unread = Number(r.headers.get(UNREAD))
            if (unread) opts.unread?.(unread)
            return written(r)
          }, {
            method: 'POST',
            body,
          }, sent),
      )
    },
  }
}

// Keep each directory's adapter stable within its binding. The directory's
// seed and its isolate's route invalidation both follow that binding. A write
// through the store's door forgets routes there (door.ts `storeOf`); the
// directory asked in-process (`META`) has no door, so its adapter does.
let doors = new WeakMap<object, WeakMap<Namespace, Meta>>()

/** The directory transport for reads whose batch is owned by one invocation.
 * `vocab` is what the directory speaks (the host composes it from its config):
 * a refusal an older directory gave mid-deploy is checked against it. */
export let directoryStore = (
  env: { STORE: Namespace; CLOCK?: Clock },
  vocab?: QueryVocab,
): Door => {
  let pause = jittered(env.CLOCK)
  return storeOf(
    env.STORE,
    PLATFORM_STORE,
    undefined,
    (ms) => waiting('directory_retry_wait', () => pause(ms)),
    vocab,
  )
}

let invalidating = (ns: Namespace, live: Meta): Meta => ({
  ...live,
  apply: (bundles, headers, opts) =>
    changingRoutes(ns, bundles, () => live.apply(bundles, headers, opts)),
  ...live.restoreTrash && {
    restoreTrash: (...args) =>
      changingRoutes(ns, null, () => live.restoreTrash!(...args)),
  },
  ...live.purgeTrash && {
    purgeTrash: (...args) =>
      changingRoutes(ns, null, () => live.purgeTrash!(...args)),
  },
  ...live.purgeTrashEntities && {
    purgeTrashEntities: (...args) =>
      changingRoutes(ns, null, () => live.purgeTrashEntities!(...args)),
  },
})

/** The directory's store. The env is the one binding it reads, so a Store
 * object — which holds the namespace and no service binding — reaches the
 * directory the way the kernel does (metered.ts `metering`).
 *
 * The directory object itself hands its jobs an env carrying `META`: a Durable
 * Object shares one I/O context across every request in flight on it, so a
 * fetch to its own stub does not start a new chain but deepens the one it is
 * on, and a sweep that asks the directory once per space ran out of depth
 * (T-34844). In-process, the question is a method call. */
export let meta = (
  env: { STORE: Namespace; META?: Meta; CLOCK?: Clock },
  vocab?: QueryVocab,
): Meta => {
  if (env.META && !env.STORE) return env.META
  let ns = env.STORE
  let source = env.META ?? ns
  let adapters = doors.get(source)
  if (!adapters) doors.set(source, adapters = new WeakMap())
  let held = adapters.get(ns)
  if (held) return held
  held = env.META ? invalidating(ns, env.META) : metaOf(
    coalesced(
      directoryStore(env, vocab),
      (request) => {
        let url = new URL(request.url)
        return (url.pathname == '/query' || url.pathname == '/reads') &&
          !url.searchParams.has('mend')
      },
      {
        hold: background,
        turn: setImmediate,
        clock: env.CLOCK,
        // Let the store retry within each trip. Two lost trips still fit
        // within the kernel's response deadline.
        patience: 24_000,
        // Batch behind a healthy directory trip. A trip retrying a busy
        // directory can outlive Site's whole response.
        headStart: 250,
        wait: (seated) => waiting('directory_wait', seated),
      },
    ),
    {},
    PLATFORM_STORE,
  )
  adapters.set(ns, held)
  return held
}
