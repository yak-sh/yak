import { preserving, type Trash, type TrashPage } from '@yaks/graph/trash'
import { gravePoints } from '@yaks/sqlite/deferred'
import {
  pooled,
  purgeTrashSql,
  retainSql,
  trashRows,
  trashSql,
  trashTargetsSql,
} from '@yaks/sqlite/trash'
// The store, bound: @yaks/graph's `Storage` over a D1 binding. Reads and DDL
// are ordinary; the transaction is where D1's shape has to be faced squarely,
// so what it does and does not promise is written out here rather than implied.
//
// What D1 gives. `batch()` runs a list of statements sequentially inside one
// implicit transaction and rolls the whole list back if any of them fails.
// That is a true atomic write. What D1 does not give is an interactive
// transaction: there is no call that opens a transaction, lets your code read,
// decide, and write inside it, and commits at the end. Nothing holds a lock
// while you think.
//
// What `tx()` does about it. A transaction here is deferred-write:
//
//   reads run immediately, against the committed database;
//   writes are gathered as statements, not sent;
//   returning flushes the gathered statements as one `batch()` — atomic;
//   throwing discards them — nothing was ever sent.
//
// So the write half is genuinely all-or-nothing, and a rejected batch (a failed
// `$was` precondition, a hook that rejects it at commit) leaves the database
// untouched, because it was never written to. The writes can wait like that
// because they need nothing read first: @yaks/sqlite builds every one as a
// self-sufficient statement (an owner id is a subquery, never a value looked up
// first), and this package collects those same statements rather than keeping a
// write path of its own.
//
// Read-your-own-writes, which `apply()` needs — a cascading delete has to find
// who points at a deleted entity after the batch's own patches — is served from
// an in-memory overlay rather than from the database: every entity this
// transaction wrote is held in the state it will have once the batch commits,
// and a read inside the transaction returns the committed result with those
// entities replaced by their pending state (evaluated with @yaks/match, the
// same query grammar the database implements). Untouched entities never go
// through the overlay, so a transaction that has not written yet reads exactly
// as the database does.
//
// What is not promised, precisely. The reads are not part of the write's
// transaction, because D1 has nowhere to put them. Between a read and the flush
// another writer may change what was read: this is read-committed with an
// atomic write batch, not serializable isolation. A check that must not lose a
// race — `$was` — is therefore best-effort against a concurrent writer here,
// where it is exact over @yaks/sqlite. The failure it cannot prevent is a lost
// update that nothing detects, not a half-written batch; atomicity holds
// either way.
//
// A D1 store numbers nothing: an entity is its eid. A number is given in its
// series, past the last that series gave, which is a read before the write,
// and a batch sent at once has no room for one.
//
// A nested `tx()` is a separate batch, since D1 has no savepoints. Nothing in
// `apply()` nests one.

import type {
  Bundle,
  Comp,
  Doom,
  Eid,
  Entity,
  Gone,
  Loose,
  Tx,
} from '@yaks/graph'
import { comps, dead, tombstoned } from '@yaks/graph/bundle'
import { only } from '@yaks/graph/read'
import { type Clock, system } from '@yaks/fp'
import { matcher } from '@yaks/match'
import {
  and,
  asWritten,
  type BindOpts,
  col,
  cross,
  DEEP,
  doomSql,
  eq,
  faultAsWritten,
  isNull,
  looseSql,
  narrow,
  select,
  type Stmt,
  table,
  tableAsWritten,
  worn,
} from '@yaks/sql'
import {
  asked,
  defined,
  eraseSql,
  fitting,
  grown,
  heard,
  identified,
  indexed,
  layoutOf,
  logged,
  mintSql,
  type Orphan,
  orphaned,
  patchSql,
  pointSql,
  projected,
  pruneSql,
  refit,
  removeSql,
  schema,
  tabled,
  touched,
  unburySql,
  unfit,
  unresolved,
} from '@yaks/sqlite'
import type { Vocab } from '@yaks/vocab'
import {
  access,
  type D1Like,
  prepare,
  type Prepared,
  type Row,
  unbind,
} from './d1.ts'
import { writer } from './receipt.ts'
import {
  ast,
  bundles,
  gatherSql,
  type Query,
  sql,
  visible,
  whole,
  wholeSql,
} from './read.ts'

export type { Query }

/**
 * A bound store: @yaks/graph's `Storage` over D1, every answer a promise.
 *
 * `tx` is declared as the seam declares it — the seam is async-or-sync and a
 * synchronous adapter returns a plain value — but over D1 it always returns a
 * promise, and it resolves only once the write batch has committed.
 */
export type Store = {
  /** Destructive transactions retained for recovery. */
  trash: (eids?: Eid[], page?: TrashPage) => Promise<Trash[]>
  /** Purge one retained transaction after a person explicitly chooses it. */
  purgeTrash: (id: string | string[]) => Promise<void>

  /** Whether a value this store reads for the property means its entity
   * wears the component (@yaks/sql `worn`). */
  worn: (comp: string, prop: string) => boolean
  /** the schema statements the bound vocabulary implies */
  ddl: () => Stmt[]
  /** run them — create the tables, indexes and triggers the vocabulary needs */
  install: () => Promise<void>
  /** a query → its entities, with `comps` only where named */
  read: (query: Query, opts?: BindOpts, comps?: string[]) => Promise<Bundle[]>
  /** a query → the compiled statement's raw rows (counts, tallies) */
  rows: (query: Query, opts?: BindOpts) => Promise<Row[]>
  /** these entities as they stand, carrying the components `comps` names or
   * every one: D1 holds no lock to take */
  get: (eids: Eid[], comps?: string[], opts?: BindOpts) => Promise<Bundle[]>
  /** run `body` against a transaction: flush its writes as one atomic batch on
   * return, discard them on throw */
  tx: <R>(body: (tx: Tx) => R) => Promise<Awaited<R>>
}

// The identity of an eid as the database holds it, or `null` for an eid no
// entity has. Cached per transaction so one gather serves every lookup.
type Spine = { num?: number | null; dead: boolean } | null

// A patch merged onto the bundle it patches: a null component drops the row,
// anything else merges in, so an omitted property keeps what it held and a null
// one clears it. This is the overlay's copy of the same rule ./write.ts states
// in SQL — it is what a read inside the transaction has to see.
let merged = (v: Vocab, held: Bundle, b: Bundle): Bundle => {
  let out: Bundle = { ...held }
  for (let [name, comp] of comps(b)) {
    if (comp == null) {
      delete out[name]
      continue
    }
    let next = { ...out[name] as Comp | undefined }
    for (let [prop, value] of Object.entries(comp)) {
      if (v.prop(name, prop)?.computed !== false) continue
      if (value == null) delete next[prop]
      else next[prop] = value
    }
    out[name] = next
  }
  return out
}

/**
 * Bind a store to a D1 binding and a vocabulary — the `Storage` a
 * {@link https://jsr.io/@yaks/graph | @yaks/graph} applies bundles to.
 *
 * `base` options (a derived-property registry, an @yaks/sql extension, a fixed
 * `now` for time phrases) ride every read; a per-call `opts` merges over them.
 *
 * ```ts
 * // let store = storage(env.DB, vocab)
 * // await store.install()
 * // let g = graph({ storage: store, vocab })
 * // await g.apply([{ entity: { eid: 'b1' }, doc: { title: 'Dune' } }])
 * ```
 */
// The components bearing a reference whose death word means something — a
// patch touching one of these is a patch the death cascade would have to read,
// and the database has not seen it yet.
let deadly = (v: Vocab): Set<string> =>
  new Set(
    (['cascade', 'detach', 'release'] as const)
      .flatMap((word) => v.deaths(word).map(([comp]) => comp)),
  )

/** What a D1 store is bound with: @yaks/sql's read options. */
export type Opts = BindOpts & {
  /** Where a failure the store outlives is told, as @yaks/sqlite's `report`:
   * one line on the console, by default. */
  report?: (error: Error) => void
  /** Time used for D1 recovery and write receipts. */
  clock?: Clock
}

export let storage = <S extends Prepared<S>>(
  db: D1Like<S>,
  vocab: Vocab,
  base: Opts = {},
): Store => {
  if (!vocab.comp('archetype')) {
    base = { ...base, bookkeeping: [...base.bookkeeping ?? [], 'archetype'] }
  }
  let bears = deadly(vocab)
  let report = base.report ?? logged
  let clock = base.clock ?? system
  let io = access(db, () => vocab, clock)
  let commit = writer(db, (s) => prepare(db, s, vocab), clock)

  // One statement, one round trip. A refusal is told under the names the
  // statement wrote (@yaks/sql `faultAsWritten`), as its rows are.
  let one = async (s: Stmt): Promise<Row[]> =>
    asWritten(
      s,
      (await io.all(s).catch(said)).results.map(unbind),
      vocab,
    )
  let said = (e: unknown): never => {
    throw faultAsWritten(e, vocab)
  }

  // Many reads, still one round trip. Answers come back in statement order.
  let send = async (stmts: readonly Stmt[]): Promise<Row[][]> =>
    stmts.length
      ? (await io.batch(stmts).catch(said)).map((r, i) =>
        asWritten(stmts[i], r.results.map(unbind), vocab)
      )
      : []
  let write = (
    stmts: readonly Stmt[],
    births?: ReadonlyMap<number, string>,
  ) =>
    stmts.length
      ? commit(stmts, births).catch(said)
      : Promise.resolve(undefined)

  let layout: Promise<void> | undefined
  let ready = () =>
    identified(vocab)
      ? layout ??= one(defined).then((rows) => {
        vocab = layoutOf(vocab, rows.map((r) => String(r.name)))
      }).catch((error) => {
        layout = undefined
        throw error
      })
      : undefined

  let shapes = (bundles: Bundle[]) =>
    bundles.map((b) => ({
      eid: b.entity.eid,
      tables: dead(b)
        ? ['tombstone']
        : comps(b).filter(([n]) => !vocab.comp(n)?.computed).map(([n]) => n),
    }))
  // Explicit installation repair for files written before this adapter kept
  // pointers. Each component is read once; ordinary reads never classify.
  let backfill = async () => {
    let graves = gravePoints(vocab)
    let [missing, misclassified] = await send([
      select({
        cols: [col('id'), col('eid')],
        from: table('entity'),
        where: isNull(col('archetype')),
      }),
      graves.probe,
    ])
    let repair = misclassified.length ? graves.repair() : []
    if (!missing.length) return void await write(repair)
    let owners = new Map(missing.map((r) => [Number(r.id), {
      eid: String(r.eid),
      tables: [] as string[],
    }]))
    let names = [
      'tombstone',
      ...vocab.comps.filter((n) =>
        n != 'entity' && n != 'tombstone' && !vocab.comp(n)?.computed
      ),
    ]
    let parts = await send(
      names.map((name) =>
        select({
          cols: [col('entity', 'c')],
          from: table(name, 'c'),
          joins: [cross(table('entity', 'e'))],
          where: and(
            eq(col('id', 'e'), col('entity', 'c')),
            isNull(col('archetype', 'e')),
          ),
        })
      ),
    )
    parts.forEach((rows, i) => {
      for (let r of rows) owners.get(Number(r.entity))?.tables.push(names[i])
    })
    await write([...pointSql([...owners.values()], vocab), ...repair])
  }

  let rows = async (query: Query, opts: BindOpts = {}): Promise<Row[]> => {
    let parsed = ast(query)
    return (await one(sql(vocab, parsed, { ...base, ...opts })))
      .map((r) => projected(vocab, r, parsed))
  }

  // Every named entity in one batch, whole or carrying the components `names`
  // names: the gather asks each entity's spine and each of those components as
  // separate statements and reads the answers back in the order it asked.
  let gather = async (
    eids: Eid[],
    opts: BindOpts = {},
    names?: string[],
  ): Promise<Bundle[]> =>
    opts.visibility
      ? visible(
        vocab,
        eids,
        names,
        { ...opts, visibility: opts.visibility },
        send,
      )
      : eids.length
      ? bundles(
        vocab,
        eids,
        await send(eids.flatMap((e) => gatherSql(vocab, e, opts, names))),
        names,
      )
      : []

  let read = async (
    query: Query,
    opts: BindOpts = {},
    comps?: string[],
  ): Promise<Bundle[]> => {
    let hits = await rows(query, opts)
    return gather(
      hits.filter((r) => r.eid != null).map((r) => String(r.eid)),
      { ...base, ...opts },
      comps,
    )
  }

  // The same answer as `read` in one trip, for a query that names a set: the
  // query and the gather of what it hits go as one batch, each statement
  // naming the hit set as a subquery rather than binding eids a first trip
  // went and found. What @yaks/graph's backwards reads ask for — see
  // ./read.ts `wholeSql` for why it is not what `read` does.
  let seek = async (query: Query, opts: BindOpts = {}): Promise<Bundle[]> => {
    let o = { ...base, ...opts }
    if (o.visibility) return read(query, o)
    return whole(
      vocab,
      await send(wholeSql(vocab, sql(vocab, query, o), o)),
    )
  }

  // One transaction: the deferred write log, the read cache, and the overlay of
  // what this transaction has written. See the header for what that buys.
  let open = () => {
    let pending: Stmt[] = []
    let retained = new Set<string>()
    // Entities this transaction wrote, as they will be once the batch lands.
    let dirty = new Map<Eid, Bundle>()
    // Entities it merely read, faithful to the database. Kept apart from the
    // overlay so a read that changed nothing never routes a query through
    // @yaks/match.
    let held = new Map<Eid, Bundle>()
    let pruned = new Set<Eid>()
    let known = new Map<Eid, Spine>()
    // The identities this transaction mints, each paired with the position of
    // its insert in `pending` — that statement's RETURNING is where its number
    // comes from once the batch lands.
    let births: { at: number; entity: Entity }[] = []
    // Whether this transaction has written something the database cannot see
    // that the death cascade would have to read: a patch touching a component
    // whose references declare a death, or a removal. Until it has, the rows
    // the database holds are the rows the batch leaves behind, and the
    // cascade's question is one statement; once it has, that statement would be
    // answering about rows that have moved, so the question is declined and
    // @yaks/graph walks it through the overlay instead.
    let moved = false

    // Learn the bundles these eids hold. The cascade can already know an
    // identity without ever having read the bundle trash must retain.
    let learn = async (eids: Eid[]): Promise<void> => {
      let ask = [...new Set(eids)].filter((eid) =>
        known.get(eid) !== null && !held.has(eid) && !dirty.has(eid)
      )
      if (!ask.length) return
      for (let b of await gather(ask, base)) {
        held.set(b.entity.eid, b)
        known.set(b.entity.eid, { num: b.entity.num, dead: dead(b) })
      }
      for (let e of ask) if (!held.has(e)) known.set(e, null)
    }

    let at = (eid: Eid): Bundle | undefined =>
      pruned.has(eid) ? undefined : dirty.get(eid) ?? held.get(eid)

    let buried = (eid: Eid): boolean => known.get(eid)?.dead == true

    let forget = (eids: Eid[]) => {
      moved = true
      for (let eid of eids) {
        pruned.add(eid)
        known.set(eid, null)
        dirty.delete(eid)
        held.delete(eid)
      }
    }

    // Mint an identity for an eid that has none, so a reference may name a
    // target created in the same batch, in any order. `flush` fills in what
    // the statement returns, before the transaction settles and before
    // anything outside can read it.
    let birth = (eid: Eid): Entity | undefined => {
      if (known.get(eid)) return
      let entity: Entity = { eid }
      births.push({ at: pending.length, entity })
      pending.push(mintSql(eid))
      pruned.delete(eid)
      known.set(eid, { dead: false })
      dirty.set(eid, { entity })
      return entity
    }

    // Send the gathered writes, then read each mint's own RETURNING back out of
    // the batch and fill in the number it handed out.
    let flush = async (): Promise<void> => {
      pending.push(...pointSql(shapes([...dirty.values()]), vocab))
      let out = await write(
        pending,
        new Map(births.map(({ at, entity }) => [at, entity.eid])),
      )
      for (let b of births) {
        let num = out?.get(b.at)
        if (num !== undefined) b.entity.num = num
      }
    }

    // The committed answer with this transaction's own entities taken out,
    // then those re-judged against the same query in their pending state.
    let overlaid = (query: Query, now: number | undefined, all: Bundle[]) => {
      if (!dirty.size && !pruned.size) return all
      let mine = matcher(query, vocab, { now: now ?? base.now })(
        [...dirty.values()].filter((b) => b.tombstone == null),
      )
      return [
        ...all.filter((b) =>
          !dirty.has(b.entity.eid) && !pruned.has(b.entity.eid)
        ),
        ...mine,
      ]
    }

    // Who dies with these entities, and what has to let go of them: the
    // recursive closure over the cascade columns and the soft references into
    // it (@yaks/sql), sent as one batch where the walk they replace cost a read
    // per rung and another per frontier. The casualties' identities are kept as
    // they come back, so `remove`, which is the next thing that happens to
    // them, asks nothing more.
    //
    // A vocabulary too wide for one statement (workerd caps a compound SELECT
    // at five terms) is asked in rounds, each still one batch: the arms are cut
    // into statements, so a round is complete only when it turns up nothing the
    // last one had not. The soft references ride every round bound to what was
    // known when it began — which is the whole of the dead exactly when the
    // round proves it, so the last round's answer is the one kept.
    let doom = async (eids: Eid[]): Promise<Doom | null> => {
      if (moved) return null
      let depth = new Map<Eid, number>()
      let gone: Gone[] = []
      let loose: Loose[] = []
      let seed = eids
      let dead = eids
      let base = 0
      for (;;) {
        let dying = doomSql(vocab, seed)
        let letting = looseSql(vocab, dead)
        let out = await send([...dying, ...letting])
        let fresh: Eid[] = []
        let least = DEEP
        for (let rows of out.slice(0, dying.length)) {
          for (let r of rows) {
            let eid = String(r.eid)
            if (depth.has(eid)) continue
            if (!known.has(eid)) {
              known.set(eid, {
                ...(r.num == null ? {} : { num: Number(r.num) }),
                dead: false,
              })
            }
            let rung = base + Number(r.depth)
            depth.set(eid, rung)
            gone.push({ eid, depth: rung })
            fresh.push(eid)
            least = Math.min(least, rung)
          }
        }
        loose = out.slice(dying.length).flatMap((rows) =>
          rows.map((r) => ({
            eid: String(r.eid),
            comp: String(r.comp),
            prop: String(r.prop),
          }))
        )
        if (narrow(vocab) || !fresh.length) break
        seed = fresh
        dead = [...depth.keys()]
        base = least
      }
      // The before-images of casualties and detached owners are read
      // together, regardless of which graph phase requests each one.
      await learn([...gone, ...loose].map(({ eid }) => eid))
      return { gone, loose }
    }

    let tx: Tx = {
      read: async (query, opts, comps) =>
        overlaid(
          query as Query,
          opts?.now,
          await read(query as Query, { ...base, ...opts }, comps),
        ).map(only(comps ? new Set(comps) : null)),
      whole: async (query, opts) =>
        overlaid(
          query as Query,
          opts?.now,
          await seek(query as Query, { ...base, ...opts }),
        ),
      // Whole, whatever was named: the overlay merges a patch onto what was
      // read, so a transaction keeps each entity whole and cuts its answer.
      get: async (eids, names) => {
        await learn(eids)
        let cut = only(names ? new Set(names) : null)
        return eids.flatMap((e) => {
          let b = at(e)
          return b ? [cut(b)] : []
        })
      },
      doom,
      patch: async (bs) => {
        moved ||= bs.some((b) => comps(b).some(([name]) => bears.has(name)))
        await learn(touched(vocab, bs))
        let born: Entity[] = []
        // `touched` puts the bundle's own eid first, then what it points at, so
        // spines land in the same first-touch order every adapter uses.
        for (let b of bs) {
          if (buried(b.entity.eid)) continue
          for (let e of touched(vocab, [b])) {
            let spine = birth(e)
            if (spine) born.push(spine)
          }
        }
        for (let b of bs) {
          let eid = b.entity.eid
          if (buried(eid) || !comps(b).length) continue
          pending.push(...patchSql(vocab, b))
          dirty.set(eid, merged(vocab, at(eid) ?? { entity: { eid } }, b))
        }
        return born
      },
      // Its tombstone row goes, so the cascade's one-statement question no
      // longer describes the batch; the identity it kept stays (@yaks/sqlite
      // `revive`).
      revive: async (eids) => {
        await learn(eids)
        for (let eid of eids) {
          let k = known.get(eid)
          if (!k?.dead) continue
          moved = true
          pending.push(unburySql(eid))
          known.set(eid, { ...k, dead: false })
          dirty.set(eid, {
            entity: at(eid)?.entity ??
              { eid, ...(k.num == null ? {} : { num: k.num }) },
          })
        }
      },
      remove: async (entities) => {
        // A tombstoned row is a row the database has not seen go, so nothing
        // after this may ask it who dies.
        moved = true
        // The cascade names casualties this transaction never read — an entity
        // that existed only because something else did. Learn the ones nothing
        // has identified yet, so the overlay knows their identity and a later
        // read sees them as dead; `doom` has usually named them already.
        await learn(entities.map((e) => e.eid))
        let now = new Date().toISOString()
        let found: Entity[] = []
        for (let e of entities) {
          let spine = known.get(e.eid)
          if (!spine) continue
          found.push(e)
          known.set(e.eid, { ...spine, dead: true })
          // Its identity as this transaction knows it: the bundle when one was
          // read, else the spine `doom` or `learn` named — a tombstone still
          // carries the number the entity was given.
          let entity = at(e.eid)?.entity ??
            { eid: e.eid, ...(spine.num == null ? {} : { num: spine.num }) }
          dirty.set(e.eid, tombstoned(entity))
        }
        pending.push(...removeSql([...vocab.all], found, now))
      },
      discard: async (entities) => {
        if (!entities.length) return
        let eids = entities.map((e) => e.eid)
        await learn(eids)
        pending.push(...eids.filter(buried).map(unburySql))
        pending.push(...eraseSql([...vocab.all], entities))
        forget(eids)
      },
      prune: async (eids) => {
        if (!eids.length) return
        let saved = await one(trashTargetsSql(eids))
        for (let row of saved) retained.add(String(row.eid))
        eids = eids.filter((eid) => !retained.has(eid))
        if (!eids.length) return
        pending.push(
          ...pointSql(
            shapes(eids.flatMap((eid) => dirty.get(eid) ?? [])),
            vocab,
          ),
        )
        pending.push(...pruneSql(vocab, eids))
        forget(eids)
      },
    }

    return {
      tx: preserving(tx, vocab, (id, at, rows) => {
        for (let row of rows) retained.add(row.entity.eid)
        pending.push(...retainSql(id, at, rows, pooled(vocab, base.derived)))
      }),
      flush,
    }
  }

  let run = async <R>(body: (tx: Tx) => R): Promise<Awaited<R>> => {
    await ready()
    let { tx, flush } = open()
    let out = await body(tx)
    await flush()
    return out
  }

  return {
    worn: worn(vocab, base.derived),
    ddl: () => schema(vocab),
    install: async () => {
      // What stood before, which only a table that did can be behind its
      // vocabulary in (@yaks/sqlite `fit`): the tables, then what each holds.
      await ready()
      let defs = (await one(defined)).map((d) => ({
        ...d,
        name: tableAsWritten(vocab, String(d.name)),
      }))
      let names = defs.map((d) => d.name).filter(fitting(vocab))
      let before = heard(defs, names, await send(asked(names)))
      await write([...tabled(vocab), ...grown(vocab, before)])
      // A rebuild to a batch, which is D1's only transaction: a table whose
      // rows the new shape refuses stays as it stood, and is told.
      let missing = Object.fromEntries(
        await Promise.all(
          Object.entries(unresolved(vocab, before)).map(
            async ([comp, checks]) => [
              comp,
              (await Promise.all(checks.map(one))).map((rows) => rows[0])
                .find(Boolean),
            ],
          ),
        ),
      )
      for (let [comp, stmts] of Object.entries(refit(vocab, before))) {
        let orphan = missing[comp]
        if (orphan) {
          report(orphaned(comp, orphan as Orphan))
          continue
        }
        await write(stmts).catch((e) => report(unfit(comp, e)))
      }
      // The indexes last: one may stand on a table just rebuilt.
      await write(indexed(vocab, true))
      await backfill()
    },
    read: async (...args) => {
      await ready()
      return read(...args)
    },
    rows: async (...args) => {
      await ready()
      return rows(...args)
    },
    get: async (eids, names, opts) => {
      await ready()
      return gather(eids, { ...base, ...opts }, names)
    },
    purgeTrash: async (id) => {
      await write([purgeTrashSql(id)])
    },
    trash: async (eids, page) =>
      eids?.length === 0 ? [] : await trashRows(
        vocab,
        base.derived,
        await one(trashSql(eids, page)),
        one,
      ),
    tx: run,
  }
}
