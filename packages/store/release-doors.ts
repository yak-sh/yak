// What a release sends its store before it serves: the app's vocabulary and its
// seed. Each is tried against the rows the store holds in a transaction that
// rolls back, then kept in the release's own slot until the directory moves its
// pointer (./app-declarations.ts `selectDeclaration`). The host lends its slots,
// its transactions and its graph.
import { json, readBody, refuse } from '@yaks/api'
import type { Actor, Bundle, Comp, Graph } from '@yaks/graph'
import { Refused } from '@yaks/graph/errors'
import { signed } from '@yaks/api'
import { Unnamed } from '@yaks/session'
import type { Driver } from '@yaks/sql'
import { occupied } from '@yaks/sqlite/physical'
import { commandRef, refusalWords, statusOf } from '@yaks/tools/errors'
import { type VocabDoc, vocabFormat } from '@yaks/vocab'
import { defect, refusing } from '@yaks/workerd/defects'
import {
  candidate,
  keepPrior,
  priorSeed,
  type Read,
  redeclared,
  stageDeclaration,
  type Write,
} from './app-declarations.ts'
import { type Reseeded, sowing } from './reseed.ts'
import { contract } from './store-schema.ts'
import type { StoreWords } from './store-words.ts'

/** What a host lends a release's doors. */
export type ReleaseHost = {
  words: Pick<
    StoreWords,
    'appDoc' | 'grew' | 'meant' | 'unlent' | 'unmixed' | 'unsaid'
  >
  /** the storage now: an erased store opens another */
  sql: () => Driver
  read: Read
  write: Write
  name: () => string | undefined
  tx: (body: () => void) => void
  /** a transaction whose failure stops the store (`stopped`) */
  atomic: (body: () => void) => void
  /** runs a release's own writes outside the store's write budget */
  free: <T>(body: () => T) => T
  /** a change of the serving words, told to the store's read copies */
  declaring: (body: () => void) => unknown
  /** forgets slots remembered from a transaction that rolled back */
  forget: () => void
  /** fits the storage to a declaration, answering what would not fit */
  schema: (declared: string) => Error[]
  /** whether the graph that stands already speaks a declaration */
  bound: (declared: string) => boolean
  /** composes the graph again; `unknown` ends its refusal of an unknown word */
  build: (unknown?: string) => void
  boot: () => void
  /** the answer of a store that could not start, or null */
  stopped: () => Response | null
  deployed: () => Promise<void>
  /** stands up the providers a seed may name */
  providing: () => void
  actor: (request: Request) => Actor | null | Promise<Actor | null>
  graph: () => Graph
}

/** A release's doors on one store, and what they share with its drafts. */
export type ReleaseDoors = {
  /** `/vocab`: the app's own words, read back or replaced */
  vocab: (request: Request) => Promise<Response>
  /** `/seed`: a draft's seed, checked and held for the release switch */
  seed: (request: Request) => Promise<Response>
  /** the declaration to serve once the store has let go of what `next` drops */
  prepared: (next: string) => string
  /** the refusal of `doc`'s schema by the rows here, or null */
  tried: (doc: object, prepare: () => void) => Response | null
  /** 1 where a component, or one property of it, holds anything here */
  rows: (name: string, prop?: string) => number
}

let message = (e: unknown) => e instanceof Error ? e.message : String(e)

let refusal = (e: unknown, status: number) =>
  Response.json({ error: 'Refused', message: message(e) }, { status })

let written = (doc: VocabDoc) => JSON.stringify(vocabFormat.write(doc))

/** A seed's refusal, naming the providers it could have used. Read before the
 * candidate's transaction rolls back, while those providers stand. */
let seedRefusal = (graph: Graph, error: unknown): unknown => {
  if (!(error instanceof Refused || error instanceof Unnamed)) return error
  if (error.comp != 'using' || error.prop != 'provider') return error
  let rows = graph.read('.provider .fields=provider.name')
  if (rows instanceof Promise) return error
  let providers = rows.map(({ entity, provider }) => {
    let name = (provider as Comp | undefined)?.name
    return typeof name == 'string'
      ? `${JSON.stringify(name)} (${entity.eid})`
      : entity.eid
  }).sort()
  let advice = refusalWords(
    error.message +
      (providers.length
        ? `\nProviders available to this seed: ${providers.join(', ')}.`
        : '\nNo providers are available to this seed.'),
    ' To use a provider this space has not connected, first find it with ',
    commandRef('integration_list'),
    ' and add it with ',
    commandRef('connection_need'),
    '.',
  )
  error.message = advice.text
  return Object.assign(error, { commands: advice.commands })
}

// Which bundle a refused seed fails on: the last of the shortest prefix
// refused in the same words. Searched on the candidate graph that refused the
// whole, since each request for a trial composes the store's graph twice, once
// for the candidate and once to put the serving one back.
let blamed = (
  count: number,
  error: unknown,
  trial: (count: number) => void,
): number => {
  let said = message(error), lo = 1, hi = count
  while (lo < hi) {
    let mid = (lo + hi) >> 1
    let same = false
    try {
      trial(mid)
    } catch (e) {
      same = message(e) == said
    }
    if (same) hi = mid
    else lo = mid + 1
  }
  return lo - 1
}

/** The doors of one store, over what its host lends. */
export let releaseDoors = (host: ReleaseHost): ReleaseDoors => {
  let { words, read, write } = host

  // Whether one component holds rows, or with a property, any hold a value
  // there: what decides whether a word the manifest stopped naming may leave.
  // A table or a column that is not there holds nothing.
  let rows = (name: string, prop?: string): number => {
    try {
      return occupied(host.sql(), name, prop) ? 1 : 0
    } catch {
      return 0
    }
  }

  let prepared = (next: string): string => {
    let was = read('vocab') ?? '{}'
    if (next == was) return next
    let changed = words.grew(words.appDoc(was), words.appDoc(next), rows)
    contract(host.sql(), [...changed.dropped, ...changed.retyped])
    return written(changed.doc)
  }

  // Whether this store's rows would take `doc`'s schema, its words `prepare`
  // lets go of first, in a transaction that rolls back.
  let tried = (doc: object, prepare: () => void): Response | null => {
    let rollback = Symbol('candidate schema')
    let undone: Error | undefined
    try {
      host.tx(() => {
        prepare()
        undone = host.schema(JSON.stringify(doc))[0]
        throw rollback
      })
    } catch (e) {
      if (e !== rollback) {
        host.forget()
        defect(e, { request: 'schema candidate', store: read('name') ?? '' })
        return refusal(e, 503)
      }
    }
    host.forget()
    // The draft's words ask for what the rows already here cannot hold
    // (a unique key they share): the caller's own data refuses its
    // deploy, which is an answer to it, not a defect of ours.
    return undone ? refusal(undone, 409) : null
  }

  // A GET reads back what this store last accepted, a POST replaces it. The
  // manifest is loaded, and refused, before a byte of it is written down, so a
  // refusal leaves the store as it was. The kernel is the only caller.
  //
  // The answer is what this app now says and what moved (C-32652 item 4): a
  // renamed property arrives beside the old one, and `added` is how its
  // deployer sees that. A word leaves only once nothing is stored under it
  // (`grew`), so each of `dropped` is a table or a column that held nothing.
  //
  // What is written, kept and answered is one JSON Schema document (T-37546):
  // flattened to bare type words, a manifest lost its keywords (`search`,
  // `stamped`, a reference's `death`) before any store could read them.
  let vocab = async (request: Request): Promise<Response> => {
    let release = candidate(request)
    if (request.method == 'GET') {
      return Response.json(words.meant(
        (release && read(`vocab:${release}`)) ?? read('vocab') ?? '{}',
      ))
    }
    if (request.method != 'POST') {
      return Response.json(
        { error: 'NotAllowed', message: '/vocab takes GET or POST' },
        { status: 405, headers: { allow: 'GET, POST' } },
      )
    }
    let body = await readBody(request)
    try {
      let was = words.appDoc(read('vocab') ?? '{}')
      let { doc, dropped, added, kept, retyped } = redeclared(
        words,
        request,
        was,
        body,
        rows,
      )
      let prepare = () => contract(host.sql(), [...dropped, ...retyped])
      let declared = written(doc)
      let stage = () => stageDeclaration(request, 'vocab', declared, write)
      if (release) {
        // A draft is validated against the serving rows, but its schema
        // changes roll back. Only the declaration is kept for selection when
        // the directory moves the release pointer.
        let no = tried(doc, prepare)
        if (no) return no
        host.free(stage)
      } else {
        // The declaration and its DDL roll back together on boot failure.
        await host.free(() =>
          host.declaring(() =>
            host.atomic(() => {
              stage()
              prepare()
              // A declaration already bound here needs its deployment pass,
              // while its graph and host capabilities can keep their lifetime.
              if (!host.bound(declared)) host.build()
            })
          )
        )
        let stopped = host.stopped()
        if (stopped) return stopped
        await host.deployed()
      }
      return Response.json({
        ok: true,
        // The app's own words, not the whole vocabulary it speaks: a store's
        // `/vocab` is what it homes, which is how a deploy across a space
        // knows whose a component is (./store-reach.ts, T-32700).
        comps: Object.keys(doc.$defs ?? {}),
        vocab: doc,
        dropped,
        added,
        kept,
      })
    } catch (e) {
      // A manifest the store will not hold is the deploy's to fix; a failure
      // to plant one it would hold is ours (`refusing`).
      return refusal(
        e,
        refusing(e, { request: 'POST /vocab', store: host.name() }),
      )
    }
  }

  // Check a draft seed with its candidate vocabulary and hold it for the
  // release switch. The trial's schema and rows roll back together. A refusal
  // says which bundle it is about, by its `index` in the batch.
  let seed = async (request: Request): Promise<Response> => {
    let release = candidate(request)
    if (request.method != 'POST' || !release) {
      return json({ error: 'NotFound', message: 'no route' }, 404)
    }
    let params = new URL(request.url).searchParams
    let file = params.get('vocab')
    let from = params.get('from')
    let sown: Reseeded = { bundles: [], left: [] }
    try {
      let bundles = JSON.parse(await readBody(request)) as Bundle[]
      if (!Array.isArray(bundles)) {
        throw new Refused('/seed takes a JSON array of bundles')
      }
      let actor = await host.actor(request)
      if (params.has('prior')) {
        host.free(() => keepPrior(read, write, bundles))
        return Response.json({ ok: true })
      }
      let rollback = Symbol('candidate seed')
      try {
        host.free(() =>
          host.tx(() => {
            let next = read(`vocab:${release}`)
            if (!next) throw new Refused('candidate vocabulary is not staged')
            write('vocab', prepared(next))
            host.build(
              file ? ` — missing from the draft's ${file}` : undefined,
            )
            host.providing()
            let graph = host.graph()
            let { previous } = priorSeed(read, from)
            let trial = (count: number): Reseeded => {
              let some = sowing(graph, bundles.slice(0, count), previous)
              let result = graph.apply(signed(some.bundles, actor), {
                check: true,
              })
              if (result instanceof Promise) {
                throw new Error('a staged seed must check synchronously')
              }
              return some
            }
            try {
              sown = trial(bundles.length)
            } catch (error) {
              // A store that failed, as one reset under the trial, refused no
              // bundle.
              if (statusOf(error) >= 500) throw error
              let index = blamed(bundles.length, error, trial)
              let no = seedRefusal(graph, error)
              throw no instanceof Error ? Object.assign(no, { index }) : no
            }
            throw rollback
          })
        )
      } catch (e) {
        if (e !== rollback) throw e
      } finally {
        host.forget()
        host.boot()
      }
      let stopped = host.stopped()
      if (stopped) return stopped
      if (params.get('check') != '1') {
        host.free(() =>
          write(`seed:${release}`, JSON.stringify({ bundles, actor, from }))
        )
      }
      // What the release will write and leave, as the store holds it now: the
      // release answer names both.
      return Response.json({
        ok: true,
        planted: sown.bundles.map((b) => b.entity?.eid),
        left: sown.left,
      })
    } catch (e) {
      return refuse(e, request)
    }
  }

  return { vocab, seed, prepared, tried, rows }
}
