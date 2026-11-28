import type { Eid } from '@yaks/graph'
import {
  and,
  at,
  col,
  eq,
  exists,
  join,
  lit,
  not,
  populated,
  select,
  type Statements,
  table,
  val,
} from '@yaks/sql'
import { admitted } from './native.ts'
import type { Near, Rank, Screen } from './near.ts'
import { scored } from './score.ts'
import { pack, unit, unpack } from './vector.ts'

/** Bytes of an image with the media type its embedder consumes. */
export type ImageInput = { bytes: Uint8Array; mediaType: string }

export type ImageIndex = {
  get: (eid: Eid, within?: Screen) => Float32Array | null
  nearest: Rank
  put: (eid: Eid, vector: Float32Array) => Promise<boolean>
  putAll: (vectors: Map<Eid, Float32Array>) => Promise<Set<Eid>>
  drop: (eid: Eid) => void
  clear: () => void
}

let IMAGES = 'image_embedding'

/** Whether a store has vectors already, without creating an index. */
export let hasImages = (db: Pick<Statements, 'query'>): boolean =>
  populated(db, IMAGES)

/** The image vector space of one store. Vectors live in derived storage and
 * never in a bundle, journal entry or call result. Text sweeps own their
 * separate index, including when both sources describe the same entity. */
export let imageIndex = (db: Statements, model: string): ImageIndex => {
  let images = IMAGES, i = at('i'), e = at('e')
  let from = table(images, 'i')
  let joins = [join(table('entity', 'e'), eq(e('id'), i('owner')))]
  let gone = table('tombstone', 't')
  let live = not(exists(select({
    cols: [lit(1)],
    from: gone,
    where: eq(col('entity', 't'), i('owner')),
  })))
  let matching = eq(i('model'), val(model))
  let ready = -1
  let ensure = () => {
    let now = db.revision('schema')
    if (ready == now) return
    db.query({
      t: 'create table',
      name: images,
      ifNot: true,
      cols: [
        {
          name: 'owner',
          type: 'integer',
          notNull: true,
          ref: { table: 'entity', cols: ['id'] },
        },
        { name: 'model', type: 'text', notNull: true },
        { name: 'vec', type: 'blob', notNull: true },
      ],
      keys: [{ pk: ['owner', 'model'] }],
    })
    db.query({
      t: 'create trigger',
      name: 'image_embedding_tombstone',
      ifNot: true,
      timing: 'after',
      event: 'insert',
      on: 'tombstone',
      body: [{
        t: 'delete',
        from: images,
        where: eq(col('owner'), col('entity', 'new')),
      }],
    })
    ready = db.revision('schema')
  }
  let every = (eid?: Eid, within?: Screen) => {
    ensure()
    return db.query(select({
      cols: [i('owner'), e('eid'), i('vec')],
      from,
      joins,
      where: and(
        matching,
        live,
        ...eid ? [eq(e('eid'), val(eid))] : [],
        ...within ? [admitted(within, i('owner'))] : [],
      ),
    }))
  }
  let owners = (eid: Eid) =>
    select({
      cols: [col('id')],
      from: table('entity'),
      where: eq(col('eid'), val(eid)),
    })
  let putAll = async (vectors: Map<Eid, Float32Array>) =>
    await db.atomic(() => {
      ensure()
      let saved = new Set<Eid>()
      for (let [eid, vector] of vectors) {
        let owned = owners(eid)
        let rows = db.query({
          t: 'insert',
          into: images,
          cols: ['owner', 'model', 'vec'],
          q: {
            ...owned,
            cols: [col('id'), val(model), val(pack(unit(vector)))],
            where: and(
              owned.where!,
              not(exists(select({
                cols: [lit(1)],
                from: gone,
                where: eq(col('entity', 't'), col('id', 'entity')),
              }))),
            ),
          },
          upsert: [{
            on: [col('owner'), col('model')],
            set: { vec: col('vec', 'excluded') },
          }],
          returning: [col('owner')],
        })
        if (rows.length) saved.add(eid)
      }
      return saved
    })
  return {
    get: (eid, within) => {
      let [row] = every(eid, within)
      return row ? unpack(row.vec as Uint8Array) : null
    },
    nearest: (query, limit, within): Near[] => {
      let rows = every(undefined, within)
      let ids = new Map(rows.map((row) => [Number(row.owner), String(row.eid)]))
      let ranked = scored(
        query,
        rows.map((row) => ({
          owner: Number(row.owner),
          vector: unpack(row.vec as Uint8Array),
        })),
        { limit },
      )
      return ranked.map((row) => ({ ...row, entity: ids.get(row.owner)! }))
    },
    put: async (eid, vector) =>
      (await putAll(new Map([[eid, vector]]))).has(eid),
    putAll,
    drop: (eid) => {
      ensure()
      let [row] = db.query(owners(eid))
      if (row) {
        db.query({
          t: 'delete',
          from: images,
          where: and(
            eq(col('owner'), val(Number(row.id))),
            eq(col('model'), val(model)),
          ),
        })
      }
    },
    clear: () => {
      ensure()
      db.query({
        t: 'delete',
        from: images,
        where: eq(col('model'), val(model)),
      })
    },
  }
}
