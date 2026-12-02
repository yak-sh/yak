// Socket state too large for an attachment lives in the object's SQLite.

import { col, eq, select, table, val } from '@yaks/sql'
import { driver, type DurableStorage } from './sql.ts'

export class MissingSubscriptions extends Error {
  constructor(id: string) {
    super(`socket subscriptions missing: ${id}`)
  }
}

let rows = <T>(storage: DurableStorage, name: string, data: string) => {
  let sql = driver(storage)
  sql.query({
    t: 'create table',
    name,
    ifNot: true,
    cols: [
      { name: 'id', type: 'text', pk: true },
      { name: data, type: 'text', notNull: true },
    ],
  })
  return {
    read: (id: string): T | undefined => {
      let [row] = sql.query(select({
        cols: [col(data)],
        from: table(name),
        where: eq(col('id'), val(id)),
      }))
      if (row) return JSON.parse(String(row[data]))
    },
    write: (id: string, value: T) =>
      // An update in place, not a replace: replacing deletes the row and its
      // key and inserts both again, two rows billed for each watch a page
      // opens or closes.
      void sql.query({
        t: 'insert',
        into: name,
        cols: ['id', data],
        rows: [[val(id), val(JSON.stringify(value))]],
        upsert: [{
          on: [col('id')],
          set: { [data]: col(data, 'excluded') },
        }],
      }),
    delete: (id: string) =>
      void sql.query({
        t: 'delete',
        from: name,
        where: eq(col('id'), val(id)),
      }),
  }
}

export let holds = (storage: DurableStorage) => {
  let store = rows<Record<string, string | true>>(
    storage,
    'socket_subscriptions',
    'queries',
  )
  return {
    ...store,
    read: (id: string) => {
      let map = store.read(id)
      if (!map) throw new MissingSubscriptions(id)
      return map
    },
  }
}

export let checkpoints = <T>(storage: DurableStorage) =>
  rows<T>(storage, 'socket_delivery', 'checkpoints')
