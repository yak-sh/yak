// The Connections page of a server whose one person keeps every connection
// (`yak serve`): the page's rows, its acts and its sign-ins, bound to that
// server's own graph, vault and bytes. yaks.app binds the same factories to its
// directory of spaces (workers/yak/connections.ts).
//
// The person stands where a space does: their connections are owned by them, so
// the one "space" here has their id, no plan, no apps and no other members.
import { memoryBucket } from '@yaks/blob/memory'
import type { Blobs, Bucket } from '@yaks/blob'
import type { Bundle, Eid, Graph } from '@yaks/graph'
import { readTrash } from '@yaks/graph/trash'
import { type Clause, type Line, line, parse, stringify } from '@yaks/query'
import { heard as toldBy } from '@yaks/platform/cookie'
import type { Meta, Space } from '@yaks/platform/directory-types'
import type { Vault } from '@yaks/secrets'
import { CallError } from '@yaks/tools/errors'
import type { Vocab } from '@yaks/vocab'
import { attempts } from './attempts.ts'
import { returnsTo } from './authorize.ts'
import { connectedServers } from './connected-mcp.ts'
import { connectionActs } from './connection-acts.ts'
import { type CatalogEnv, logoDoor } from './connection-catalog.ts'
import {
  CALLBACK,
  comp,
  type ConnectionEnv,
  connectionReads,
  type Directory,
} from './connection-reads.ts'
import { connectionSettling } from './connection-settling.ts'
import { connectionSignIn } from './connection-signin.ts'
import {
  type Act,
  type Acted,
  askOf,
  formOf,
  pageOf,
  pageRow,
} from './connections-page.ts'
import { connectionRows } from './connections-rows.ts'
import type { ConnectionsView } from './connections-view.ts'
import { CONNECTION } from './identity.ts'
import { install, known, type Read } from './integrations.ts'

/** The path of the page on a server. */
export let PAGE = '/connections'

/** What a server lends the page. */
export type Serving = {
  graph: Graph
  vocab: Vocab
  vault: Vault
  /** where icons are kept, by their hash; in memory when unset */
  blobs?: Blobs
  owner: Eid
  /** the transport a sign-in and a service's reads go over */
  fetch?: typeof fetch
}

type Env = ConnectionEnv & CatalogEnv

/** A query as `vocab` can answer it: a component it does not declare is held by
 * nothing, so asking for one selects nothing (`null`), and one asked for beside
 * the rest, asked to be absent, shown or sorted by, is left out. */
export let answerable = (vocab: Vocab, said: string): string | null => {
  let declared = (path: string[], facet: boolean) => {
    if (path[0] == 'entity') return true
    try {
      // A bare name is aimed at whether or not anything declares it.
      return !!vocab.assoc(path[0]) ||
        vocab.aim(path.join('.'), facet).every(({ comp }) =>
          comp == 'entity' || !!vocab.comp(comp)
        )
    } catch {
      return false
    }
  }
  // The clause, `true` where it always holds, `false` where it never does.
  let cut = (c: Clause): Clause | boolean => {
    if (c.kind == 'and' || c.kind == 'or') {
      let any = c.kind == 'or'
      let kept: Clause[] = []
      for (let one of c.clauses) {
        let was = cut(one)
        if (was === any) return any
        if (typeof was != 'boolean') kept.push(was)
      }
      return kept.length ? { ...c, clauses: kept } as Clause : !any
    }
    // What is shown or sorted by goes the same way: nothing holds it.
    if (c.kind == 'fields') {
      let fields = c.fields.filter((f) => declared(f.path, true))
      return fields.length ? { ...c, fields } : true
    }
    if (c.kind == 'order') {
      let value = c.value.split(',').filter((by) =>
        declared(by.replace(/^-/, '').split('.'), true)
      ).join(',')
      return value ? { ...c, value } : true
    }
    if (c.kind != 'pred') return c
    let absent = c.op == '=' && c.value?.kind == 'scalar' && c.value.raw == ''
    let facet = c.op == '!' || c.op == '?' || absent
    return declared(c.path, facet) ? c : c.op == '?' || absent
  }
  let out = cut(parse(said))
  return typeof out == 'boolean' ? null : stringify(out)
}

// A bucket over a server's bytes: an object whose key ends in its hash is kept
// there, and the rest, a service's list and logos asked again when missing, in
// memory.
let HASHED = /(?:^|\/)([0-9a-f]{64})$/
let shelf = (blobs?: Blobs): Bucket => {
  let { bucket } = memoryBucket(Date.now)
  return {
    ...bucket,
    get: async (key, options) => {
      let sha = HASHED.exec(key)?.[1]
      let bytes = sha && await blobs?.get(sha)
      if (bytes && !await bucket.head(key)) {
        await bucket.put(key, new Uint8Array(bytes))
      }
      return await bucket.get(key, options)
    },
    put: async (key, value, options) => {
      let sha = HASHED.exec(key)?.[1]
      if (sha && value instanceof Uint8Array) await blobs?.put(sha, value)
      return await bucket.put(key, value, options)
    },
  }
}

/** The page, bound to one server. */
export type ServedPage = {
  /** what the page is drawn with, and its rows, as `ask` asks it */
  view: (origin: string, ask: string) => Promise<ConnectionsView>
  rows: (origin: string, ask: string) => Promise<Bundle[]>
  /** a press on the page → what came of it */
  act: (origin: string, act: Act) => Promise<Acted>
  /** a press sent as a form of its own, an icon's file among its fields */
  sent: (origin: string, form: FormData) => Promise<Response>
  /** the return from a service's sign-in, or null for one not begun here */
  returned: (request: Request) => Promise<boolean | null>
  logo: (path: string) => Promise<Response | null>
}

/** Bind the page to a server. */
export let servedPage = (
  { graph, vocab, vault, blobs, owner, fetch }: Serving,
): ServedPage => {
  let read: Read = async (said) => {
    let q = typeof said == 'string' ? answerable(vocab, said) : null
    return q == null ? [] : await graph.read(q as Line)
  }
  // Only this package's verbs write through here, as the person.
  let apply = async (bundles: Bundle[]): Promise<Bundle[]> =>
    await graph.apply(
      bundles.map((b) => ({ ...b, $actor: { by: owner } })),
      { trusted: true },
    )
  let store: Meta = {
    query: async (said) => await read(said as Line),
    apply: (bundles) => apply(bundles),
  }

  let spaceOf = async (): Promise<Space> => {
    let [b] = await graph.get([owner])
    return {
      eid: owner,
      slug: 'home',
      store: 'home',
      title: String(comp(b, 'doc').title ?? '') || 'this server',
      operator: '',
      tier: 'pro',
      plan: null,
      budget: null,
      meter: null,
      seller: null,
      told: false,
      trashed: null,
      slugs: [],
      tunnel: null,
    }
  }
  let none = () => Promise.resolve(null)
  let dir: Directory = {
    at: async (eid) => eid == owner ? await spaceOf() : null,
    space: async (slug) => slug == 'home' ? await spaceOf() : null,
    role: (space, person) =>
      Promise.resolve(space.eid == owner && person == owner ? 'owner' : null),
    owners: () => Promise.resolve([owner]),
    // Not a space of the person's own beside others: it is all they have.
    seats: async (person) =>
      person == owner
        ? [{ space: await spaceOf(), role: 'owner', seat: owner, own: false }]
        : [],
    people: () =>
      Promise.resolve({ held: [], persons: new Map(), reviewers: new Map() }),
    nameAt: async (person) => {
      let [b] = await graph.get([person])
      return String(comp(b, 'doc').title ?? '') || null
    },
    emailAt: none,
    phoneAt: none,
    known: none,
    narrowedTo: none,
    apps: () => Promise.resolve([]),
    appAt: none,
    findApp: none,
    home: none,
    read: async (said) => await read(said as Line),
    apply: ({ entities }) => apply(entities),
    stamp: ({ entities }) => apply(entities),
    trash: async (eids, page) => await readTrash(graph, eids, undefined, page),
    purgeTrashEntities: async () => {},
  }

  let shelved = shelf(blobs)
  let envOf = (origin: string): Env => ({
    vault,
    BLOBS: shelved,
    DIRECTORY: graph,
    ORIGIN: origin,
    APEX: new URL(origin).host,
    CONNECTIONS_PAGE: PAGE,
    CONNECTION_FETCH: fetch,
  })
  let who = { person: owner, role: 'owner' as const }
  let directory = () => dir
  let nothing = () => Promise.resolve(undefined)

  let reads = connectionReads<Env>({ meta: () => store, directory })
  let settles = connectionSettling<Env>({
    ...reads,
    directory,
    mail: () => () => Promise.resolve(),
  })
  let servers = connectedServers<Env>({ ...reads, machine: none })
  let { connectionsRow } = connectionRows<Env>({
    ...reads,
    ...settles,
    directory,
    services: () => Promise.resolve([]),
    mcpPage: servers.mcpPage,
  })
  let home = (env: Env) =>
    new Response(null, {
      status: 303,
      headers: { location: `${env.ORIGIN}${PAGE}` },
    })
  let signs = connectionSignIn<Env>({
    ...reads,
    ...settles,
    ...attempts<Env>(() => store),
    directory,
    account: () => Promise.resolve(who),
    lapsed: none,
    live: () => Promise.resolve(true),
    listen: nothing,
    mailboxFor: nothing,
    // Said only to somebody other than who began a sign-in, or of a letter this
    // server never sends.
    page: (_, said) => new Response(`${said.title}. ${said.lead ?? ''}`),
    installing: {
      choose: (_, env) => Promise.resolve(home(env)),
      outside: (_, env) => Promise.resolve(home(env)),
    },
  })

  // A service sends a person back only where its client is registered to. One
  // registered elsewhere (the loopback address a terminal's sign-in uses) can't
  // finish here, so it is refused before the person is sent away.
  let signingIn: typeof signs.signingIn = async (req, env, c, ...rest) => {
    let connection = rest[2]
    let name = typeof connection == 'object' ? connection.integration : String(
      comp(
        (await read(line`.entity.eid=${connection}&.${CONNECTION}`))[0],
        CONNECTION,
      ).integration,
    )
    let i = await known(read, name)
    if (i && !i.broker && !await returnsTo(vault, read, i, c.redirect!)) {
      throw new CallError(
        'rejected',
        `${i.title ?? i.name} can't send you back to this page. ` +
          'Sign in to it from Configuration, or with `yak auth`.',
      )
    }
    return await signs.signingIn(req, env, c, ...rest)
  }
  let { connecting } = connectionActs<Env>({
    ...reads,
    ...settles,
    ...signs,
    signingIn,
    meta: () => store,
    directory,
    letterRows: () => [],
    passkeys: {
      passkeysOf: () => Promise.resolve([]),
      relying: () => {
        throw new Error('This server keeps no passkeys.')
      },
      proved: () => Promise.resolve({ why: 'This server keeps no passkeys.' }),
    },
    pageServers: (env, d, w, space) =>
      Promise.resolve(servers.pageServers(env, d, w, space)),
    sourceActed: servers.sourceActed,
    mailboxFor: nothing,
    chooseMailbox: () =>
      Promise.resolve({
        say: 'This server has no mailbox to choose.',
        no: true,
      }),
    lined: nothing,
    erasures: () => undefined,
    unlining: nothing,
    quieting: nothing,
  })

  // The integrations shipped with this package, written once per process.
  let seeded: Promise<unknown> | undefined
  let seed = () =>
    seeded ??= (async () => {
      let batch = await install(read)
      if (batch.length) await graph.apply(batch, { trusted: true })
    })().catch((error) => {
      seeded = undefined
      throw error
    })

  let press = async (origin: string, page: string, form: FormData) => {
    await seed()
    let env = envOf(origin)
    let at = new URL(PAGE, origin)
    at.search = new URL(page || '/', at).search
    return await connecting(
      new Request(at, { method: 'POST' }),
      env,
      await spaceOf(),
      who,
      form,
    )
  }

  return {
    view: async (origin, ask) => {
      let space = await spaceOf()
      return {
        person: owner,
        space: { eid: space.eid, slug: space.slug, title: space.title },
        env: {
          APEX: new URL(origin).host,
          ORIGIN: origin,
          CONNECTIONS_PAGE: PAGE,
        },
        spaces: [],
        ask: askOf(new URLSearchParams(ask)),
      }
    },
    rows: async (origin, ask) => {
      await seed()
      let row = await connectionsRow(
        envOf(origin),
        dir,
        who,
        await spaceOf(),
        ask,
      )
      let c = pageOf([row])
      if (!c) return [row]
      // Recovery keys take a passkey and a mailbox takes a space, and a server
      // has neither to offer.
      let { recovery: _, ...rest } = c
      return [pageRow(owner, ask, {
        ...rest,
        list: c.list.map((one) => ({ ...one, mailable: false })),
      })]
    },
    act: async (origin, { page, form }) => {
      let said = await press(origin, page, formOf(form))
      return said instanceof Response
        ? { go: said.headers.get('location') ?? `${origin}${PAGE}` }
        : { say: said.say, ...said.no ? { no: true } : {} }
    },
    sent: async (origin, form) => {
      let said = await press(origin, PAGE, form)
      return said instanceof Response
        ? said
        : Response.json(said, { status: said.no ? 422 : 200 })
    },
    returned: async (request) => {
      let { search, searchParams } = new URL(request.url)
      let state = searchParams.get('state')
      let held = state &&
        await attempts<Env>(() => store)
          .waiting<{ back: string }>(
            envOf('http://localhost'),
            'connect',
            state,
          )
      if (!held) return null
      // The origin the sign-in was begun at, whatever a proxy in front of this
      // server made of the return's address: the service checks it.
      let { origin } = new URL(held.back)
      let answer = await signs.callback(
        {
          env: envOf(origin),
          req: new Request(`${origin}${CALLBACK}${search}`),
          path: CALLBACK,
          space: null,
        } as Parameters<typeof signs.callback>[0],
      )
      return !!answer && !toldBy(answer.headers.get('set-cookie'))?.no
    },
    logo: (path) => logoDoor(envOf('http://localhost'), path, fetch),
  }
}
