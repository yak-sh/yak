// For tests that still open @db/sqlite themselves to count SQLite's VM steps
// (T-135463): ../native.ts over a database they made. Nothing published
// imports this.
import type { Driver, Param, Row } from '@yaks/sql'
import { driver as over, prepared as kept } from '../native.ts'
import { handle } from './engine.ts'
import type { Database } from './mod.ts'

export let driver = (
  db: Database,
  opts: { lend?: boolean } = {},
): Driver & { close: () => void } =>
  over(handle(db), { ...opts, memory: db.path == ':memory:' || db.path == '' })

export let prepared = (
  db: Database,
): (sql: string, params?: Param[]) => Row[] => kept(handle(db))
