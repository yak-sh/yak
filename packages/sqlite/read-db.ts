// The file reader: the platform's SQLite (`#platform`) opened read-only. It
// shares the Driver boundary with the writer, without templates or a watch.
// Extensions can read existing indexes; SQLite's read-only handle refuses any
// metadata they try to write.
import { engine } from '#platform'
import type { Engine } from '@yaks/sql/engine'
import type { Opened } from './db.ts'
import { type Param, render, type Row } from '@yaks/sql'
import { driver } from './driver.ts'
import { prepared } from './native.ts'

/** Stop what a connection opened here is running, by its `address` and from
 * any thread; absent where the platform's SQLite cannot. */
export let interrupt: Engine['interrupt'] = engine.interrupt

/** Open an existing SQLite file for reading, without changing journal
 * settings. Queries use the same SQL AST, snapshots and tracing as the
 * writable driver, and every row decoded counts against the read running
 * (./budget.ts). */
export let open = (path: string): Opened => {
  let db = engine.open(path, { readOnly: true })
  try {
    let memory = path == ':memory:' || path == ''
    db.exec(
      render({ t: 'pragma', name: 'busy_timeout', value: memory ? 0 : 60_000 })
        .sql,
    )
    let ran = prepared(db)
    let run = (sql: string, params: Param[]): Row[] => {
      try {
        return ran(sql, params)
      } catch (error) {
        if (
          error instanceof Error && /readonly database/.test(error.message)
        ) {
          throw new Error('the read-only database refuses a write', {
            cause: error,
          })
        }
        throw error
      }
    }
    return Object.assign(driver(run, { file: !memory }), {
      ...db.extension && { extension: (file: string) => db.extension!(file) },
      ...db.scalar && { scalar: db.scalar },
      ...engine.interrupt && { address: db.address },
      close: () => db.close(),
    })
  } catch (error) {
    db.close()
    throw error
  }
}
