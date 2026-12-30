// Shared test fixtures (not part of the published package — see deno.json): a
// shared document editor, written as a vocabulary.
//
// Two people keep a handful of pages. Each of them works through a run — an
// editor window, or an agent turn — and a run locks a page while it edits it.
// The store is @yaks/ram, which is how a page or a test composes this
// package: a Map holding the bundles, the same `apply()` and the same rules as
// a database.

import { loadVocab, type Vocab, type VocabDoc } from '@yaks/vocab'
import type { Bundle, Comp, Query } from '@yaks/graph'
import { type And, parse } from '@yaks/query'
import { type Graph, graph, type Storage } from '@yaks/graph'
import { Stale } from '@yaks/graph/errors'
import { doors, type Effects } from '@yaks/effects'
import { graphDoor, remoteGraph } from '@yaks/effects/remote-graph'
import { remote } from '@yaks/effects/work'
import { stringify } from '@yaks/vocab/wire'
import { ram } from '@yaks/ram'
import { executionComputed } from '@yaks/tools'
import { attemptComputed } from './attempt.ts'
import { toolsDoc } from '@yaks/tools/vocab'
import { modelDoc } from '@yaks/model/vocab'
import { fileDoc } from '@yaks/file/vocab'
import { machineDoc } from '@yaks/machine/vocab'
import { processDoc } from '@yaks/process/vocab'
import { edgeDoc, edgeKeywords } from '@yaks/edge/vocab'
import { sessionDoc } from './comp.ts'
import { type SessionOpts, sessions } from './plugin.ts'
import { statusComputed } from './state.ts'

let doc: VocabDoc = {
  $defs: {
    entity: {
      component: true,
      type: 'object',
      wire: false,
      properties: {
        num: { type: 'number', stamped: true },
        prefix: { type: 'string', stamped: true },
      },
    },
    person: {
      component: true,
      type: 'object',
      kind: true,
      properties: { name: { type: 'string' } },
    },
    page: {
      component: true,
      type: 'object',
      kind: true,
      prefix: 'P',
      properties: {
        title: { type: 'string' },
        text: { type: 'string' },
        by: { type: 'string', ref: 'entity', death: 'detach' },
      },
    },
    created: {
      component: true,
      type: 'object',
      properties: {
        at: { type: 'string', format: 'date-time', stamped: true },
        by: { type: 'string', ref: 'entity', death: 'keep', stamped: true },
      },
    },
    updated: {
      component: true,
      type: 'object',
      properties: {
        at: { type: 'string', format: 'date-time', stamped: true },
        by: { type: 'string', ref: 'entity', death: 'keep', stamped: true },
      },
    },
    worked: {
      component: true,
      type: 'object',
      edge: 'worked',
      reversed: 'worked on by',
      properties: {},
    },
    answers: {
      component: true,
      type: 'object',
      edge: 'answers',
      reversed: 'answered by',
      properties: {},
    },
  },
}

/** The editor's vocabulary: people, pages, links, and the session domain
 * loaded beside them. */
export let pages: Vocab = loadVocab([
  sessionDoc,
  toolsDoc,
  modelDoc,
  fileDoc,
  machineDoc,
  processDoc,
  edgeDoc,
  doc,
], [edgeKeywords])

/** The ids the tests share: two people, two of their runs, a run the graph
 * never saw, two pages. */
export let ids = {
  ada: 'ada',
  bo: 'bo',
  run1: 'run1', // Ada's run
  run2: 'run2', // Bo's run
  gone: '51f8a79e-249f-4408-9d4a-72f55fcb8ad1', // an absent minted run
  p1: 'page1',
  p2: 'page2',
}

let computed = { ...executionComputed, ...attemptComputed }
/** A RAM store that computes what a session's store computes. */
export let transcripts = (vocab: Vocab): Storage =>
  ram(vocab, { computed: { ...computed, ...statusComputed } })

let bootstrap = (() => {
  let s = ram(pages, { number: true, computed })
  let { ada, bo, run1, run2, p1, p2 } = ids
  graph({ storage: s, vocab: pages }).apply([
    { entity: { eid: ada }, person: { name: 'Ada' } },
    { entity: { eid: bo }, person: { name: 'Bo' } },
    { entity: { eid: run1 }, session: { id: 'one' } },
    { entity: { eid: run2 }, session: { id: 'two' } },
    { entity: { eid: p1 }, page: { title: 'Lemon cake', by: ada } },
    { entity: { eid: p2 }, page: { title: 'Potluck', by: bo } },
  ], { trusted: true })
  return s.read('*')
})()

/** A store holding two people, two runs and two pages, with nothing locked
 * yet; `status`, deriving each session's `session.status` as a database does. */
export let store = ({ status = false } = {}): Storage => {
  let s = ram(pages, {
    number: true,
    computed: status ? { ...computed, ...statusComputed } : computed,
  })
  s.tx((tx) => tx.patch(bootstrap))
  return s
}

/** A graph over that store with the session rules on it, its clock and its
 * conflict ids held still. */
export let locked = (s: Storage, opts: SessionOpts = {}): Graph =>
  graph({ storage: s, vocab: pages, plugins: [sessions(opts)] })

/** An unguarded write into the store — how the fixture was set up, and how a
 * test arranges the next thing to try. */
export let seed = (s: Storage, ...bundles: Bundle[]) => {
  graph({ storage: s, vocab: pages }).apply(bundles, { trusted: true })
}

/** Which session holds a page's lock right now, or `undefined` when it is
 * free. */
export let lockOn = (
  s: Storage,
  page: string,
): Record<string, unknown> | undefined =>
  (s.tx((tx) => tx.get([page])) as Bundle[])[0]?.claim as
    | Record<string, unknown>
    | undefined

/** Seed the identities a fixture names without giving them domain components. */
export let seedIdentities = (g: Graph, ...eids: string[]) =>
  g.apply(eids.map((eid) => ({ entity: { eid } })))

let queries = new Map<string, And>()
let queryOf = (query: Query): And => {
  if (typeof query != 'string') return query
  let known = queries.get(query)
  if (!known) queries.set(query, known = parse(query))
  return known
}

/** A transcript's graph door over RAM, with entry sequencing and status.
 * Model/reporting tests need these facts without the unrelated session hooks. */
export let transcriptGraph = (vocab: Vocab): Graph => {
  let storage = ram(vocab, { computed: statusComputed })
  let g = graph({ storage, vocab })
  let read = g.read
  g.read = (query, opts) => read(queryOf(query), opts)
  g.get = storage.get
  g.rows = (query, opts) => storage.rows(queryOf(query), opts)
  let sequences = new Map<string, number>()
  g.apply = (rows) => {
    let next = new Map(sequences)
    let saved = storage.tx((tx) => {
      rows = rows.map((row) => {
        let entry = row.entry as Comp | undefined
        if (!entry || tx.get([row.entity.eid])[0]?.entry) return row
        let owner = String(entry.session)
        let seq = Number(entry.seq) || (next.get(owner) ?? 0) + 1
        next.set(owner, Math.max(seq, next.get(owner) ?? 0))
        return { ...row, entry: { ...entry, seq } }
      })
      tx.patch(rows)
      return rows
    })
    sequences = next
    return saved
  }
  return g
}

/** Entities what follows brings back through a graph's doors, a read's and a
 * get's: how much of a transcript a reading reads. */
export let counting = (g: Graph): () => number => {
  let rows = 0
  for (let door of ['read', 'get'] as const) {
    let through = g[door].bind(g) as (...a: unknown[]) => Promise<unknown[]>
    ;(g as unknown as Record<string, unknown>)[door] = async (
      ...a: unknown[]
    ) => {
      let got = await through(...a)
      rows += got.length
      if (Deno.env.get('TRACE_ROWS')) {
        console.error('ROWS', door, got.length, String(a[0]).slice(0, 160))
      }
      return got
    }
  }
  return () => rows
}

/** `n` lines of words for a transcript to hold, from `seq` on. */
export let filler = (session: string, n: number, seq = 1): Bundle[] =>
  Array.from({ length: n }, (_, i) => ({
    entity: { eid: `${session}-line-${seq + i}` },
    entry: { session, seq: seq + i },
    content: { body: 'a line' },
  }))

/** `own` as a declared worker holds it: over its store's door, under the claim
 * of a run of `handler` that `own` owes. The door carries a write's conditions
 * only as data. */
export let overDoor = async (
  own: Graph,
  fx: Effects,
  handler: string,
): Promise<Graph> => {
  let { vocab } = own
  let served = { ...doors(() => fx), ...graphDoor }
  let go = async (path: string, init?: RequestInit) => {
    let request = new Request(`http://store${path}`, init)
    let url = new URL(request.url)
    try {
      return url.pathname == '/query'
        ? new Response(
          stringify(await own.read(url.searchParams.get('q')! as '.session')),
        )
        : await served[url.pathname](request, own)
    } catch (e) {
      let { name, message } = e as Error
      return Response.json({ ...e as Error, error: name, message }, {
        status: e instanceof Stale ? 409 : 400,
      })
    }
  }
  let [claim] = await remote(go, { vocab }).claim({
    handlers: [handler],
    owner: 'w',
  })
  if (!claim) throw new Error(`no run of ${handler} is owed`)
  return remoteGraph(go, { vocab, claim })
}
