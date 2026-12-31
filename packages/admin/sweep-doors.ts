// The mover's sweep door (./sweep-stores.ts, D-45640): every store the platform has,
// and one store at a time asked to rehearse its rules or to move what it owes.
// `yak admin move` walks the list and paces the asking; this door never loops
// over the platform itself, so one request reaches one store.
//
//   GET  /api/move                        every store, in the order a sweep
//                                         takes them: the app stores, their
//                                         samples and their visitors' stores,
//                                         the git object store, then the
//                                         directory
//   POST /api/move?store=<name>&rehearse=1  that store's rehearsal, of every
//                                         rule or the one `rule` names
//   POST /api/move?store=<name>           that store woken to move what it
//                                         owes, and where each rule stands
//   GET  /api/account?address=<address>     what erasing that test account
//                                           would take
//   DELETE /api/account?address=<address>   trash it, preserving its work
//   POST /api/account?address=<address>     restore its account record
//   GET  /api/operator-copy                 every space
//   POST /api/operator-copy?space=<eid>     a page of that space's Operator
//                                           store (@yaks/durable-object/copy-door)
//   POST /api/operator-graph?space=<slug>  that space's Operator store:
//                                           {q} queried, or {bundles, check}
//                                           applied as the admin
//   POST /api/operator-graph?store=yak/git  the Git object store: {q} alone,
//                                           never a write
//   GET  /api/store-copy                    every app's store, its sample's
//                                           and its visitors'
//   POST /api/store-copy?store=<name>       a page of that store
//   GET  /api/graves?since=<t>&until=<t>    a page of the directory's
//                                           tombstones, each with what still
//                                           tells of it (@yaks/admin/graves);
//                                           `after` continues
//   GET  /api/uses?app=<space>/<app>        the words that app borrows, each
//                                           to the slug of its home, with
//                                           its own and each home's access
//
// The gate is the one the fee answers to (@yaks/billing): an owner of the
// platform's own space, read off a website session or an OAuth token. A store is named by the
// kernel, never by a caller, so a name no store holds is refused
// rather than waking an object nobody made. A copy asks its store's plan
// first, and only that ask looks its store up: a copy takes a page per
// request, and a listing per page read the whole directory each time. A table
// page goes straight to the object, which answers only a
// table its file holds.
import { mode } from '@yaks/member'
import { backfill, VIDEO_POSTERS } from '@yaks/blob/poster-backfill'
import { queuePoster } from '@yaks/blob/stream-posters'
import { untrashAccount } from '@yaks/directory/account-trash'
import type { CopyAsk as Asked } from '@yaks/durable-object'
import { COPY } from '@yaks/durable-object/copy-door'
import type { Door } from '@yaks/durable-object/door'
import { LEAVE, WHERE } from '@yaks/durable-object/relocate-paths'
import { ICONS } from '@yaks/model/app-icon'
import { GRAPH, type Graphed } from '@yaks/operator/operator-graph'
import { r2RawObjects } from '@yaks/platform/bucket'
import { vouched, type Who } from '@yaks/platform/caller'
import type { Directory } from '@yaks/platform/directory-client'
import type { App, Space } from '@yaks/platform/directory-types'
import { DIRECTORY, PLATFORM_STORE } from '@yaks/platform/names'
import { GIT, GIT_STORE } from '@yaks/store/door'
import { KERNEL, type Meta, metaOf } from '@yaks/store/meta'
import { inspect } from '@yaks/store/store-inspect'
import { caught } from '@yaks/workerd/defects'
import { audit } from './action.ts'
import { graves } from './graves.ts'
import {
  fleetStores,
  moveStore,
  PATH,
  type SweepStores,
} from './sweep-stores.ts'

export let RELOCATE_PATH = '/api/relocate'
export let IDLE_PATH = '/api/idle-spaces'
export let ACCOUNT_PATH = '/api/account'
export let OPERATOR_PATH = '/api/operator-copy'
export let OPERATOR_GRAPH_PATH = '/api/operator-graph'
export let STORE_COPY_PATH = '/api/store-copy'
export let GRAVES_PATH = '/api/graves'
export let USES_PATH = '/api/uses'
export let ARCHIVES_PATH = '/api/sandbox-archives'

/** Every path {@link sweepDoor} answers. */
export let SWEEP_PATHS: string[] = [
  PATH,
  IDLE_PATH,
  ACCOUNT_PATH,
  RELOCATE_PATH,
  OPERATOR_PATH,
  STORE_COPY_PATH,
  GRAVES_PATH,
  USES_PATH,
  ARCHIVES_PATH,
  OPERATOR_GRAPH_PATH,
  ICONS,
  VIDEO_POSTERS,
]

type Closing = {
  person: string
  trashed: boolean
  spaces: { slug: string }[]
  seats: { slug: string }[]
}

/** What a host lends the platform owner's doors. */
export type SweepHost = Omit<SweepStores, 'meta'> & {
  meta: () => Meta
  /** who asks, at the role `role` finds for a person */
  who: (
    req: Request,
    role: (person: string) => ReturnType<Directory['role']>,
  ) => Promise<Who>
  appStore: (space: Space, app: App) => Door
  /** a space's Operator object */
  builder: (space: string) => (
    make: () => Request,
    options?: { readOnly?: boolean; replayable?: boolean },
  ) => Promise<Response>
  /** what erasing an account would take, or null where there is none */
  closing: (dir: Directory, address: string) => Promise<Closing | null>
  /** puts an account in the trash */
  closed: (
    dir: Directory,
    address: string,
    who: Who,
  ) => Promise<{ pending?: boolean } | null>
  /** the page that erases a trashed account for good */
  purge: (space: string, person: string) => string
  /** the spaces nobody has used for a while */
  abandoned: () => Promise<string[]>
  icons: (req: Request, dir: Directory, who: Who) => Promise<Response>
  /** the archives the sandbox object of this id names, or null for no such
   * object */
  archives: (id: string) => Promise<object | null>
  blobs: Parameters<typeof backfill>[0] & Parameters<typeof r2RawObjects>[0]
  posters: Parameters<typeof queuePoster>[0]
}

let json = (status: number, code: string, message: string) =>
  Response.json({ error: { code, message } }, { status })

let account = async (
  req: Request,
  host: SweepHost,
  dir: Directory,
  who: Who,
) => {
  if (!['GET', 'DELETE', 'POST'].includes(req.method)) {
    return json(405, 'method_not_allowed', 'read, trash or restore an account')
  }
  // By address, or by eid an account whose row has none left
  // (@yaks/directory/account-trash `account`).
  let asked = new URL(req.url).searchParams
  let address = asked.get('address') ?? asked.get('person') ?? ''
  // The caller first, so nobody learns from the answer who has an account.
  let self = req.method == 'DELETE' && !!who.person &&
    await dir.emailAt(who.person) == address
  if (who.role != 'owner' && !self) {
    return json(403, 'not_owner', 'an account is erased by an owner of yak')
  }
  let at = await host.closing(dir, address)
  if (!at) {
    return json(404, 'no_account', `no account is ${address || '(nothing)'}`)
  }
  if (req.method == 'POST') await untrashAccount(dir, at.person, who)
  let platform = await dir.platform()
  let result = req.method == 'DELETE'
    ? await host.closed(dir, address, who)
    : null
  return Response.json({
    address,
    erased: false,
    trashed: req.method == 'DELETE' || req.method == 'GET' && at.trashed,
    restored: req.method == 'POST',
    ...platform && (req.method == 'DELETE' || at.trashed
      ? {
        purge: host.purge(platform.slug, at.person),
      }
      : {}),
    ...(result?.pending ? { pending: true } : {}),
    spaces: at.spaces.map((s) => s.slug),
    seats: at.seats.map((s) => s.slug),
  }, { headers: { 'cache-control': 'private, no-store' } })
}

// A store's move to a new object (relocate.ts), the directory's unless
// `store=<handle>` names an app's: `?where=<name>&colo=ORD` reaches the object
// of that name from a Worker in that colo and says where it stands.
// `?prepare=<name>` copies the store there while it serves, `?to=<name>`
// finishes the copy in a short hold and hands every request on, and `?back=1`
// returns them, for a new object that can't serve. An app's store, once handed
// on, is named by its new object in the directory (`app.store`), so callers go
// straight there, and the old object forgets its rows.
let relocating = async (
  req: Request,
  host: SweepHost,
  dir: Directory,
  who: Who,
): Promise<Response> => {
  let url = new URL(req.url)
  let where = url.searchParams.get('where')
  let colo = (req as { cf?: { colo?: string } }).cf?.colo ??
    req.headers.get('cf-ray')?.split('-')[1]
  if (where) {
    if (colo != url.searchParams.get('colo')) {
      return json(409, 'wrong_colo', `this Worker is in ${colo}`)
    }
    let r = await host.store({ kind: 'app', name: where })(WHERE, {}, KERNEL)
    return Response.json({ worker: colo, ...await r.json() as object }, {
      status: r.status,
    })
  }
  let asked = [...url.searchParams].filter(([k]) =>
    k == 'to' || k == 'prepare' || k == 'back'
  )
  if (!asked.length) return json(400, 'arguments', 'name where, prepare or to')
  let store = url.searchParams.get('store') ?? PLATFORM_STORE
  let app = store == PLATFORM_STORE ? null : await appAt(dir, store)
  if (store != PLATFORM_STORE && !app) {
    return json(404, 'no_store', `no app's store is ${store}`)
  }
  let leave = (query: [string, string][]) =>
    host.store(app ? { kind: 'app', name: store } : DIRECTORY)(
      `${LEAVE}?${new URLSearchParams(query)}`,
      { method: 'POST' },
      KERNEL,
    )
  let r = await leave(asked)
  if (!app || !r.ok || !url.searchParams.has('to')) return r
  let { to } = await r.clone().json() as { to: string }
  await dir.stamp(
    { entities: [{ entity: { eid: app.eid }, app: { store: to } }] },
    vouched(who),
  )
  let forgot = await leave([['forget', '1']])
  if (!forgot.ok) return forgot
  return Response.json({
    ...await r.json() as object,
    app: app.eid,
    forgot: true,
  })
}

// Whether a copy's ask is its store's plan, the one ask that reads the
// listing.
let planned = (body: string) =>
  (JSON.parse(body || '{}') as Asked).table == null

// A space's Operator store read out (@yaks/durable-object/copy-door), for a rehearsal on
// a copy: GET lists every space, and a POST naming `space=<eid>` is that
// space's Builder answering the asked page. A plan asked of a space the
// directory does not hold wakes no object.
let copying = async (
  req: Request,
  host: SweepHost,
  dir: Directory,
  who: Who,
): Promise<Response> => {
  let listed = async () =>
    (await dir.all()).map(({ eid, slug }) => ({ eid, slug }))
  if (req.method == 'GET') {
    return Response.json(await listed(), {
      headers: { 'cache-control': 'private, no-store' },
    })
  }
  if (req.method != 'POST') {
    return json(405, 'method_not_allowed', 'list the spaces, or post to one')
  }
  let space = new URL(req.url).searchParams.get('space') ?? ''
  let body = await req.text()
  let plan = planned(body)
  // One space looked up, not every space listed: a sweep plans each space
  // in turn, and a listing a plan read the whole directory per space.
  if (plan && !(space && await dir.at(space))) {
    return json(404, 'no_space', `no space is ${space || '(nothing)'}`)
  }
  // A copy of a space is one act, recorded at its plan, as graves records
  // only its first page: a sweep takes a page per 2,000 rows, and a record a
  // page wrote tens of thousands of entities to the directory in an hour.
  if (plan) {
    await audit(host.write, who, { operation: 'operator_copy', space })
  }
  // A page is a read: it is taken whole inside the retry that asked it, so a
  // body cut off on its way from the object is asked again, and the answer
  // leaves with its length, never as a stream that can end early behind a 200
  // (bug 756bd62283).
  return await host.builder(space)(
    () =>
      new Request(`https://builder${COPY}`, {
        method: 'POST',
        headers: { 'x-yak-kernel': '1', 'content-type': 'application/json' },
        body,
      }),
    { readOnly: true },
  )
}

// A space's Operator store queried, or written as the admin: its rules,
// journal and trash hold, and a write is audited.
let graphing = async (
  req: Request,
  host: SweepHost,
  dir: Directory,
  who: Who,
): Promise<Response> => {
  if (req.method != 'POST') {
    return json(405, 'method_not_allowed', "query or write a space's Operator")
  }
  let params = new URL(req.url).searchParams
  let asked = await req.json() as Graphed
  // The Git store holds ids, sizes and marks. Only @yaks/git writes it.
  if (params.get('store') == GIT_STORE) {
    if (asked.bundles || !asked.q) {
      return json(400, 'read_only', `${GIT_STORE} is only read here: send q`)
    }
    return Response.json(
      await metaOf(host.store(GIT)).query(asked.q as never),
      { headers: { 'cache-control': 'private, no-store' } },
    )
  }
  let slug = params.get('space') ?? ''
  let space = slug ? await dir.space(slug) : null
  if (!space) return json(404, 'no_space', `no space is ${slug || '(nothing)'}`)
  if (asked.bundles && !asked.check) {
    await audit(host.write, who, {
      operation: 'operator_apply',
      space: space.eid,
    })
  }
  let body = JSON.stringify({ ...asked, by: who.person })
  return await host.builder(space.eid)(
    () =>
      new Request(`https://builder${GRAPH}`, {
        method: 'POST',
        headers: { 'x-yak-kernel': '1', 'content-type': 'application/json' },
        body,
      }),
    asked.bundles ? { replayable: false } : { readOnly: true },
  )
}

// The app whose own store this handle names, never a sample's.
let appAt = async (dir: Directory, store: string) => {
  let found = await dir.stored(store)
  return found && !found.sample ? found.app : null
}

// An app's store read out the same way: GET lists every app's store, its
// sample's and its visitors' (`stores`), and a POST naming `store=<name>` is
// that store's object answering the asked page from its file as it stands.
// A plan asked of a name no store holds wakes no object, and neither the
// git store nor the directory is an app's.
let storeCopying = async (req: Request, host: SweepHost): Promise<Response> => {
  let listed = async () =>
    (await fleetStores(host).list()).filter((s) =>
      s.store != GIT_STORE && s.store != PLATFORM_STORE
    )
  if (req.method == 'GET') {
    return Response.json(await listed(), {
      headers: { 'cache-control': 'private, no-store' },
    })
  }
  if (req.method != 'POST') {
    return json(405, 'method_not_allowed', 'list the stores, or post to one')
  }
  let name = new URL(req.url).searchParams.get('store') ?? ''
  let body = await req.text()
  let refused = name == GIT_STORE || name == PLATFORM_STORE ||
    planned(body) && !(await fleetStores(host).named(name))
  if (refused) {
    return json(404, 'no_store', `no app's store is ${name || '(nothing)'}`)
  }
  return await host.store({ kind: 'app', name })(COPY, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body,
  }, KERNEL)
}

// The directory's graves laid in a window (@yaks/admin/graves), a page of
// its tombstones at a time. A window that is not one is the caller's to fix.
let buried = async (
  req: Request,
  host: SweepHost,
  who: Who,
): Promise<Response> => {
  if (req.method != 'GET') {
    return json(405, 'method_not_allowed', 'read the graves')
  }
  let asked = new URL(req.url).searchParams
  let after = asked.get('after')
  let window = {
    since: asked.get('since') ?? '',
    until: asked.get('until') ?? new Date().toISOString(),
    after: after == null ? undefined : Number(after),
  }
  let dir = host.meta()
  try {
    let page = await graves({
      buried: async (w) =>
        (await inspect(host.store(DIRECTORY), {
          deletions: { ...w, eids: true },
        })).deletions!,
      query: (q) => dir.query(q as never),
      trash: (eids, page) => dir.trash!(eids, page),
    }, window)
    // A walk is recorded once, at its first page.
    if (window.after == null) {
      await audit(host.write, who, { operation: 'graves' })
    }
    return Response.json(page, {
      headers: { 'cache-control': 'private, no-store' },
    })
  } catch (e) {
    if (!(e instanceof RangeError)) throw e
    return json(400, 'window', e.message)
  }
}

// One app's wiring to its siblings: its store's `uses` slot, every word it
// borrows to the slug of the app that homes it, beside its own access and
// each home's, whether its release built a worker (null where none recorded
// it), and how many people hold a grant on it without a seat in its space.
// The directory and the declaration slot answer it, so no store is queried
// for a word, and no row and no home's own words leave it.
let using = async (
  req: Request,
  host: SweepHost,
  dir: Directory,
  who: Who,
): Promise<Response> => {
  if (req.method != 'GET') {
    return json(405, 'method_not_allowed', "read an app's uses")
  }
  let at = new URL(req.url).searchParams.get('app') ?? ''
  let [s, a, ...rest] = at.split('/')
  let space = s && a && !rest.length ? await dir.space(s) : null
  let app = space ? await dir.app(space, a) : null
  if (!space || !app) {
    return json(404, 'no_app', `no app is ${at || '(nothing)'}`)
  }
  await audit(host.write, who, {
    operation: 'uses',
    space: space.eid,
    target: app.eid,
  })
  let r = await host.appStore(space, app)('/uses', {}, KERNEL)
  if (!r.ok) throw new Error(`${at} /uses: ${await r.text()}`)
  let uses = await r.json() as Record<string, string>
  let homes = Object.fromEntries(
    await Promise.all(
      [...new Set(Object.values(uses))].map(async (slug) => {
        let home = await dir.app(space, slug)
        return [slug, home ? mode(home.access) : null] as const
      }),
    ),
  )
  let { held } = await dir.people([space.eid])
  let seated = new Set(
    held.filter((h) => h.held == 'seat').map((h) => h.person),
  )
  let grantees = new Set(
    held.filter((h) =>
      h.held == 'grant' && h.on == app.eid && !seated.has(h.person)
    ).map((h) => h.person),
  ).size
  return Response.json({
    app: at,
    access: mode(app.access),
    worker: app.worker == null ? null : !!app.worker,
    grantees,
    uses,
    homes,
  }, { headers: { 'cache-control': 'private, no-store' } })
}

// One page of the platform's videos queued for their posters.
let posters = async (req: Request, host: SweepHost): Promise<Response> => {
  if (req.method != 'POST') {
    return json(
      405,
      'method_not_allowed',
      'Post to backfill a page of video posters',
    )
  }
  let asked = new URL(req.url).searchParams
  let queue = queuePoster(host.posters)
  if (!queue) throw new Error('Missing video poster binding')
  return Response.json(
    await backfill(
      host.blobs,
      r2RawObjects(host.blobs),
      queue,
      ({ key }, error) => caught(error, { request: VIDEO_POSTERS, blob: key }),
      {
        after: asked.get('after') ?? undefined,
        limit: Number(asked.get('limit') ?? 96),
      },
    ),
    { headers: { 'cache-control': 'private, no-store' } },
  )
}

// Which archives a sandbox's object names (@yaks/sandbox/held), by the id they
// are kept under in the bucket.
let archives = async (req: Request, host: SweepHost): Promise<Response> => {
  if (req.method != 'GET') {
    return json(405, 'method_not_allowed', "read a sandbox's archives")
  }
  let id = new URL(req.url).searchParams.get('id') ?? ''
  let held = /^[0-9a-f]{64}$/.test(id) ? await host.archives(id) : null
  return held
    ? Response.json(held, { headers: { 'cache-control': 'private, no-store' } })
    : json(404, 'no_sandbox', `no sandbox is ${id || '(nothing)'}`)
}

let idling = async (
  req: Request,
  host: SweepHost,
  dir: Directory,
): Promise<Response> => {
  if (req.method != 'GET') {
    return json(405, 'method_not_allowed', 'read the idle spaces')
  }
  let idle = new Set(await host.abandoned())
  return Response.json(
    (await dir.all()).filter((space) => idle.has(space.eid))
      .map(({ eid, slug }) => ({ eid, slug })),
    { headers: { 'cache-control': 'private, no-store' } },
  )
}

/** Answers one of {@link SWEEP_PATHS} for an owner of the platform's own
 * space. An account is also its own person's to close. */
export let sweepDoor = async (
  req: Request,
  host: SweepHost,
): Promise<Response> => {
  let dir = host.directory()
  let platform = await dir.platform()
  if (!platform) {
    return json(503, 'no_platform', 'the directory has not seeded yet')
  }
  let who = await host.who(req, (person) => dir.role(platform, person))
  let path = new URL(req.url).pathname
  if (path == ACCOUNT_PATH) return await account(req, host, dir, who)
  if (who.role != 'owner') {
    return json(403, 'not_owner', `a sweep is an owner of ${platform.slug}'s`)
  }
  switch (path) {
    case VIDEO_POSTERS:
      return await posters(req, host)
    case ICONS:
      return await host.icons(req, dir, who)
    case IDLE_PATH:
      return await idling(req, host, dir)
    case RELOCATE_PATH:
      return await relocating(req, host, dir, who)
    case OPERATOR_PATH:
      return await copying(req, host, dir, who)
    case OPERATOR_GRAPH_PATH:
      return await graphing(req, host, dir, who)
    case STORE_COPY_PATH:
      return await storeCopying(req, host)
    case GRAVES_PATH:
      return await buried(req, host, who)
    case ARCHIVES_PATH:
      return await archives(req, host)
    case USES_PATH:
      return await using(req, host, dir, who)
  }
  return await moveStore(req, who, host)
}
