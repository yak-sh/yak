import { lentStore, PLATFORM_OBJECT } from './machine.ts'
import { gitLoan } from '@yaks/directory/directory-git'
import { type Row } from '@yaks/platform/directory-row'
import { directoryDelivery } from './directory-delivery.ts'
import { trashDoor } from '@yaks/store/graph-trash'
// Directory decisions over rows in memory. App Stores stay behind their own
// namespace, so a test of a route need not install the platform's Store.
import {
  answers,
  type Bundle,
  type Graph,
  graph,
  signed,
  type Storage,
} from '@yaks/graph'
import type { Vocab } from '@yaks/vocab'
import { batch, bundles, type Line, line, whole } from '@yaks/query'
import { secrets } from '@yaks/secrets'
import { effects, type Handlers } from '@yaks/effects'
import { sending } from '@yaks/mail'
import { outgoing } from './post.ts'
import { posts } from './config.ts'
import { cleanup } from '@yaks/testing'
import { plugins as trash } from '@yaks/directory/trash-graph'
import { plugins as meter } from '@yaks/billing/meter-graph'
import { plugins as trials } from '@yaks/billing/plan-trial-graph'
import { pageWhereabouts } from '@yaks/notify/whereabouts'
import { plugins as signin } from '@yaks/identity/graph'
import { plugins as owning } from '@yaks/directory/directory-graph'
import { seating } from '@yaks/directory/seats-effects'
import { seats } from './upkeep.ts'
import { waits } from './wake.ts'
import { vaultOf } from '@yaks/connections/vault'
import { bare } from '@yaks/store/lent'
import { ram } from '@yaks/ram'
import { directoryComputed } from '@yaks/directory/directory-derived'
import { refusal } from '@yaks/api'
import { status } from '@yaks/graph/errors'
import { assertEquals } from '@std/assert'
import { stale, useUntil } from './used.ts'
import { doorOf, GIT_STORE, WAKE } from '@yaks/store/door'
import { DIRECTORY, PLATFORM_STORE } from '@yaks/platform/names'
import {
  EPOCH,
  fenceTurns,
  READS,
  type ServingCopyDoor,
} from '@yaks/directory/directory-copy'
import type { Env, Vars } from './env.ts'
import { vouchOf } from '@yaks/member/app-authority'
import {
  directoryOf,
  directoryRows,
  part,
  whereaboutsAsked,
} from './directory.ts'
import { type Meta, metaOf } from '@yaks/store/meta'
import { gitVocab, platformVocab } from './vocab.ts'
import { bindings } from './binding-probe.ts'
import {
  checkedInline,
  EIDS_INLINE,
  filterReply,
} from '@yaks/directory/directory-eid-filter'

let vocab = platformVocab()

type Composition = {
  handlers?: (env: Env, graph: Graph) => Handlers
  copy?: ServingCopyDoor
  storage?: (vocab: Vocab) => Storage
}

/** The directory's graph and wire, with optional effect handlers drained in memory. */
export let rows = (
  env: Partial<Env> = {},
  handlers?: (graph: Graph) => Handlers,
  copy?: ServingCopyDoor,
  storage?: Composition['storage'],
) => {
  let g = graph({
    vocab,
    storage: storage?.(vocab) ?? ram(vocab, { computed: directoryComputed }),
  })
  g.use(
    secrets(vaultOf(env), (rows) => g.apply(rows, { trusted: true }), vocab),
  )
  let options = { store: bare(PLATFORM_STORE, {}) }
  for (
    let plugin of [
      ...trash(),
      ...meter(undefined, options),
      ...trials(undefined, { ...options, paidStatus: 'active' }),
      ...owning(undefined, {
        store: {
          ...options.store,
          directory: directoryDelivery(env),
          now: () => env.CLOCK?.now() ?? Date.now(),
        },
      }),
      ...signin(undefined, options),
    ]
  ) g.use(plugin)
  let failures: unknown[] = []
  // The platform's letters leave as the directory's pool sends them
  // (config.ts), through the sender the env selects, beside whatever effects
  // a test asks for.
  let fx = effects(vocab, {
    defer: true,
    report: (error) => void failures.push(error),
    write: (rows) => g.apply(rows, { trusted: true }),
  })
  g.use(fx)
  fx.handle({
    mail_post: sending({
      sender: outgoing(env, {}, posts.platform),
      report: (error) => void failures.push(error),
    }),
    // A space's Operator is told of its seats through whatever BUILDER the env
    // holds as the run starts.
    ...seating(seats(env as Env), waits),
    ...handlers?.(g),
  })
  cleanup(() => fx.stop())
  let revision = 0
  let { fenced } = fenceTurns()
  let apply = async (entities: Bundle[], req: Request, stamp = true) => {
    let v = vouchOf(req)
    let actor = v.person || v.via
      ? {
        ...(v.person ? { by: v.actor ?? v.person } : {}),
        ...(v.via ? { via: v.via } : {}),
      }
      : null
    let bundles = signed(entities, actor)
    let write = async (at = revision) => {
      let out = await g.apply(bundles, {
        trusted: req.headers.get('x-yak-kernel') == '1',
        stamp,
      })
      revision = at
      return out
    }
    let out = copy
      ? await fenced(copy, write, () => revision, env.CLOCK)
      : await write()
    await fx.work(g)
    await fx.idle()
    if (failures.length) throw failures.shift()
    return out
  }
  let fetch = async (req: Request): Promise<Response> => {
    let url = new URL(req.url)
    let headers = { [EPOCH]: String(revision) }
    try {
      if (url.pathname == '/trash' || url.pathname.startsWith('/trash/')) {
        return trashDoor(req, g, true)
      }
      if (url.pathname == '/whereabouts') {
        assertEquals(req.method, 'GET')
        assertEquals(req.headers.get('x-yak-kernel'), '1')
        let people = await whereaboutsAsked(req)
        let history = await dir.whereabouts(people)
        let now = env.CLOCK?.now() ?? Date.now()
        return Response.json(people.flatMap((person) =>
          pageWhereabouts(
            history.filter((row) => row.whereabouts?.person == person),
            person,
            [],
            now,
          )
        ))
      }
      if (url.pathname == '/used') {
        assertEquals(req.method, 'POST')
        assertEquals(req.headers.get('x-yak-kernel'), '1')
        let { eid, word } = await req.json() as { eid: string; word?: string }
        let mark = word == 'changed' || word == 'errored' ? word : 'used'
        let [row] = await g.read(line`.entity.eid=${eid} ?${mark}`)
        if (!row) return Response.json({}, { status: 404 })
        if (stale((row[mark] as { at?: string } | undefined)?.at)) {
          await g.apply([{
            entity: { eid },
            [mark]: { at: new Date().toISOString() },
          }], { trusted: true, stamp: false })
        }
        return Response.json({ at: useUntil() })
      }
      if (url.pathname == '/eids' && req.method == 'GET') {
        let apps = (url.searchParams.get('apps') ?? '').split(',')
        let rows = await g.read(line`.entity.eid=${apps} ?eids`)
        return Response.json(filterReply(rows, url.searchParams.has('inline')))
      }
      if (url.pathname == '/eids') {
        assertEquals(req.method, 'POST')
        assertEquals(req.headers.get('x-yak-kernel'), '1')
        let { eid, store, filter, inline } = await req.json() as {
          eid: string
          store: string
          filter: string | null
          inline?: string
        }
        let [row] = await g.read(line`.entity.eid=${eid} ?app`)
        if ((row?.app as { store?: string } | undefined)?.store != store) {
          return Response.json({}, { status: 404 })
        }
        let eids = filter
          ? { filter, inline: checkedInline(filter, inline) }
          : null
        await g.apply([{ entity: { eid }, eids }], {
          trusted: true,
          stamp: false,
        })
        return new Response(null, {
          status: 204,
          headers: { [EIDS_INLINE]: '1' },
        })
      }
      if (url.pathname == READS) {
        return Response.json(
          await Promise.all(
            url.searchParams.getAll('q').map(async (q) => ({
              status: 200,
              epoch: String(revision),
              // The line as the directory's own client wrote it, whole.
              body: JSON.stringify(await g.read(whole(q))),
            })),
          ),
          { headers },
        )
      }
      if (url.pathname == '/query') {
        // A line of several bundles is answered a set each, as the Store's
        // own door answers it (@yaks/api `ask`).
        let q = url.searchParams.get('q') ?? ''
        let said = bundles(q)
        return Response.json(
          said.length > 1
            ? await answers(g, batch(said))
            : await g.read(whole(q)),
          { headers },
        )
      }
      if (url.pathname == '/apply' && req.method == 'POST') {
        let out = await apply(
          await req.json() as Bundle[],
          req,
          url.searchParams.get('stamp') != '0',
        )
        return Response.json(out, { headers })
      }
      throw new Error(
        `Unhandled directory fixture request: ${req.method} ${url.pathname}`,
      )
    } catch (e) {
      return Response.json(refusal(e), { status: status(e), headers })
    }
  }
  let meta: Meta = {
    door: doorOf(fetch, DIRECTORY),
    query: async (q) => await g.read(q as Line),
    apply: (entities, headers = {}, opts = {}) =>
      apply(
        entities,
        new Request('http://directory/apply', { headers }),
        opts.stamp !== false,
      ),
  }
  let retained = metaOf(meta.door!)
  meta.trash = retained.trash
  meta.restoreTrash = retained.restoreTrash
  meta.purgeTrash = retained.purgeTrash
  meta.purgeTrashEntities = retained.purgeTrashEntities
  let local = part(meta)
  let dir = directoryRows({
    git: gitLoan(lentStore(env)),
    query: async (q) =>
      (await g.read(q) as Row[]).map((row) => ({
        ...row,
        policy: { revision },
      })),
    apply: local.apply,
    trash: local.trash,
    restoreTrash: local.restoreTrash,
    purgeTrash: local.purgeTrash,
    purgeTrashEntities: local.purgeTrashEntities,
  })
  return {
    graph: g,
    dir,
    fetch,
    // Physical storage fixtures also measure the store door's round trips.
    meta: storage ? metaOf(meta.door!) : meta,
  }
}

/** Runtime bindings with the directory's decisions served by a RAM graph.
 * Store-specific behavior keeps using the runtime's app namespace. */
export let hosting = <T extends { env: Env }>(
  scenario: T,
  { handlers, copy, storage }: Composition = {},
): T & { dir: ReturnType<typeof directoryRows> } => {
  // Copy fencing is a Store behavior; its tests retain the complete boundary.
  if (scenario.env.SERVING_COPY && !copy) {
    return Object.assign(scenario, { dir: directoryOf(scenario.env.STORE) })
  }
  let stores = scenario.env.STORE
  let words = gitVocab()
  let git = graph({ vocab: words, storage: ram(words) })
  let gitDoor = {
    fetch: async (req: Request) => {
      let url = new URL(req.url)
      if (url.pathname == WAKE) return new Response(null, { status: 204 })
      if (url.pathname == '/query') {
        return Response.json(
          await git.read(whole(url.searchParams.get('q') ?? '')),
        )
      }
      if (url.pathname == '/apply' && req.method == 'POST') {
        return Response.json(
          await git.apply(await req.json() as Bundle[], { trusted: true }),
        )
      }
      throw new Error(
        `Unhandled Git fixture request: ${req.method} ${url.pathname}`,
      )
    },
  }
  let directory: ReturnType<typeof rows>
  scenario.env.STORE = {
    idFromName: (name) => name,
    get: (name, options) => {
      switch (String(name)) {
        case PLATFORM_OBJECT:
          return { fetch: directory.fetch }
        case GIT_STORE:
          return gitDoor
        default:
          return stores.get(name, options)
      }
    },
  }
  // Effect handlers register against the namespace they will deliver to.
  // Install its closure before constructing the graph and its handlers.
  directory = rows(
    scenario.env,
    handlers && ((graph) => handlers(scenario.env, graph)),
    copy,
    storage,
  )
  scenario.env.META = directory.meta
  return Object.assign(scenario, { dir: directory.dir })
}

/** Runtime bindings with a RAM directory. */
export let platform = (
  secret: string,
  vars: Vars = {},
  composition: Composition = {},
) => hosting(bindings(secret, vars), composition)
