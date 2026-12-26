// A restore admits definitions, not SQL scripts. Re-render only the schema
// objects of this snapshot format; do not open another database or load modules.
import {
  catalogue,
  type Create,
  definition,
  type Driver,
  render,
} from '@yaks/sql'
import { type Plan, ROWID, SNAPSHOT } from './copy.ts'
import { reserved } from './sql.ts'

let owned = (name: string) =>
  typeof name == 'string' && !!name &&
  !reserved(name) && !name.toLowerCase().startsWith(SNAPSHOT)

export let emptySnapshotTarget = (driver: Driver): void => {
  if (catalogue(driver).some(({ name }) => !reserved(name))) {
    throw new Error('snapshot target is not empty')
  }
}

export let checkedPlan = (p: Plan): Plan => {
  if (
    !p || ![p.tables, p.views, p.after, p.fts, p.sequences].every(Array.isArray)
  ) {
    throw new Error('invalid snapshot plan')
  }
  let seen = new Set<string>()
  let parse = (text: string, ...kinds: Create['t'][]): Create => {
    if (typeof text != 'string') {
      throw new Error('invalid snapshot SQL definition')
    }
    let d = definition(text), name = d.name.toLowerCase()
    if (
      !kinds.includes(d.t) || !owned(d.name) || seen.has(name) ||
      ('temp' in d && d.temp) || ('on' in d && !owned(d.on))
    ) {
      throw new Error('invalid snapshot SQL definition')
    }
    seen.add(name)
    return d
  }
  let tables = p.tables.map((t) => {
    let d = parse(t?.sql, 'create table')
    if (
      d.t !== 'create table' || t.name !== d.name || !Array.isArray(t.cols) ||
      !t.cols.every((c) =>
        typeof c == 'string' && d.cols.some((col) => col.name == c)
      ) ||
      new Set(t.cols).size !== t.cols.length ||
      !!t.key !== !!d.withoutRowid ||
      (t.key ? !t.cols.includes(t.key) : t.cols.includes(ROWID))
    ) {
      throw new Error('invalid snapshot table layout')
    }
    return { ...t, sql: render(d).sql }
  })
  let views = p.views.map((s) => render(parse(s, 'create view')).sql)
  let fts = p.fts.map((f) => {
    let d = parse(f?.sql, 'create virtual table')
    if (
      d.t !== 'create virtual table' || f.name !== d.name ||
      d.using.toLowerCase() !== 'fts5'
    ) {
      throw new Error('invalid snapshot virtual table')
    }
    return { name: f.name, sql: render(d).sql }
  })
  let after = p.after.map((s) =>
    render(parse(s, 'create index', 'create trigger')).sql
  )
  let sequences = p.sequences.map((s) => {
    if (
      !s || !tables.some(({ name }) => name === s.name) ||
      !Number.isSafeInteger(s.seq) || s.seq < 0
    ) throw new Error('invalid snapshot sequence')
    return s
  })
  return { tables, views, fts, after, sequences }
}
