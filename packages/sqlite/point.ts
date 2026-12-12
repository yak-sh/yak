import { Archetypes, eidOf, namingOf } from '@yaks/archetype/sets'
import {
  and,
  col,
  eq,
  exists,
  type Expr,
  lit,
  oneOf,
  or,
  type Select,
  select,
  sub,
  table,
  val,
  type Write,
} from '@yaks/sql'
import type { Vocab } from '@yaks/vocab'
import { mintSql } from './write.ts'

type Shape = { eid: string; tables: string[] }
type Shaped = { tables: string[]; where: Expr }

let id = (eid: string) =>
  sub(select({
    cols: [col('id')],
    from: table('entity'),
    where: eq(col('eid'), val(eid)),
  }))

let pointing = (
  shapes: Shape[],
  vocab?: Vocab,
  selected?: Shaped,
): Write[] => {
  if (!shapes.length && !selected) return []
  let cache = new Archetypes(namingOf(vocab))
  let sets = new Map<
    string,
    { descriptor: string; owners: string[]; selected?: Expr }
  >()
  let group = (names: string[]) => {
    let set = cache.intern(names), held = sets.get(set.eid)
    if (!held) {
      let descriptor = JSON.stringify(set.descriptor)
      sets.set(set.eid, held = { descriptor, owners: [] })
    }
    return held
  }
  let own = (names: string[], eid: string) => {
    group(names).owners.push(eid)
  }
  for (let { eid, tables } of shapes) own(tables, eid)
  if (selected) group(selected.tables).selected = selected.where
  let descriptors = [...sets.keys()]
  let meta = cache.intern(['archetype']).eid
  own(['archetype'], meta)
  for (let eid of descriptors) own(['archetype'], eid)
  return [
    ...[...sets.keys()].map((eid) => mintSql(eid)),
    ...[...sets].map(([eid, { descriptor }]): Write => ({
      t: 'insert',
      into: 'archetype',
      cols: ['entity', 'tables'],
      rows: [[id(eid), val(descriptor)]],
      upsert: [{ on: [col('entity')] }],
    })),
    ...[...sets].map(([eid, { owners, selected }]): Write => ({
      t: 'update',
      table: 'entity',
      set: { archetype: id(eid) },
      where: or(oneOf(col('eid'), owners), ...selected ? [selected] : []),
    })),
  ]
}

/** Classification for a deferred adapter that already knows each whole shape,
 * each descriptor written by the identities of `vocab`, the one the adapter's
 * statements are written with. These statements belong in the same batch as
 * the rows they describe. */
export let pointSql = (shapes: Shape[], vocab?: Vocab): Write[] =>
  pointing(shapes, vocab)

/** Find tombstones a deferred adapter classified as empty before it counted
 * the tombstone itself. The repair checks the same predicate at write time. */
export let gravePoints = (vocab: Vocab): {
  probe: Select
  repair: () => Write[]
} => {
  let where = and(
    eq(col('archetype', 'entity'), id(eidOf([]))),
    exists(select({
      cols: [lit(1)],
      from: table('tombstone'),
      where: eq(col('entity', 'tombstone'), col('id', 'entity')),
    })),
  )
  return {
    probe: select({
      cols: [lit(1)],
      from: table('entity'),
      where,
      limit: lit(1),
    }),
    repair: (): Write[] =>
      pointing([], vocab, { tables: ['tombstone'], where }),
  }
}
