/**
 * @yaks/journal — who wrote what, and when: attribution and history for a
 * {@link https://jsr.io/@yaks/graph | @yaks/graph}, with undo falling out of
 * the same record, and a feed that carries every commit to the other hosts
 * that opened the store.
 *
 * Take a page several people edit. Somebody renames it, somebody else rewrites
 * a paragraph, somebody deletes a note attached to it. Afterwards the page
 * holds only where it ended up — which is the question a graph answers well,
 * and not the question being asked. This package writes the other one down.
 *
 * Throughout, a transaction is one call to `graph.apply()`: a list of bundles
 * that all commit or none do. The type for a recorded one is {@link Batch},
 * and its `seq` is its position in the total order.
 *
 * ## What it records
 * Three append-only tables beside the graph's own. They hold no entities of
 * their own — no eid, no minted id, never in a bundle or a client cache: they
 * are the record of what was applied, not part of it.
 *
 * - `journal_tx` — one row per committed transaction: its id is both the total
 *   order and the cursor, with the timestamp and the actor from the
 *   transaction's `$actor` (one row per writer, where its bundles name more
 *   than one);
 * - `journal_change` — one ordered row per component that transaction patched
 *   or removed;
 * - `journal_field` — one ordered after-image per property that row wrote,
 *   where the store keeps no versions; where it does, values are read from
 *   those (./told.ts).
 *
 * After-images only. The before-value a history read needs is rebuilt from the
 * entity's own rows in the log, a read bounded to one entity and never a table
 * scan, which is what keeps the log about a third of the size of one that
 * stores both sides. The rows go in inside the caller's transaction: a
 * transaction that was refused leaves no trace, and one that committed always
 * has a row.
 *
 * ## What it returns
 * ```ts
 * import { graph } from '@yaks/graph'
 * import { storage } from '@yaks/sqlite'
 * import { open } from '@yaks/sqlite/db'
 * import { loadVocab } from '@yaks/vocab'
 * import { ddl, journal, log, undo } from '@yaks/journal'
 *
 * let title = { type: 'string' }
 * let vocab = loadVocab([{
 *   $defs: { page: { component: true, properties: { title } } },
 * }])
 * let db = open(':memory:')
 * let store = storage(db, vocab)
 * store.install()
 * for (let s of ddl(vocab)) db.query(s)
 * let j = log({ rows: (s) => db.query(s), vocab })
 * let g = graph({ storage: store, vocab, plugins: [journal(j, vocab)] })
 *
 * let ada = '00000000-0000-4000-8000-000000000001'
 * g.apply([{ entity: { eid: 'p1' }, page: { title: 'Kickoff' },
 *           $actor: { by: ada } }])
 *
 * j.history('p1')   // every transaction that touched the page, oldest first
 * j.since(0)        // the feed: the transactions after a cursor, oldest first
 * undo(g, j)(1)     // the inverse, applied — and journaled in its turn
 * ```
 *
 * - {@link Log.history} — the changes to one entity, in order, each with the
 *   identity that wrote it and when it committed.
 * - {@link undo} — the inverse of a transaction, applied through the graph, so
 *   an undo is a write like any other and undoing it is a redo. An entity the
 *   transaction deleted comes back with the components the journal recorded,
 *   and with whatever the delete cascaded; one it recorded none of refuses
 *   the undo ({@link Final}).
 * - {@link Log.since} — the transactions after a cursor, oldest first.
 *   {@link applied} turns one back into the bundles it committed; a consumer
 *   that stores the cursor before it does the work runs effects at most once.
 * - {@link follow} — the feed as one host sees it: every commit another host
 *   made to the same store since the last look, as what it wrote
 *   ({@link wrote}), journaled or not, its values read from the graph
 *   ({@link filled}). Each {@link Feed} writes as one host,
 *   so a graph's subscribers can be told of the commits its own `effect` phase
 *   never saw: another process's, another thread's. The feed keeps a commit
 *   for minutes ({@link KEEP}); it is how hosts hear each other, not history.
 * - {@link backed} — the journal read as entities: `_tx` and `_change`, the
 *   computed components its vocabulary declares, queried like any other
 *   (`._change.target=T-5`) from the journal's own rows.
 *
 * ## What it is not
 * It is not a backup and not a state machine: it records what moved, not the
 * whole entity, so a graph journaled from its first write can answer anything
 * about its past and one that started journaling later answers only from there
 * on. It imports no platform API — the caller hands in one function,
 * `rows(sql, params)` — so the same journal runs on a server, in a worker, and
 * over an embedded database.
 *
 * @module
 */

export * from './value.ts'
export * from './batch.ts'
export * from './log.ts'
export * from './undo.ts'
export * from './merge.ts'
export * from './feed.ts'
export * from './backed.ts'
export * from './rebuild.ts'
export * from './shed.ts'
