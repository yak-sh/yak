// The app wire over a supplied graph: RAM for routing and uploads, SQLite
// for blob-backed search and private scope. Production authority and read
// seams stay shared; the Store owns installation and runtime duties.
import { writeLog } from '@yaks/sqlite/writes'
import { AsyncLocalStorage } from 'node:async_hooks'
import { api, json, refuse, subscriptions } from '@yaks/api'
import { apiDoc } from '@yaks/api/vocab'
import {
  type Actor,
  type ApplyOpts,
  type Bundle,
  type Graph,
  graph,
  type ReadOpts,
  signed,
  type Tool,
} from '@yaks/graph'
import { type Mode, personalsIn, policy } from '@yaks/member'
import { type Hibernation, sockets } from '@yaks/durable-object'
import { runner } from '@yaks/tools'
import { answerOf, toolEid } from '@yaks/tools/result'
import { ram } from '@yaks/ram'
import type { Driver } from '@yaks/sql'
import { open, type Opened } from '@yaks/sqlite/db'
import { cleanup } from '@yaks/testing'
import { assertEquals } from '@std/assert'
import { loadVocab, type Vocab, type VocabDoc } from '@yaks/vocab'
import { GIT_STORE, PLATFORM_OBJECT } from '@yaks/platform/door'
import type { Env } from './env.ts'
import { appGuard, authenticating, vouchOf } from '@yaks/platform/app-authority'
import { appDoc, appVocab } from './vocab.ts'
import { appComputed } from '@yaks/platform/manifest-words'
import { appListing, appRead } from '@yaks/platform/app-read'
import { lowering, staleGrant, vouching } from '@yaks/platform/app-writes'
import type { Hit } from '@yaks/fts'
import { kinded, naming } from '@yaks/platform/app-subs'
import { asking, screened } from '@yaks/platform/listing'

let base = appVocab()
let vocab = loadVocab([...base.docs, apiDoc], base.keywords)

export type Composition = {
  app?: { eid: string; mode: Mode; manifest: VocabDoc }
  declaration?: VocabDoc
  graph?: (vocab: Vocab) => Graph
  settled?: (graph: Graph) => Promise<void>
  tools?: (vocab: Vocab) => Tool[]
  found?: (graph: Graph, text: string, opts: ReadOpts, limit: number) => Hit[]
  sockets?: Hibernation
  /** The store's write log, which keeps its keyed writes' receipts: its own
   * SQLite where it has one, or SQLite beside rows kept in RAM (`beside`). */
  db?: () => Driver
}

/** A write log beside a store whose rows are in RAM, as a Store keeps its log
 * beside its graph. RAM's transactions are not SQLite's, so here a receipt
 * and its write do not commit as one. */
export let beside = (): Opened => open(':memory:')

export let appWire = (vocab: Vocab, name: string, composition: Composition) => {
  let g = composition.graph?.(vocab) ?? graph({
    vocab,
    storage: ram(vocab, { computed: appComputed(vocab) }),
  })
  let owned: Opened | undefined
  let db = composition.db?.() ?? (owned = beside())
  let request = new AsyncLocalStorage<Request>()
  let ignore = (row: Bundle) =>
    staleGrant(row, (person) => {
      let req = request.getStore()
      let held = req && vouchOf(req)
      return held && held.person == person ? held : undefined
    })
  if (composition.app) {
    let { eid, mode, manifest } = composition.app
    g.apply([{ entity: { eid }, access: { mode } }], { trusted: true })
    g.use(lowering(() => vocab))
    g.use(vouching({
      app: () => eid,
      authority: () => {
        let req = request.getStore()
        return req ? vouchOf(req) : undefined
      },
    }))
    g.use(appGuard(eid, vocab, manifest, {
      ignore,
      level: () => {
        let req = request.getStore()
        return req ? vouchOf(req).level : undefined
      },
    }))
  }
  let view: Graph = {
    ...g,
    apply: (rows, options) => {
      let req = request.getStore()
      return g.apply(rows, {
        ...options,
        ...req
          ? {
            trusted: req.headers.get('x-yak-kernel') == '1',
            stamp: new URL(req.url).searchParams.get('stamp') != '0',
          }
          : {},
      })
    },
  }
  let subs = subscriptions(view)
  let authenticated = authenticating(
    policy(g.storage, { ignore }),
    () => composition.app?.eid ?? null,
  )
  let authenticate: typeof authenticated = (req) =>
    request.run(req, () => authenticated(req))
  let live = composition.sockets && sockets(
    naming(subs, {
      query: (line) =>
        asking(
          line,
          screened((word) => !!vocab.comp(word), false),
          personalsIn(vocab),
        ),
      kind: (row) => kinded(vocab, row),
    }),
    composition.sockets,
  )
  let run = composition.tools && runner({
    ...g,
    apply: (rows, options) => g.apply(rows, { ...options, trusted: true }),
  }, { host: g, tools: composition.tools(vocab) })
  let read = (req: Request): ReadOpts => ({
    person: vouchOf(req).person,
    level: vouchOf(req).level,
    administrative: req.headers.get('x-yak-administrative') == '1',
  })
  let serve = api({
    writes: writeLog(db),
    graph: view,
    subs,
    authenticate,
    writeParams: ['stamp'],
    read,
    list: composition.found && appListing({
      vocab,
      read,
      found: (text, opts, limit) => composition.found!(g, text, opts, limit),
      speak: (rows) => rows,
    }),
  })
  let query = composition.found && appRead({
    graph: g,
    vocab,
    route: serve,
    authenticate,
    read,
    own: false,
    spoke: () => {},
    trusted: () => g,
    taught: (answer) => Promise.resolve(answer),
  })
  let route = async (req: Request) => {
    let path = new URL(req.url).pathname
    if (path == '/call' && run) {
      if (req.method != 'POST' || req.headers.get('x-yak-kernel') != '1') {
        return json({ error: 'NotFound', message: 'no route' }, 404)
      }
      try {
        let { name, args, id, source } = await req.json()
        await run.ensure([name])
        let answer = answerOf(
          await run.call(
            signed([{
              entity: { eid: id },
              call: { to: toolEid(name), args, id, source },
            }], await authenticate(req))[0],
          ),
          id,
        )
        let failure = answer.find((b) => b.refusal || b.exception)
        return failure
          ? json({
            error: 'Refused',
            message: (failure.content as { body: string }).body,
          }, failure.exception ? 500 : 400)
          : json(answer)
      } catch (error) {
        return refuse(error, req)
      }
    }
    if (path == '/uses') return Response.json({})
    if (path == '/vocab' && composition.declaration) {
      if (req.method == 'GET') return Response.json(composition.declaration)
      if (req.method == 'POST' && req.headers.get('x-yak-kernel') == '1') {
        assertEquals(appDoc(await req.json()), composition.declaration)
        return Response.json({ comps: vocab.comps })
      }
    }
    // The Store descriptor identifies which app door a route reached.
    if (path == '/graph') return Response.json({ db: `do:${name}` })
    let answer = await request.run(
      req,
      () => path == '/query' && query ? query(req) : serve(req),
    )
    if (path == '/query' && answer.ok && !query) {
      let rows = await answer.json()
      answer = json(
        Array.isArray(rows) ? rows.map((row) => kinded(vocab, row)) : rows,
        answer.status,
      )
    }
    return answer
  }
  let fetch = async (req: Request) => {
    let answer = await request.run(req, () => route(req))
    await composition.settled?.(g)
    return answer
  }
  let write = (
    req: Request,
    rows: Bundle[],
    actor: Actor | null,
    opts: ApplyOpts = {},
  ) => request.run(req, () => g.apply(signed(rows, actor), opts))
  return {
    graph: g,
    subs,
    fetch,
    authenticate,
    live,
    write,
    [Symbol.dispose]: () => {
      subs.stop()
      owned?.close()
    },
  }
}

/** The graph API's own words beside the app's declared vocabulary. */
let wires = new WeakMap<Vocab, Vocab>()
export let wireVocab = (words: Vocab) => {
  if (words.comp('request')) return words
  let held = wires.get(words)
  if (!held) {
    wires.set(words, held = loadVocab([...words.docs, apiDoc], words.keywords))
  }
  return held
}

/** Keep each app's API rows apart, with the fixture's directory unchanged.
 * A composition may be given per store, by its name. */
export let stores = (
  env: Env,
  words = vocab,
  composition: Composition | ((name: string) => Composition) = {},
) => {
  let of = (name: string) =>
    typeof composition == 'function' ? composition(name) : composition
  words = wireVocab(words)
  let directory = env.STORE
  let held = new Map<string, ReturnType<typeof appWire>>()
  let at = (name: string) => {
    let found = held.get(name)
    if (!found) held.set(name, found = appWire(words, name, of(name)))
    return found
  }
  env.STORE = {
    idFromName: (name) => name,
    get: (name, options) =>
      [PLATFORM_OBJECT, GIT_STORE].includes(String(name))
        ? directory.get(name, options)
        : at(String(name)),
  }
  cleanup(() => {
    for (let store of held.values()) store[Symbol.dispose]()
    held.clear()
  })
  return at
}
