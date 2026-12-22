import { type Built, line, sub } from '@yaks/query'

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
export let overBudget = (error: unknown) =>
  /(?:^|: )Query page exceeds the Store read budget\./.test(
    error instanceof Error
      ? error.message
      : typeof error == 'string'
      ? error
      : '',
  )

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
