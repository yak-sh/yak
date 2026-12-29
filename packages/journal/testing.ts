// Shared test fixtures (not part of the published package — see deno.json): a
// wiki, written as a vocabulary. Pages several people edit, notes that exist
// about a page, pages that cite pages, pages under a parent page, and pins on
// a page — so a deleted page takes its notes and its citations with it, leaves
// its children without a parent and drops the pins on it, every way a delete
// spreads (@yaks/graph's cascade) is something the tests can watch the journal
// record, and a render a worker owes a page is bookkeeping it never records. A
// page's text is kept by its address (@yaks/blob), as a body is on the box, so
// the tests also watch the log read it back as text.
//
// The log and the feed are tables beside the store's own, so a fixture is a
// private copy of the wiki's installed schema, blob, journal and feed tables,
// and fixed actors, with a graph over it. The clock is fixed, so a test can assert on the timestamp a
// transaction was stamped with.

import {
  blobKeywords,
  blobRead,
  blobs,
  blobSchema,
  sqliteBlobs,
} from '@yaks/blob'
import { edgeDoc, edgeKeywords, edges } from '@yaks/edge'
import { type Clock, isPromise, system } from '@yaks/fp'
import { type Graph, graph, type Options } from '@yaks/graph'
import { loadVocab, type Vocab, type VocabDoc } from '@yaks/vocab'
import { preparedDriver, snapshot } from '../sqlite/testing.ts'
import { statements, storage } from '@yaks/sqlite'
import { lit, type Statements } from '@yaks/sql'
import { ddl, journal, type Log, log } from './log.ts'
import { type Feed, feedDdl, feeder, type Read } from './feed.ts'
import { feedFor, history, logFor, plugins as journalPlugins } from './graph.ts'

let doc: VocabDoc = {
  $defs: {
    entity: {
      component: true,
      type: 'object',
      wire: false,
      properties: { num: { type: 'number', stamped: true } },
    },
    page: {
      component: true,
      type: 'object',
      kind: true,
      properties: {
        title: { type: 'string' },
        text: { type: 'string', store: 'blob' },
        locked: { type: 'boolean' },
        // A page whose parent is deleted is still a page.
        parent: { type: 'string', ref: 'page', death: 'detach' },
      },
    },
    // A pin exists only to point at a page: it goes when the page does, and
    // what wore it stays.
    pin: {
      component: true,
      type: 'object',
      properties: { page: { type: 'string', ref: 'page', death: 'release' } },
    },
    // One page citing another, an edge (@yaks/edge).
    cites: { component: true, type: 'object', edge: true },
    // A note has nothing left to be about once its page is gone.
    note: {
      component: true,
      type: 'object',
      kind: true,
      properties: {
        text: { type: 'string' },
        page: { type: 'string', ref: 'page', death: 'cascade' },
      },
    },
    // An event: who read a page as it was written, heard and never kept.
    read: {
      component: true,
      type: 'object',
      durable: '0s',
      properties: { by: { type: 'string' } },
    },
    // A server's own bookkeeping, such as a render a worker owes a page: kept,
    // and never recorded (`journal: false`), as the stamps are not.
    render: {
      component: true,
      type: 'object',
      journal: false,
      properties: { state: { type: 'string' } },
    },
    created: {
      component: true,
      type: 'object',
      journal: false,
      properties: {
        at: { type: 'string', format: 'date-time', stamped: true },
        by: { type: 'string', ref: 'entity', death: 'keep', stamped: true },
      },
    },
    updated: {
      component: true,
      type: 'object',
      journal: false,
      properties: {
        at: { type: 'string', format: 'date-time', stamped: true },
        by: { type: 'string', ref: 'entity', death: 'keep', stamped: true },
      },
    },
  },
}

/** The wiki vocabulary the tests write against. */
export let wiki: Vocab = loadVocab([doc, edgeDoc], [edgeKeywords, blobKeywords])

/** How the wiki's store reads a page's text back from the address it keeps. */
export let derived = blobRead(wiki)

/** The timestamp every fixture transaction is stamped with. */
export let NOW = '2026-01-01T00:00:00.000Z'

/** The clock a fixture's graph reads, stopped at `NOW`. */
export let stopped: Clock = { ...system, now: () => Date.parse(NOW) }

// The actors and instruments the tests write as. A `journal_tx` row names them
// by their id in the entity table, so they have to be entities before anything
// can be attributed to them — inserted straight into that table, so seeding
// them is not itself a transaction the tests then have to count past.
let ACTORS = ['ada', 'bob', 'cli']
let base = { derived, schemaReady: () => true }
let empty = snapshot(wiki, base, [
  ...blobSchema(),
  ...ddl(wiki),
  ...feedDdl(),
  {
    t: 'insert',
    into: 'entity',
    cols: ['eid'],
    rows: ACTORS.map((a) => [lit(a)]),
  },
])

/** Live actor identities, seeded before a fixture starts journaling. */
export let actors = (g: Graph) =>
  g.apply(
    ACTORS.map((eid) => ({ entity: { eid }, render: { state: 'actor' } })),
    { now: NOW },
  )

/** A log over a fresh copy of the wiki's tables, with nothing in front of it:
 * what a test of the log's own reads writes to directly, with `write`. Its
 * actors (`ada`, `bob`, `cli`) are already entities. */
export let bareLog = (): Log => {
  let db = preparedDriver(empty)
  return log({ rows: (s) => db.query(s), vocab: wiki })
}

/** An embedded database with the wiki's tables, the journal's and the feed's,
 * and a log and a feed bound to it — what a graph and a test both read
 * through. The statement capability is returned beside them so the tools use
 * the same storage. */
export let wikiLog = (versioned = false): {
  g: (p?: Options['plugins']) => Graph
  j: Log
  f: Feed
  storage: { statements: Statements }
  /** the store's entities as they stand, which a follower reads what it
   * heard from (./feed.ts `filled`) */
  read: Read
  /** another host over the same database: a graph journaling as a log and a
   * feed of its own, the way a second process or thread opening the file
   * would */
  other: () => { g: Graph; j: Log; f: Feed }
} => {
  let db = preparedDriver(empty)
  let options = { versions: true, feed: false }
  let store = storage(
    db,
    wiki,
    versioned ? { derived, history: history(options) } : base,
  )
  if (versioned) store.install()
  actors(graph({ storage: store, vocab: wiki }))
  let texts = blobs(wiki, sqliteBlobs(statements(db)))
  let held = { statements: store.statements }
  let host = () => {
    let bound = { storage: held, vocab: wiki, derived }
    let j = logFor(bound)
    let f = feedFor(bound)
    let g = (plugins: Options['plugins'] = []) =>
      graph({
        storage: store,
        vocab: wiki,
        clock: stopped,
        plugins: [
          ...versioned ? journalPlugins(bound, options) : [journal(j, wiki)],
          edges(wiki),
          texts,
          feeder(f),
          ...plugins,
        ],
      })
    return { g, j, f }
  }
  let mine = host()
  return {
    ...mine,
    storage: held,
    read: (eids, comps) => store.get(eids, comps),
    other: () => {
      let theirs = host()
      return { ...theirs, g: theirs.g() }
    },
  }
}

/** A graph over a fresh database, journaling into it, plus whatever a test
 * brings — with the log it writes to beside it. */
export let wikiGraph = (
  plugins: Options['plugins'] = [],
  versioned = false,
): { g: Graph; j: Log; storage: { statements: Statements } } => {
  let held = wikiLog(versioned)
  return { g: held.g(plugins), j: held.j, storage: held.storage }
}

/** Every adapter under the tests here is synchronous; a promise means the
 * stack went async over an embedded database, which is the bug. */
export let sync = <T>(out: T | Promise<T>): T => {
  if (isPromise(out)) {
    throw new Error('the stack went async over an embedded database')
  }
  return out as T
}
