// Cosine ranking over canonical vectors. A copy held in memory (./held.ts)
// selects the candidates where there is one; the native engine, on a shared
// file whose copy is not held yet. Every candidate is scored from its current
// float vector before the final cut.
//
// A {@link Screen} is the other half of "nearest": nearest among what. The
// eight nearest entities of any kind are the wrong eight for `.near=X&.memory`
// — intersecting them with "and a memory" usually leaves nothing — so the rest
// of the query comes in as a statement selecting the ids it admits, only those
// vectors are candidates, and the cut to `limit` happens after. Filter, then
// rank, then cut.
//
// A neighbour carries its integer owner id beside its eid for SQL ranking.

import type { Eid } from '@yaks/graph'
import {
  among,
  and,
  as,
  at,
  col,
  eq,
  exists,
  join,
  lit,
  not,
  oneOf,
  select,
  type Selection,
  type Statements,
  table,
  val,
} from '@yaks/sql'
import { TABLE } from './ddl.ts'
import { ranked, searching } from './held.ts'
import { admitted, candidates } from './native.ts'
import { unit, vectorIn } from './vector.ts'
import { scored, type Vector } from './score.ts'

/**
 * One semantic neighbour: the entity, the integer id its rows key on, and how
 * similar it is (1 identical, 0 unrelated).
 */
export type Near = { entity: Eid; owner: number; similarity: number }

/**
 * A statement selecting, as `id`, the integer ids of the entities a neighbour
 * must be among — what @yaks/sql's `screen` compiled for the rest of the query,
 * passed straight in (the same interface @yaks/fts's `find` takes).
 */
export type Screen = Selection

/**
 * A ranking: the nearest `limit` entities to a query vector, most similar
 * first, among the entities `within` allows. {@link nearest} is the exact one;
 * an approximate index has the same type, and one that cannot honour `within`
 * returns the wrong neighbourhood for every query that also filters.
 */
export type Rank = (
  query: Float32Array,
  limit: number,
  within?: Screen,
) => Near[]

// The vectors in one model's space whose entity still exists, among what the
// screen admits, and only the `pool` where the index narrowed it. Deleted
// entities are excluded here as well as pruned by the sweep: a delete between
// two sweeps must not leave a neighbour that no longer exists.
let e = at('e')
let o = at('o')
let vectors = (
  db: Statements,
  model: string,
  within?: Screen,
  pool?: number[],
) =>
  db.query(select({
    cols: [as(e('owner'), 'owner'), as(e('vec'), 'vec')],
    from: table(TABLE, 'e'),
    where: and(
      ...(pool ? [oneOf(e('owner'), pool)] : []),
      eq(e('model'), val(model)),
      not(exists(select({
        cols: [lit(1)],
        from: table('tombstone', 't'),
        where: eq(col('entity', 't'), e('owner')),
      }))),
      // The pool was drawn from what the screen admits already. Without one,
      // every vector is read, so the screen is read whole once.
      ...(within && !pool ? [among(e('owner'), within)] : []),
    ),
  }))

let vectorRows = function* (
  rows: ReturnType<typeof vectors>,
): Generator<Vector> {
  for (let row of rows) {
    yield { owner: Number(row.owner), vector: vectorIn(row.vec as Uint8Array) }
  }
}

/**
 * The vector stored for an entity under a model, or null when it has none —
 * because it holds no text, because the sweep has not reached it, or because
 * the model moved and its row belongs to the old space.
 */
export let vectorOf = (
  db: Statements,
  entity: Eid,
  model: string,
  within?: Screen,
): Float32Array | null => {
  let row = db.query(select({
    cols: [as(e('vec'), 'vec')],
    from: table(TABLE, 'e'),
    joins: [join(table('entity', 'o'), eq(o('id'), e('owner')))],
    where: and(
      eq(o('eid'), val(entity)),
      eq(e('model'), val(model)),
      ...within ? [admitted(within, e('owner'))] : [],
    ),
  }))[0]
  return row ? unit(Float32Array.from(vectorIn(row.vec as Uint8Array))) : null
}

/** How a search is narrowed beyond "the nearest few". */
export type NearOpts = {
  /** the model whose space to search — the one the vectors were stored under */
  model: string
  /** how many neighbours at most (default 8) */
  limit?: number
  /** the similarity a neighbour must reach to count at all (default 0) */
  floor?: number
  /** an entity to leave out — nothing is its own neighbour */
  without?: Eid
  /** the ids a neighbour must be among — what the rest of the query selects */
  within?: Screen
}

/** The entities nearest a query vector, most similar first. */
export let nearest = (
  db: Statements,
  query: Float32Array,
  opts: NearOpts,
): Near[] => {
  let limit = opts.limit ?? 8
  if (limit <= 0) return []
  let floor = opts.floor ?? 0
  let without = opts.without && db.query(select({
    cols: [col('id')],
    from: table('entity'),
    where: eq(col('eid'), val(opts.without)),
  }))[0]?.id
  let held = searching(db, opts.model)
  if (held) {
    return ranked(db, held, query, {
      limit,
      floor,
      without: without == null ? undefined : Number(without),
      within: opts.within,
    })
  }
  let pool = candidates(db, query, {
    model: opts.model,
    need: limit + (without == null ? 0 : 1),
    within: opts.within,
  }) ?? undefined
  if (pool && !pool.length) return []
  let hits = scored(
    query,
    vectorRows(vectors(db, opts.model, opts.within, pool)),
    {
      limit,
      floor,
      without: without == null ? undefined : Number(without),
    },
  )
  let owners = hits.map((h) => h.owner)
  if (!owners.length) return []
  let eids = new Map(
    db.query(select({
      cols: [col('id'), col('eid')],
      from: table('entity'),
      where: among(col('id'), owners.map((id) => val(id))),
    })).map((r) => [Number(r.id), String(r.eid)]),
  )
  return hits.map(({ owner, similarity }) => ({
    entity: eids.get(owner)!,
    owner,
    similarity,
  }))
}
