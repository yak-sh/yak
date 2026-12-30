import { type Built, line, sub } from './line.ts'
import { bareLine, tokens, untokens } from './parse.ts'

type Row = { entity: { eid: string } }
type Read<R> = (query: Built) => Promise<R[]>

/** How a read is paged: what orders its pages, and what goes on past a
 * page's last row. */
export type Paging<R> = { order: Built; past: (last: R) => Built }

/** By eid: a stable order, but no index holds it, so every page reads and
 * sorts every match. Over a few hundred rows that is nothing; over thousands
 * each page reads them all again. */
export let byEid: Paging<Row> = {
  order: line`&.order=entity.eid`,
  past: (last) => line`&.after=${last.entity.eid}`,
}

/** In the store's own order, newest first. Where no entity the read admits
 * has a number, that order is the id's, which a component's index on the
 * property it is asked by holds, so a page seeks past its cursor and reads
 * only its rows (@yaks/sql `pastById`). */
export let byId: Paging<Row> = {
  order: line``,
  past: (last) => line`&.after=${last.entity.eid}`,
}

// The directory can relay a budget refusal from a rolling Store release.
export let overBudget = (error: unknown): boolean =>
  /(?:^|: )Query page exceeds the Store read budget\./.test(
    error instanceof Error
      ? error.message
      : typeof error == 'string'
      ? error
      : '',
  )

/** Where a tool's answer over the Store read budget stopped: `$page` on the
 * `$said` row that says so. `after` is the last row's eid, absent where no row
 * is left; `left` is how many more its `.limit` allows, the store's own default
 * included, absent where it has none; `ids` marks a page of ids alone, whose
 * rows are too wide to send. */
export type Cut = { after?: string; left?: number; ids?: true }

let cutOf = (row: Row) => (row as Row & { $page?: Cut }).$page

// A window clause in any spelling the parser reads as one (./parse.ts).
let WINDOW = /^\.(?:(?:limit|take|after)=|limit[:(]\s*\d)/

/** Every row a tool's query asks for: an answer the Store read budget cut
 * ({@link Cut}) is read on from its last row, at the size that fit, until its
 * `.limit` or its last match. Where a row is too wide to send at all, the
 * answer stops there and keeps the row that says so, last.
 *
 * ```ts
 * import { equal } from '@yaks/testing'
 *
 * let sent: string[] = []
 * let pages = [
 *   [
 *     { entity: { eid: 'a' } },
 *     { entity: { eid: 'b' } },
 *     { entity: { eid: '$said' }, $page: { after: 'b', left: 7 } },
 *   ],
 *   [{ entity: { eid: 'c' } }],
 * ]
 * let read = (q: string) => (sent.push(q), Promise.resolve(pages.shift()!))
 * let rows = await everyPage(read, '.app .limit=9')
 * equal(rows.map((r) => r.entity.eid), ['a', 'b', 'c'])
 * equal(sent, ['.app .limit=9', '.app&.limit=2&.after=b'])
 *
 * // A limit in another spelling is replaced too.
 * pages = [[{ entity: { eid: 'a' } }, {
 *   entity: { eid: '$said' },
 *   $page: { after: 'a', left: 1 },
 * }], [{ entity: { eid: 'b' } }]]
 * await everyPage(read, '.app .limit(2)')
 * equal(sent.at(-1), '.app&.limit=1&.after=a')
 * ```
 */
export let everyPage = async <R extends Row>(
  read: (query: string) => Promise<R[]>,
  query: string,
): Promise<R[]> => {
  let page = await read(query)
  let first = page.map(cutOf).find((cut) => cut)
  if (!first) return page
  let found = (page: R[]) => page.filter((r) => r.entity.eid != '$said')
  let rest = tokens(bareLine(query)).filter((c) => !WINDOW.test(c))
  let left = (first.left ?? Infinity) + found(page).length
  let rows: R[] = []
  let size = Infinity
  for (;;) {
    let said = page.find(cutOf)
    let cut = said && cutOf(said)
    let notes = page.filter((r) => r.entity.eid == '$said' && r != said)
    let here = found(page)
    rows.push(...here)
    left -= here.length
    if (cut?.ids) return [...rows, ...notes, said!]
    let last = here.at(-1)?.entity.eid
    if (!last || left <= 0 || (cut ? !cut.after : here.length < size)) {
      return [...rows, ...notes]
    }
    size = Math.min(cut ? here.length : size, left)
    page = await read(
      untokens([...rest, `.limit=${size}`, `.after=${last}`]),
    )
  }
}

/** Read every match a page at a time, in the order `paging` says (by eid
 * unless told otherwise). Halve a page whose rows are wider than expected. A
 * single row that still cannot be read is a platform error. */
export let directoryPages = async <R extends Row>(
  read: Read<R>,
  query: Built,
  size: number,
  paging: Paging<R> = byEid,
): Promise<R[]> => {
  let rows: R[] = []
  await directoryEach(read, query, size, paging, (page) => {
    rows.push(...page)
  })
  return rows
}

/** {@link directoryPages} that hands each page to `each` and keeps none, so
 * what is read never sits in memory all at once. The next page is read once
 * `each` has finished with this one. */
export let directoryEach = async <R extends Row>(
  read: Read<R>,
  query: Built,
  size: number,
  paging: Paging<R>,
  each: (page: R[]) => void | Promise<void>,
): Promise<void> => {
  let cursor = line``
  for (;;) {
    let page: R[]
    try {
      page = await read(
        line`${sub(query)}${sub(paging.order)}&.limit=${size}${sub(cursor)}`,
      )
    } catch (error) {
      if (!overBudget(error)) throw error
      if (size == 1) {
        throw new Error(
          'A directory history row exceeds the Store read budget',
          {
            cause: error,
          },
        )
      }
      size = Math.floor(size / 2)
      continue
    }
    await each(page)
    if (page.length < size) return
    cursor = paging.past(page.at(-1)!)
  }
}

/** A reader that sends the lines asked in one tick as one batch (@yaks/query
 * `batch`), so paged reads begun together share each request. A batch over the
 * Store read budget is read a line at a time, which each paging then narrows.
 * Make one per piece of work: a line waits on the request that asked it.
 *
 * ```ts
 * import { line } from '@yaks/query'
 * import { equal } from '@yaks/testing'
 *
 * let sent: string[] = []
 * let ask = batching(
 *   (q) => (sent.push(q), Promise.resolve([])),
 *   (q) => (sent.push(q), Promise.resolve([[], []])),
 * )
 * await Promise.all([ask(line`.app`), ask(line`.space`)])
 * await ask(line`.deploy`)
 * equal(sent, ['.app; .space', '.deploy'])
 * ```
 */
export let batching = <R extends Row>(
  read: Read<R>,
  batch: (lines: Built) => Promise<R[][]>,
): Read<R> => {
  type Asked = PromiseWithResolvers<R[]> & { query: Built }
  let waiting: Asked[] = []
  let alone = ({ query, resolve, reject }: Asked) => {
    read(query).then(resolve, reject)
  }
  let send = async () => {
    let asked = waiting
    waiting = []
    if (asked.length == 1) return alone(asked[0])
    try {
      let all = await batch(
        asked.map((a) => a.query).reduce((a, b) => line`${sub(a)}; ${sub(b)}`),
      )
      asked.forEach((a, i) => a.resolve(all[i]))
    } catch (error) {
      if (overBudget(error)) asked.forEach(alone)
      else asked.forEach((a) => a.reject(error))
    }
  }
  return (query) => {
    let one = { ...Promise.withResolvers<R[]>(), query }
    if (waiting.push(one) == 1) queueMicrotask(send)
    return one.promise
  }
}
