import type { Driver } from '@yaks/sql'
import {
  type Cell,
  type Cursor,
  first,
  page,
  type Plan,
  plan,
  plansFor,
  raised,
  tips,
} from './copy.ts'

export type PageAsk = { table: string; after?: Cursor; until?: Cursor }

/** A plan, or a page with more pages to read in the same trip. Keeping the
 * first page at the top level lets an older object answer it on its own. */
export type Asked = Partial<PageAsk> & { more?: PageAsk[] }

export type CopyPage = {
  rows: Cell[][]
  cols?: string[]
  last: Cursor
  ended?: boolean
}

export type Copying =
  | { plan: Plan; tips?: Record<string, number>; batch?: number }
  | CopyPage
  | { pages: CopyPage[] }

type Refused = { status: 400 | 404; error: { code: string; message: string } }

const PAGES = 16
const ROWS = 2000
const BYTES = 1024 * 1024
const UTF8 = new TextEncoder()

let cursor = (value: unknown) =>
  value == null || typeof value == 'string' || Number.isFinite(value)

let pageAsk = (value: unknown): value is PageAsk => {
  if (!value || typeof value != 'object') return false
  let { table, after, until } = value as Partial<PageAsk>
  return typeof table == 'string' && cursor(after) && cursor(until)
}

let invalidPages = (): Refused => ({
  status: 400,
  error: {
    code: 'copy_pages',
    message: 'Name a table and valid cursors for each copy page',
  },
})

/** Read the plan or the requested prefix of pages within one response's
 * budget. Like a single page, the first may include a row past the byte limit. */
export let readCopy = (
  sql: Driver,
  asked: Asked,
): Copying | Refused => {
  if (asked.table == null) {
    let made = plan(sql)
    return { plan: made, tips: tips(sql, made), batch: PAGES }
  }
  let { more: additional } = asked
  if (!pageAsk(asked) || additional != null && !Array.isArray(additional)) {
    return invalidPages()
  }
  let more = additional?.slice(0, PAGES - 1) ?? []
  if (!more.every(pageAsk)) return invalidPages()
  let lookup = plansFor(sql)
  let pages: CopyPage[] = [], size = '{"pages":[]}'.length
  for (let at of [asked, ...more]) {
    let t = lookup(at.table)
    if (!t) {
      return {
        status: 404,
        error: { code: 'no_table', message: `no table ${at.table}` },
      }
    }
    let { rows, last, ended } = page(
      sql,
      t,
      at.after ?? first(t),
      raised(),
      ROWS,
      BYTES - size,
      at.until,
    )
    let got = { rows, cols: t.cols, last, ended }
    if (!more.length) return got
    size += UTF8.encode(JSON.stringify(got)).length + (pages.length ? 1 : 0)
    if (pages.length && size > BYTES) break
    pages.push(got)
    if (size >= BYTES) break
  }
  return { pages }
}
