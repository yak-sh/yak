// Count native statement executions, including the cached driver's schema
// probes. Installed only in the separate counts process, never during timing.
// `top()` lists the statements that ran since the last reset by their text:
// how often each ran, how many times it was prepared, and the milliseconds
// spent running it.
import '../packages/sqlite/sqlitepath.ts'
import { Database } from '@yaks/sqlite/testing'

type Spent = { runs: number; prepared: number; ms: number }

export function sqlStatements() {
  let count = 0
  let spent = new Map<string, Spent>()
  let of = (sql: string) => {
    let s = spent.get(sql)
    if (!s) spent.set(sql, s = { runs: 0, prepared: 0, ms: 0 })
    return s
  }
  let prepare = Database.prototype.prepare
  Database.prototype.prepare = function (
    this: Database,
    ...args: Parameters<typeof prepare>
  ) {
    let start = performance.now()
    let statement = prepare.apply(this, args)
    let mine = of(String(args[0]))
    mine.prepared++
    mine.ms += performance.now() - start
    for (let key of ['all', 'value', 'values', 'get', 'run'] as const) {
      let run = statement[key]
      Reflect.set(statement, key, (...params: unknown[]) => {
        count++
        let start = performance.now()
        try {
          return Reflect.apply(run, statement, params)
        } finally {
          let s = of(String(args[0]))
          s.runs++
          s.ms += performance.now() - start
        }
      })
    }
    return statement
  } as typeof prepare
  return {
    reset: () => {
      count = 0
      spent.clear()
    },
    count: () => count,
    ms: () => [...spent.values()].reduce((sum, s) => sum + s.ms, 0),
    top: (n = 20) =>
      [...spent].sort((a, b) => b[1].ms - a[1].ms).slice(0, n)
        .map(([sql, s]) => ({ sql, ...s })),
    close: () => {
      Database.prototype.prepare = prepare
    },
  }
}
