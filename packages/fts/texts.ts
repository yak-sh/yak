// The indexed text of rows a search has chosen, read by key and never by
// matching (./snippet.ts matches it in memory).
import { among, as, col, type Driver, fn, lit, select, table } from '@yaks/sql'
import { columnsOf, type Index, tableOf } from './fields.ts'
import { type Text, TOKENIZE } from './snippet.ts'

// How much of a long text is looked through for the words to excerpt, and how
// much is kept ahead of where they stand.
let PREVIEW = 1024 * 1024
let LEAD = 1024

// The rows of an index's text: off its declared content source where that is
// known, so a long text is sliced before it reaches the virtual table, else
// through the index.
let source = (ix: Index, content?: string) => ({
  from: content
    ? { t: 'table' as const, name: content, physical: true }
    : table(tableOf(ix)),
  owner: content ? col('entity', content) : col('rowid', tableOf(ix)),
  column: (p: string) => col(p, content ?? tableOf(ix)),
})

/** The text of each of `ids` in an index, a {@link Text} a column. One longer
 * than `TOKENIZE` is its start, with `more` after it. */
export let textsOf = (
  db: Driver,
  ix: Index,
  ids: number[],
  content?: string,
): Map<number, Text[]> => {
  if (!ids.length) return new Map()
  let { from, owner, column } = source(ix, content)
  let columns = columnsOf(ix)
  return new Map(
    db.query(select({
      cols: [
        as(owner, 'owner'),
        ...columns.map((p, i) =>
          as(fn('substr', column(p), lit(1), lit(TOKENIZE + 1)), `t${i}`)
        ),
      ],
      from,
      where: among(owner, ids.map((id) => lit(id))),
    })).map((r) => [
      Number(r.owner),
      columns.map((_, i) => {
        let text = String(r[`t${i}`] ?? '')
        return { text, more: text.length > TOKENIZE }
      }),
    ]),
  )
}

/** One row's texts as {@link textsOf} reads them, a long one from just before
 * the first place in its first MiB that holds one of `needles`, the earliest
 * listed that stands there. */
export let windowsOf = (
  db: Driver,
  ix: Index,
  id: number,
  needles: string[],
  content?: string,
): Text[] => {
  let { from, owner, column } = source(ix, content)
  let columns = columnsOf(ix)
  let [row] = db.query(select({
    cols: columns.map((p, i) =>
      as(fn('substr', column(p), lit(1), lit(PREVIEW)), `t${i}`)
    ),
    from,
    where: among(owner, [lit(id)]),
  }))
  return columns.map((_, i) => {
    let text = String(row?.[`t${i}`] ?? '')
    if (text.length <= TOKENIZE) return { text }
    let low = text.toLowerCase()
    let at = needles.map((n) => low.indexOf(n.toLowerCase()))
      .find((n) => n >= 0) ?? 0
    let start = Math.max(0, at - LEAD), end = start + TOKENIZE
    return {
      text: text.slice(start, end),
      cut: start > 0,
      more: end < text.length || text.length >= PREVIEW,
    }
  })
}
