// Keeping the vectors in step with the text, off the write path.
//
// Embedding is slow and usually remote; a write is neither. So nothing here
// runs when a row changes: a trigger notes the entity (./owed.ts), and the
// sweep runs on its own schedule and settles what was noted — it deletes the
// vectors of entities that no longer have text, and re-embeds the ones whose
// text (or model) changed. What decides "changed" is the content hash stored
// beside each vector, so an entity queued without its text moving costs a
// read and no call to the embedder.
//
// The sweep is the only asynchronous thing in this package, because an embedder
// may be a network call. Everything a query touches stays synchronous.

import type { Eid } from '@yaks/graph'
import { after, type Clock, system } from '@yaks/fp'
import {
  and,
  as,
  at,
  col,
  descriptorHolds,
  each,
  eq,
  exists,
  fn,
  from,
  isNull,
  type Join,
  join,
  lit,
  not,
  or,
  select,
  type Statements,
  sub,
  table,
  val,
} from '@yaks/sql'
import { type Embedder, hash, Refused } from './embedder.ts'
import { allowed, type Field, present, tablesIn, trimmed } from './fields.ts'
import { TABLE } from './ddl.ts'
import { type Due, due, left, owe, paid, watch } from './owed.ts'
import { fill, filling } from './fill.ts'
import { pack, packCodes, unit } from './vector.ts'
import { prepare } from './native.ts'
import { absorb } from './held.ts'
import { heal, put as code } from './coded.ts'

/** How many queued entities one sweep takes by default. */
export let BATCH = 64

/**
 * One entity's embeddable text: its integer owner id, its eid, the text of all
 * its embedded fields joined together, and the hash of the vector already
 * stored for it (null when it has none).
 */
export type Source = {
  owner: number
  entity: Eid
  text: string
  had: string | null
}

// The pieces joined per entity, in field order: the rows arrive sorted by
// owner and field. Assembled here rather than with a SQL group_concat because
// the order matters and SQLite does not guarantee one for an aggregate, and
// because the pieces may come from several statements (./fields.ts `pieces`).
let assemble = (
  rows: { owner: number; eid: Eid; had: string | null; t: string }[],
): Source[] => {
  let by = new Map<number, Source>()
  for (let r of rows) {
    let s = by.get(r.owner) ??
      { owner: r.owner, entity: r.eid, text: '', had: r.had }
    s.text = s.text ? `${s.text}\n${r.t}` : r.t
    by.set(r.owner, s)
  }
  return [...by.values()]
}

/**
 * Every entity that still exists and has text to embed — or those of `owners`
 * that do — its text assembled and its stored hash beside it. Deleted entities
 * are left out, so an entity stops being a neighbour as soon as it is deleted.
 */
export let sources = (
  db: Statements,
  wanted: Field[],
  owners?: number[],
): Source[] => {
  // The fields a table stands for. Their exclusions stay whole for the
  // descriptor, which names what an entity wears without reading a table; a
  // read of the tables themselves reads only those that stand.
  let fields = present(db, wanted, false)
  let names = tablesIn(db)
  let o = at('o'), e = at('e')
  // Shared exclusions are one property of the owner. Its descriptor answers
  // all of them in one seek, rather than seeking every excluded table for
  // every text field. Partial and older stores keep the physical-table check.
  let excluded = fields[0]?.not ?? []
  let classified = db.archetypes && excluded.length > 0 &&
    fields.every((f) => JSON.stringify(f.not ?? []) == JSON.stringify(excluded))
  let a = at('a')
  let eligibility = classified
    ? or(
      and(
        not(isNull(a('entity'))),
        ...excluded.map((name) =>
          not(
            db.holds?.(a('tables'), name) ??
              descriptorHolds(a('tables'), undefined, name),
          )
        ),
      ),
      and(
        isNull(a('entity')),
        ...allowed(trimmed(fields[0], names), col('entity', 'c')),
      ),
    )
    : undefined
  // One row supplies every field of a component. Resolving a body can seek
  // another table, so read it once and drop blank pieces after it comes back.
  let groups = new Map<string, { field: Field; ord: number }[]>()
  fields.forEach((field, ord) => {
    let key = JSON.stringify([field.comp, field.on, field.not ?? []])
    groups.set(key, [...groups.get(key) ?? [], { field, ord }])
  })
  // A row already resolves its owner's descriptor for shared exclusions.
  // Retain that complete shape for this read alone; it can prove a later
  // component or scope absent without seeking its table. Owners for which no
  // row supplied a descriptor still take the physical-table path.
  let shapes = new Map<number, Set<string>>()
  let rows = [...groups.values()].flatMap((group) => {
    let { field } = group[0]
    let selected = owners?.filter((owner) => {
      let shape = shapes.get(owner)
      return !shape ||
        shape.has(field.comp) && (!field.on || shape.has(field.on))
    })
    if (selected && !selected.length) return []
    let c = at('c'), w = at('w')
    let values = group.map(({ field: f }, i) => {
      let stored = c(f.prop)
      return as(f.text ? f.text(stored) : stored, `t${i}`)
    })
    // Asked about some owners, the read starts from them: one seek of the
    // component and one of the entity each. Left to its statistics, SQLite
    // may scan every entity and test each against the list instead (it did
    // after a bulk load, 79,000 rows a batch), so CROSS JOIN, whose order it
    // keeps, spells the order out.
    let how: Join['how'] = selected ? 'cross' : 'join'
    return db.query(select({
      cols: [
        as(o('id'), 'owner'),
        as(o('eid'), 'eid'),
        as(e('hash'), 'had'),
        ...classified && owners ? [as(a('tables'), 'shape')] : [],
        ...values,
      ],
      from: selected
        ? from(each([...new Set(selected)]), 'w')
        : table(field.comp, 'c'),
      joins: [
        ...selected
          ? [{
            how,
            src: table(field.comp, 'c'),
            on: eq(c('entity'), w('value')),
          }]
          : [],
        { how, src: table('entity', 'o'), on: eq(o('id'), c('entity')) },
        ...field.on
          ? [
            join(
              table(field.on, 'scope'),
              eq(col('entity', 'scope'), c('entity')),
            ),
          ]
          : [],
        ...classified
          ? [{
            how: 'left' as const,
            src: table('archetype', 'a'),
            on: eq(a('entity'), o('archetype')),
          }]
          : [],
        {
          how: 'left',
          src: table(TABLE, 'e'),
          on: eq(e('owner'), c('entity')),
        },
      ],
      where: and(
        ...eligibility
          ? [eligibility]
          : allowed(trimmed(field, names), c('entity')),
        not(exists(select({
          cols: [lit(1)],
          from: table('tombstone', 't'),
          where: eq(col('entity', 't'), c('entity')),
        }))),
      ),
    })).flatMap((r) => {
      if (r.shape != null) {
        let text = String(r.shape)
        let shape = db.named ? db.named(text) : JSON.parse(text)
        if (
          Array.isArray(shape) && shape.every((name) => typeof name == 'string')
        ) {
          shapes.set(Number(r.owner), new Set(shape))
        }
      }
      return group.flatMap(({ ord }, i) => {
        let t = String(r[`t${i}`] ?? '')
        // Match SQLite trim's explicit whitespace list, including preserving
        // non-breaking spaces that are meaningful text under the same rule.
        if (!/[^ \t\n\r\v\f]/.test(t)) return []
        return [{
          owner: Number(r.owner),
          eid: String(r.eid),
          had: r.had == null ? null : String(r.had),
          ord,
          t,
        }]
      })
    })
  })
  return assemble(rows.sort((a, b) => a.owner - b.owner || a.ord - b.ord))
}

/**
 * Store a source's vector, replacing whatever its owner had, and say whether
 * it did. The vector was made from text read before the model was asked, and
 * anything may run while it answers: the identity may be gone by then (the
 * write that made it rolled back, the store was emptied) or its integer id
 * may name another entity (an emptied store planted again). So the row is
 * written only while the owner's id still names the source's entity.
 */
export let put = (
  db: Statements,
  source: Pick<Source, 'owner' | 'entity' | 'text'>,
  model: string,
  vec: Float32Array,
): boolean =>
  stored(db, { ...source, hash: hash(model, source.text) }, model, vec)

let stored = (
  db: Statements,
  source: { owner: number; entity: Eid; hash: string },
  model: string,
  vec: Float32Array,
): boolean => {
  let fresh = (k: string) => col(k, 'excluded')
  let units = unit(vec)
  let wrote = db.query({
    t: 'insert',
    into: TABLE,
    cols: ['owner', 'model', 'hash', 'vec'],
    q: select({
      cols: [
        col('id'),
        val(model),
        val(source.hash),
        // A row of codes takes a quarter of the bytes. An exclusive store (a
        // Durable Object's) keeps floats until its rollbacks can read codes.
        val(db.ownership == 'shared' ? packCodes(units) : pack(units)),
      ],
      from: table('entity'),
      where: and(
        eq(col('id'), val(source.owner)),
        eq(col('eid'), val(source.entity)),
      ),
    }),
    upsert: [{
      on: [col('owner')],
      set: {
        model: fresh('model'),
        hash: fresh('hash'),
        vec: fresh('vec'),
        at: fresh('at'),
      },
    }],
    returning: [col('owner')],
  }).length > 0
  if (wrote) code(db, source.owner, units)
  return wrote
}

// Delete one entity's vector: it has no text to make one from, or its text
// was refused.
let drop = (db: Statements, owner: number): void =>
  void db.query({
    t: 'delete',
    from: TABLE,
    where: eq(col('owner'), val(owner)),
  })

// Whether any stored vector was made by another model. Asked only once the
// queue is empty, so a model change queues everything once, not every pass.
// The smallest and largest model name, each read off the model index: a scan
// for one that differs would read every vector.
let moved = (db: Statements, model: string): boolean => {
  let edge = (f: string) =>
    sub(select({ cols: [fn(f, col('model'))], from: table(TABLE) }))
  let [r] = db.query(
    select({ cols: [as(edge('min'), 'lo'), as(edge('max'), 'hi')] }),
  )
  return r.lo != null && (r.lo != model || r.hi != model)
}

/**
 * Owe every text its vector again when a stored one was made by another model,
 * and say whether it did: what a host asks where its model may have changed (a
 * deploy), since a sweep looks only once nothing else is owed.
 */
export let remodel = (
  db: Statements,
  fields: Field[],
  model: string,
): boolean | Promise<boolean> => {
  if (!moved(db, model)) return false
  return after(owe(db, fields), () => true)
}

// The vectors for a batch of texts, asked for together; a text the embedder
// refused is its `Refused`. The embedder isolates each refusal when it
// batches requests. Anything else stops the sweep.
export let embedAll = (
  embedder: Embedder,
  texts: string[],
): Promise<(Float32Array | Refused)[]> => {
  return Promise.all(texts.map(async (t) => {
    try {
      return await embedder.embed(t)
    } catch (error) {
      if (error instanceof Refused) return error
      throw error
    }
  }))
}

/** What one sweep did. */
export type Swept = {
  /** how many entities were (re)embedded */
  fresh: number
  /** how many are queued, plus one while reconciliation still has more */
  left: number
  /** the texts the embedder refused: their entities have no vector */
  refused: { entity: Eid; error: Refused }[]
}

/**
 * One pass: make the queue's triggers match the fields (./owed.ts `watch`),
 * then settle the newest `limit` queued entities — embed what changed, delete
 * the vectors of what has no text, and leave the rest as they are. An
 * embedder that cannot be reached stops the pass: what it took stays queued
 * for the next one, and the error reaches the caller rather than being
 * swallowed into a quietly half-embedded corpus.
 */
export let sweep = async (
  db: Statements,
  fields: Field[],
  embedder: Embedder,
  limit = BATCH,
  queued?: Due[],
): Promise<Swept> => {
  let { model } = embedder
  let todo = await take(db, fields, model, limit, queued)
  let got = await embedAll(embedder, todo.map((t) => t.text))
  let made = todo.map(({ text: _, ...t }, i) => {
    let vec = got[i]
    return { ...t, vec: vec instanceof Refused ? null : vec }
  })
  let fresh = await keep(db, model, made)
  let refused = todo.flatMap(({ entity }, i) => {
    let error = got[i]
    return error instanceof Refused ? [{ entity, error }] : []
  })
  return { fresh, left: left(db), refused }
}

/** A queued text to embed: its owner, the count it was read at, and the hash
 * its vector is kept under. */
export type Taken = Due & { entity: Eid; text: string; hash: string }

/** What a {@link Taken} text came to: its vector, or null where the model
 * refused it. */
export type Made = Omit<Taken, 'text'> & { vec: Float32Array | null }

/**
 * The newest `limit` queued entities whose text `model` has yet to embed, each
 * still queued until {@link keep}. Those with no text lose their vector, and
 * they and those whose text did not change are settled here.
 */
export let take = async (
  db: Statements,
  fields: Field[],
  model: string,
  limit = BATCH,
  queued?: Due[],
): Promise<Taken[]> => {
  // A host may have just read the first batch to decide whether to start.
  // Trigger changes can queue more text, so only reuse it while they stood.
  let moved = await watch(db, fields)
  if (!moved) await fill(db, present(db, fields))
  let owed = !moved && queued?.length ? queued : due(db, limit)
  if (!owed.length && !filling(db) && await remodel(db, fields, model)) {
    owed = due(db, limit)
  }
  let by = new Map(
    sources(db, fields, owed.map((d) => d.owner)).map((s) => [s.owner, s]),
  )
  let todo: Taken[] = [], rest: Due[] = []
  for (let d of owed) {
    let s = by.get(d.owner)
    let key = s && hash(model, s.text)
    if (!s || !key || s.had == key) rest.push(d)
    else todo.push({ ...d, entity: s.entity, text: s.text, hash: key })
  }
  if (rest.length) {
    await db.atomic(() => {
      for (let d of rest) {
        if (!by.has(d.owner)) drop(db, d.owner)
        paid(db, d)
      }
    })
  }
  return todo
}

/** Keep what {@link take}'s texts came to and settle each, unless a write
 * queued it again meanwhile. Answers how many vectors were stored. */
export let keep = async (
  db: Statements,
  model: string,
  made: Made[],
): Promise<number> => {
  let fresh = 0
  if (!made.length) return fresh
  await db.atomic(() => {
    let shape = made.find((m) => m.vec)?.vec
    if (shape) prepare(db, shape.length)
    for (let m of made) {
      if (!m.vec) drop(db, m.owner)
      else if (stored(db, m, model, m.vec)) fresh++
      paid(db, m)
    }
  })
  return fresh
}

// A turn for the rest of the thread between batches of codes.
let pause = (time: Clock) => new Promise<void>((done) => time.after(0, done))

/** What one {@link drain} did: how many vectors it made, and the texts the
 * embedder refused. */
export type Drained = { fresh: number; refused: Swept['refused'] }

/**
 * Sweep pass after pass until nothing is owed, folding each pass into the
 * vectors this process holds (./held.ts `absorb`), then code every vector that
 * has no codes (./coded.ts), and stop. A
 * host with nothing standing between requests (a Durable Object sleeps) runs
 * this when a write asks; the service (./service.ts) runs it, then waits. An
 * aborted `signal` stops it after the pass it is in. An embedder that cannot
 * be reached throws, and what it took stays owed.
 */
export let drain = async (
  db: Statements,
  fields: Field[],
  embedder: Embedder,
  opts: {
    batch?: number
    signal?: AbortSignal
    /** The first batch already read by the host, with its queue generations. */
    queued?: Due[]
    /** The clock used to yield between bounded passes. */
    clock?: Clock
  } = {},
): Promise<Drained> => {
  let done: Drained = { fresh: 0, refused: [] }
  let queued = opts.queued
  let time = opts.clock ?? system
  for (;;) {
    let swept = await sweep(db, fields, embedder, opts.batch, queued)
    queued = undefined
    done.fresh += swept.fresh
    done.refused.push(...swept.refused)
    await db.atomic(() => prepare(db))
    absorb(db)
    if (opts.signal?.aborted) return done
    if (!swept.left) {
      while (await heal(db) && !opts.signal?.aborted) await pause(time)
      return done
    }
    await pause(time)
    if (opts.signal?.aborted) return done
  }
}
