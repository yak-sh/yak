// Read addresses out of the same physical stream that will be sealed as the
// directory copy. References in the graph's SQL layout are integer row IDs.
import type { Line, Value } from '@yaks/durable-object/snapshot'
import { storeName } from '@yaks/platform/names'
import { platformDoc } from '@yaks/platform/vocab'
import directory from '@yaks/platform/vocab/directory.vocab.json' with {
  type: 'json',
}
import { edgeDoc } from '@yaks/edge/vocab'
import { loadVocab, type Vocab, type VocabDoc } from '@yaks/vocab'

import type { StoreAddress } from './restore.ts'
export type { StoreAddress } from './restore.ts'

type Row = Record<string, Value>
let columns = {
  space: ['entity', 'slug'],
  app: ['entity', 'space', 'slug', 'store'],
  former: ['entity', 'slug'],
  demo: ['entity', 'store'],
  visit: ['entity', 'store', 'adopted'],
  edge: ['entity', 'to'],
  entity: ['id', 'eid'],
  tombstone: ['entity'],
}
type Table = keyof typeof columns
export let inventoryWords: Vocab = loadVocab([
  { $defs: { space: platformDoc.$defs!.space, app: platformDoc.$defs!.app } },
  {
    $defs: {
      demo: directory.$defs.demo,
      visit: directory.$defs.visit,
      former: directory.$defs.former,
    },
  } as VocabDoc,
  edgeDoc,
])
let labels = Object.keys(columns) as Table[]
let labelOf = new Map(
  labels.flatMap((name) =>
    [[name, name], [inventoryWords.stored(name), name]] as const
  ),
)
let actual = (name: Table, col: string, physical: boolean) =>
  physical && col != 'entity' ? inventoryWords.stored(name, col) : col
let text = (row: Row, col: string): string => {
  let v = row[col]
  if (typeof v == 'string' && v) return v
  throw new Error(`directory backup is missing ${col}`)
}
let id = (v?: Value) =>
  typeof v == 'object' && v && 'int' in v ? v.int : String(v)

/** Read `edge` after `visit` and `entity` after all the component rows, to
 * retain only IDs the backup inventory actually refers to. */
export let inventoryLast: readonly string[] = [
  inventoryWords.stored('edge'),
  'edge',
  'entity',
  'tombstone',
]

export type InventoryReading = {
  read(line: Line): void
  addresses(): StoreAddress[]
}

export let inventoryReading = (): InventoryReading => {
  let schema = new Map<Table, [string, number][]>()
  let rows = {
    space: new Map<string, Row>(),
    app: new Map<string, Row>(),
    former: new Map<string, Row>(),
    demo: new Map<string, Row>(),
    visit: new Map<string, Row>(),
    edge: new Map<string, Row>(),
    entity: new Map<string, Row>(),
    tombstone: new Map<string, Row>(),
  }
  let complete = false
  return {
    read(line) {
      if (complete) throw new Error('directory backup has data after its end')
      if ('snapshot' in line) {
        for (let { name, cols } of line.plan.tables) {
          let label = labelOf.get(name)
          if (!label) continue
          schema.set(
            label,
            columns[label].map((
              c,
            ) => [c, cols.indexOf(actual(label, c, label != name)) + 1]),
          )
        }
        for (let table of ['entity', 'space', 'app'] as const) {
          if (!schema.has(table)) {
            throw new Error(`directory backup has no ${table} table`)
          }
        }
      } else if ('end' in line) complete = true
      else {
        let table = labelOf.get(line.table)
        if (!table) return
        let fields = schema.get(table)
        if (!fields) {
          throw new Error(`directory backup has no ${table} definition`)
        }
        for (let cells of line.rows) {
          let key = id(cells[fields[0][1]])
          if (table == 'edge' && !rows.visit.has(key)) continue
          if (table == 'tombstone' && !rows.entity.has(key)) continue
          if (
            table == 'entity' && !rows.space.has(key) &&
            !rows.app.has(key) && !rows.visit.has(key)
          ) continue
          rows[table].set(
            key,
            Object.fromEntries(
              fields.map(([c, i]) => [c, i ? cells[i] : null]),
            ),
          )
        }
      }
    },
    addresses() {
      if (!complete) throw new Error('directory backup has no closing line')
      let eid = (key: string) => text(rows.entity.get(key) ?? {}, 'eid')
      let live = (key: string) => !rows.tombstone.has(key)
      // One in the trash has given up its slug and keeps it in `former`.
      let slug = (row: Row, key: string) =>
        text(row.slug ? row : rows.former.get(key) ?? {}, 'slug')
      let stores: StoreAddress[] = []
      let address = new Map<string, { app: string; space: string }>()
      for (let key of rows.space.keys()) {
        if (live(key)) {
          stores.push({ kind: 'operator', handle: eid(key), space: eid(key) })
        }
      }
      for (let [key, app] of rows.app) {
        if (!live(key)) continue
        let spaceKey = id(app.space), space = rows.space.get(spaceKey)
        if (!space || !live(spaceKey)) continue
        let ids = { app: eid(key), space: eid(spaceKey) }
        address.set(key, ids)
        stores.push({
          kind: 'app',
          ...ids,
          handle: typeof app.store == 'string' && app.store
            ? app.store
            : storeName({ slug: slug(space, spaceKey) }, {
              slug: slug(app, key),
            }),
        })
        let demo = rows.demo.get(key)
        if (demo) {
          stores.push({ kind: 'sample', ...ids, handle: text(demo, 'store') })
        }
      }
      for (let [key, visit] of rows.visit) {
        if (!live(key) || visit.adopted != null) continue
        let ids = address.get(id(rows.edge.get(key)?.to))
        if (ids) {
          stores.push({
            kind: 'visit',
            ...ids,
            visit: eid(key),
            handle: text(visit, 'store'),
          })
        }
      }
      return stores
    },
  }
}
