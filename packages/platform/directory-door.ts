// The directory service binding. Its callers vouch for the actor, whereas a platform write uses the kernel's own authority.
import { sharing as shared } from '@yaks/fp'
import { type Actor, type Bundle } from '@yaks/graph'
import { knownOptions, Refused } from '@yaks/graph/errors'
import type { Trash, TrashPage } from '@yaks/graph/trash'
import { type Line, whole } from '@yaks/query'
import { type Door, IDEMPOTENCY, received } from '@yaks/durable-object/door'
import { refusal } from '@yaks/api/refuse'
import { elapsed } from '@yaks/workerd/hops'
import { waiting } from '@yaks/workerd/waits'
import { background, invocationKey, refusing } from '@yaks/workerd/defects'
import { EPOCH, MEND, MEND_PATH, READS } from './directory-copy.ts'
import { PAGE_ROUTE } from './regional-route.ts'
import { SEED_DIRECTORY } from './directory-seed.ts'
import { KERNEL, type Meta } from './meta.ts'
import { STATIC_QUERY } from './door.ts'
import { trashPage } from './trash-wire.ts'

let PAGED = 250
let TTL = 30_000
// Each store's kept answers, and how many times a write has cleared them: a
// read keeps its answer only if no write landed while it was under way, or
// one begun before a write would keep what the write changed.
type Cache = Map<string, { at: number; body: string }> & { writes: number }
let caches = new WeakMap<Meta, Cache>()
let cached = (store: Meta) => {
  let held = caches.get(store)
  if (!held) caches.set(store, held = Object.assign(new Map(), { writes: 0 }))
  return held
}
let cleared = (store: Meta) => {
  let cache = cached(store)
  cache.clear()
  cache.writes++
}

// One seed per isolate, awaited by the write door and by nothing else
// (T-33176). It used to sit in front of every read, which cost a round trip
// to the meta store on every cold isolate — and an isolate is cold for
// almost every request a quiet platform serves, so that trip was ~100ms on
// the front of every page load, forever, to re-confirm two rows that have
// existed since the platform's first day. A read needs none of it: a meta
// space that is not there answers empty, which is what an unseeded platform
// should say. Every path that mints anything goes through /apply, so the
// seed still happens before there is anything to describe.
//
// The request decides what is missing inside the directory's transaction,
// so cold isolates can each ask without racing to create duplicate rows.
let seeded = new WeakMap<Meta, void>()

/** Ask the directory to complete its platform rows before the first write. */
export let seeding = (store: Meta) =>
  shared(seeded, store, async () => {
    await elapsed('seed_wait', () =>
      store.apply([{
        entity: { eid: SEED_DIRECTORY },
        [SEED_DIRECTORY]: {},
      }], KERNEL))
  }, { scope: invocationKey, hold: background })

let notFound = () => new Response('not found', { status: 404 })

// A read that must not be a moment old, asked for by the caller. App rows
// always use this door so a release selects the consumer and its homes from
// one directory answer. Other reads keep the 30-second cache unless their
// caller asks fresh. The header is the kernel's own — a client's copy never
// reaches here, since this part is only ever called with `bound`.
export let FRESH = 'x-yak-fresh'

// The headers an ordinary caller carries through to the store. The directory
// binding is internal; its `stamp` door passes the kernel header separately
// for platform-owned properties that an ordinary graph write cannot set.
let VOUCH = [
  'x-yak-person',
  'x-yak-actor',
  'x-yak-role',
  'x-yak-via',
  'x-yak-administrative',
]

let forwarded = (req: Request) =>
  Object.fromEntries(
    VOUCH.map((h) => [h, req.headers.get(h)]).filter(([, v]) => v),
  ) as Record<string, string>

/** The directory's cached read and seeded write boundary over its meta store.
 * In-process callers hold this interface; {@link over} carries it over HTTP. */
export let part = (store: Meta) => ({
  trash: (eids?: string[], page?: TrashPage): Promise<Trash[]> => {
    if (!store.trash) throw new Refused('this directory has no retained trash')
    return store.trash(eids, page)
  },
  restoreTrash: async (
    id: string,
    eids: string[],
    headers: Record<string, string> = {},
  ) => {
    if (!store.restoreTrash) {
      throw new Refused('this directory cannot restore trash')
    }
    let applied = await store.restoreTrash(id, eids, headers)
    cleared(store)
    return applied
  },
  purgeTrash: async (id: string, eids: string[]) => {
    if (!store.purgeTrash) {
      throw new Refused('this directory cannot purge trash')
    }
    await store.purgeTrash(id, eids)
  },
  purgeTrashEntities: async (eids: string[]) => {
    if (!store.purgeTrashEntities) {
      throw new Refused('this directory cannot purge trash')
    }
    await store.purgeTrashEntities(eids)
  },
  query: async (asked: Line, fresh = false): Promise<string> => {
    let cache = cached(store)
    let hit = fresh ? null : cache.get(asked)
    if (hit && hit.at > Date.now() - TTL) return hit.body
    let writes = cache.writes
    let body = JSON.stringify(await store.query(asked))
    if (body != '[]' && cache.writes == writes) {
      cache.set(asked, { at: Date.now(), body })
    }
    return body
  },
  apply: async (bundles: Bundle[], headers: Record<string, string> = {}) => {
    await seeding(store)
    let admitted = Object.fromEntries(
      [...VOUCH, 'x-yak-kernel', IDEMPOTENCY]
        .filter((name) =>
          headers[name] &&
          (name != 'x-yak-kernel' || headers[name] == '1')
        )
        .map((name) => [name, headers[name]]),
    )
    let applied = await store.apply(bundles, admitted)
    cleared(store)
    return applied
  },
})

export type Part = ReturnType<typeof part>

// What went wrong, answered in the store's own terms and at its own status:
// the store's body as it came when the error relays one, else the error as
// @yaks/api says it. A failure raised here is thrown on to the entry that
// reached this door (defects.ts `refusing`), never answered as the caller's
// mistake.
let refused = (e: unknown, tags: Record<string, string>) => {
  let status = refusing(e, tags)
  let body = (e as { body?: unknown } | null)?.body
  return new Response(
    typeof body == 'string' ? body : JSON.stringify(refusal(e)),
    { status, headers: { 'content-type': 'application/json' } },
  )
}

// The fleet's mutation envelope holds bundles under `entities`; the store
// speaks bundles directly. HTTP carries only the headers this door admits.
export let over = (store: Meta) => {
  let door = part(store)
  return async (req: Request): Promise<Response> => {
    let url = new URL(req.url)
    if (
      url.pathname == '/whereabouts' && req.method == 'GET' &&
      req.headers.get('x-yak-kernel') == '1' && store.door
    ) {
      return store.door(url.pathname + url.search, {}, KERNEL)
    }
    if (req.method == 'GET' && req.headers.has(EPOCH) && store.door) {
      return store.door(url.pathname + url.search, {}, {
        ...req.headers.has(STATIC_QUERY) ? { [STATIC_QUERY]: '1' } : {},
      })
    }
    if (
      ['/trash', '/trash/restore', '/trash/purge', '/trash/purge-entities']
        .includes(url.pathname)
    ) {
      if (req.headers.get('x-yak-kernel') != '1') return notFound()
      try {
        if (url.pathname == '/trash' && req.method == 'GET') {
          return Response.json(
            await door.trash(
              url.searchParams.has('eid')
                ? url.searchParams.getAll('eid')
                : undefined,
              trashPage(url),
            ),
          )
        }
        if (req.method != 'POST') return notFound()
        let { id, eids } = await req.json() as { id: string; eids: string[] }
        if (url.pathname == '/trash/purge-entities') {
          await door.purgeTrashEntities(eids)
          return Response.json({ ok: true })
        }
        if (url.pathname == '/trash/restore') {
          return Response.json(
            await door.restoreTrash(id, eids, forwarded(req)),
          )
        }
        if (url.pathname != '/trash/purge') return notFound()
        await door.purgeTrash(id, eids)
        return Response.json({ ok: true })
      } catch (e) {
        return refused(e, { request: 'directory trash' })
      }
    }
    if (url.pathname == '/apply' && req.method == 'POST') {
      try {
        let sent = await req.json() as { entities?: Bundle[] }
        let headers = forwarded(req)
        let key = req.headers.get(IDEMPOTENCY)
        if (key) headers[IDEMPOTENCY] = key
        if (req.headers.get('x-yak-kernel') == '1') {
          headers['x-yak-kernel'] = '1'
        }
        return Response.json(await door.apply(sent.entities ?? [], headers))
      } catch (e) {
        return refused(e, { request: 'directory /apply' })
      }
    }
    if (url.pathname != '/query' || req.method != 'GET') return notFound()
    try {
      // The line as the directory's own client wrote it (`over`), whole.
      let body = await door.query(
        whole(url.searchParams.get('q') ?? ''),
        !!req.headers.get(FRESH),
      )
      return new Response(body, {
        headers: { 'content-type': 'application/json' },
      })
    } catch (e) {
      return refused(e, { request: 'directory /query' })
    }
  }
}

/** The part, over the directory's own store. The env it asks for is the one
 * binding it reads, so a caller holding the namespace and nothing else — a
 * Store object metering a letter (metered.ts `metering`) — can call it too. */
export let fetch = (
  req: Request,
  store: Meta,
  direct: () => Door,
  scope: 'shared' | 'invocation' = 'shared',
): Promise<Response> => {
  let url = new URL(req.url)
  let repairing = req.method == 'POST' && url.pathname == MEND_PATH
  // The serving-copy reader needs the revision captured beside the actual
  // directory read, not a revision fetched after the answer. Bypass part's TTL.
  if (
    repairing || req.method == 'GET' &&
      (req.headers.get(EPOCH) == '1' || req.headers.get(STATIC_QUERY) == '1')
  ) {
    let q = url.searchParams.get('q') ?? ''
    let path = repairing
      ? MEND_PATH
      : url.pathname == READS
      ? READS + url.search
      : `/query?q=${encodeURIComponent(q)}${
        req.headers.has(MEND) ? '&mend=1' : ''
      }`
    let init = repairing ? { method: 'POST' } : {}
    let headers = {
      ...repairing ? KERNEL : {},
      ...req.headers.get(STATIC_QUERY) == '1' ? { [STATIC_QUERY]: '1' } : {},
      ...req.headers.has(PAGE_ROUTE)
        ? { [PAGE_ROUTE]: req.headers.get(PAGE_ROUTE)! }
        : {},
    }
    // The caller has already gathered its reads in this invocation. An
    // authorization recheck must be able to send even if another invocation
    // ended before dispatching its batch.
    return scope == 'invocation'
      ? direct().consume(
        path,
        (answer) => waiting('directory_body_wait', () => received(answer)),
        { ...init, signal: req.signal },
        headers,
      )
      : (store.door ?? direct())(path, init, headers)
  }
  return over(store)(req)
}

// A write the kernel makes ABOUT the directory rather than for a person: the
// hourly meter (usage.ts), a letter counted as it goes or arrives (meter.ts
// `counted`) and the plan a space is on, which are the
// platform's word and never a person's. It goes straight at the meta store
// carrying the kernel flag — `fetch` above forwards only what vouches for a
// person, so that flag can never arrive from outside — and empties the cache,
// because what it just changed is what the next read answers.
export let stamp = async (
  store: Meta,
  mutation: { entities: Bundle[] },
  opts: { stamp?: boolean; actor?: Actor } = {},
) => {
  knownOptions(opts, ['stamp', 'actor'])
  let { actor, ...apply } = opts
  let headers = {
    ...KERNEL,
    ...(actor?.by ? { 'x-yak-person': actor.by } : {}),
    ...(actor?.via ? { 'x-yak-via': actor.via } : {}),
  }
  let applied = await store.apply(mutation.entities, headers, apply)
  cleared(store)
  return applied
}

/** {@link stamp} with its directory given, as a package that writes there
 * takes it (@yaks/admin/action `Write`). */
export let stamping = (env: { STORE: Namespace }) =>
(
  mutation: { entities: Bundle[] },
  opts: { stamp?: boolean; actor?: Actor } = {},
) => stamp(store, mutation, opts)

// `stamp` for rows that each stand alone, like the meter's readings, a page
// at a time (`PAGED`): each page is a write of its own, and the requests
// waiting on the directory are answered between them. The directory computes
// one write whole, so a write of thousands of rows is a stall: the hourly
// meter's readings, written in one, held a request 2,291 ms (bug 73244693).
export let stampInPages = async (
  store: Meta,
  entities: Bundle[],
  opts: { stamp?: boolean; actor?: Actor } = {},
) => {
  for (let i = 0; i < entities.length; i += PAGED) {
    await stamp(store, { entities: entities.slice(i, i + PAGED) }, opts)
  }
}
