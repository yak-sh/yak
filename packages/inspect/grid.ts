/**
 * A table of things, the way every inspector page draws one: @yaks/ui's
 * `Table`, a column per heading and a row per thing. A press on a row opens
 * the entity it stands for (`io.go` to its `link`), unless the press was on
 * a link or a value inside it; the keyboard can rest on a row, for Enter to
 * open it (./main.ts). A press on a heading whose column can sort runs the
 * rows by it, then back the other way, then as they came.
 * A long table shows a page of rows at a time, with a `Pager` under it. How
 * the rows run and which page shows are the table's state in the page's own
 * graph (./state.ts `grid`), so a page shown again shows as it was left; a
 * page that keeps its order elsewhere (a query's page, in its line and so its
 * address) hands it in as `sorts`.
 *
 * A table paged by the graph asks for one page at a time (`paged`), and the
 * graph sorts it; one whose rows are all in hand (a tally, a component's
 * properties) pages them itself (`local`), and sorts them by a column's
 * `value` (`run`, @yaks/ux `sortRows`): numbers as numbers, an empty value
 * last either way.
 *
 * A table whose rows hold rows is a tree (`holds`): a row holding some wears a
 * toggle, and once opened the rows it holds show under it, a step in, run by
 * the same column as their parent's; which rows are open is the table's state
 * too. A long tree pages the rows it shows.
 *
 * @module
 */

import { createElement as h, Fragment, type JSX, type ReactNode } from 'react'
import { conjoin, type Order, order as ordered, stringify } from '@yaks/query'
import { Pager, Table } from '@yaks/ui'
import { sortRows, type SortValue } from '@yaks/ux'
import type { Bundle, Io } from './host.ts'
import { count } from './read.ts'
import { none } from './rows.ts'
import { grid, turned } from './state.ts'

/** How many rows a page of a table holds. */
export let SIZE = 50

/** One column: its heading, what its cells hold, and what it sorts by. */
export type Column = {
  name: string
  /** the property the graph runs its rows by when its heading is pressed */
  sort?: string
  /** what a table holding every row runs them by when its heading is
   * pressed: a number, text, or null for none */
  value?: (b: Bundle) => SortValue
  mod?: 'num' | 'key' | 'prose'
  cell: (b: Bundle) => ReactNode
}

// What a column sorts by in a table's state: the property the graph runs by,
// or, where the table holds its rows, the column's name.
let sorted = (c: Column) => c.sort ?? (c.value ? c.name : undefined)

/**
 * Rows a table holds, run by the column its order names (`-` before it when
 * they run down), or as they came.
 *
 * ```ts
 * import { type Column, run } from './grid.ts'
 * let rows = [2, 3, 1].map((n) => ({ entity: { eid: `${n}` } }))
 * let cols: Column[] = [
 *   { name: 'n', value: (b) => Number(b.entity.eid), cell: () => '' },
 * ]
 * run(rows, cols, '-n').map((b) => b.entity.eid) // ['3', '2', '1']
 * run(rows, cols, null).map((b) => b.entity.eid) // ['2', '3', '1']
 * ```
 */
export let run = (
  rows: Bundle[],
  columns: Column[],
  order?: string | null,
): Bundle[] => {
  let c = columns.find((c) => c.value && c.name == order?.replace(/^-/, ''))
  if (!c?.value) return rows
  let v = c.value
  return sortRows(rows, (b) => [v(b)], {
    column: 0,
    direction: order!.startsWith('-') ? 'desc' : 'asc',
  })
}

/** A row a tree shows: how deep it is, and whether it holds rows (and so
 * wears a toggle). */
export type Branch = { b: Bundle; depth: number; holds: boolean }

/**
 * The rows a tree shows, in order: each level run by `order` (`run`), and
 * under each row `open` names the rows it `holds`, a step deeper.
 *
 * ```ts
 * import { type Column, unfold } from './grid.ts'
 * let b = (eid: string) => ({ entity: { eid } })
 * let kids: Record<string, string[]> = { p: ['c2', 'c1'], c1: ['x'] }
 * let holds = (r: { entity: { eid: string } }) =>
 *   (kids[r.entity.eid] ?? []).map(b)
 * let cols: Column[] = [{ name: 'n', value: (r) => r.entity.eid, cell: () => '' }]
 * unfold([b('q'), b('p')], cols, 'n', ['p', 'c1'], holds)
 *   .map((r) => `${r.depth}${r.b.entity.eid}${r.holds ? '+' : ''}`)
 * // ['0p+', '1c1+', '2x', '1c2', '0q']
 * ```
 */
export let unfold = (
  rows: Bundle[],
  columns: Column[],
  order: string | null | undefined,
  open: string[],
  holds: (b: Bundle) => Bundle[],
  depth = 0,
): Branch[] =>
  run(rows, columns, order).flatMap((b) => {
    let kids = holds(b)
    return [
      { b, depth, holds: kids.length > 0 },
      ...kids.length && open.includes(b.entity.eid)
        ? unfold(kids, columns, order, open, holds, depth + 1)
        : [],
    ]
  })

/**
 * The line for the page of `base`'s rows the table `id` shows: run by its
 * order (or `order`, when the table names none, with no value `last` when
 * asked, then by any `then` the query names after it), after the last row of the page before, `size` of them.
 *
 * ```ts
 * import { order as ordered } from '@yaks/query'
 * import { paged } from './grid.ts'
 * let io = { state: () => ({ entity: { eid: 't' }, table: { order: '-task.status', after: ['e9'] } }) }
 * paged(io, 't', '.task') // '.task&.order=-task.status&.after=e9&.limit=50'
 * paged({ state: () => undefined }, 't', '.task', { order: 'doc.title', last: true })
 * // '.task&.order[last]=doc.title&.limit=50'
 * paged({ state: () => undefined }, 't', '.task', {
 *   order: 'filed.project',
 *   then: [ordered('-created.at')],
 * })
 * // '.task&.order=filed.project&.order=-created.at&.limit=50'
 * ```
 */
export let paged = (
  io: Pick<Io, 'state'>,
  id: string,
  base: string,
  { order, last, then = [], size = SIZE }: {
    order?: string
    last?: boolean
    then?: Order[]
    size?: number
  } = {},
): string => {
  let g = grid(io, id)
  let by = g.order || order
  return conjoin(
    base,
    by ? stringify(ordered(by, !g.order && !!last)) : '',
    ...(g.order ? [] : then.map((o) => stringify(o))),
    g.after?.length ? `.after=${g.after.at(-1)}` : '',
    `.limit=${size}`,
  )
}

/** Whether a press landed on something of its own inside the row: a link, a
 * control, a value that can be changed (@yaks/ux). */
let own = (target: unknown): boolean => {
  for (
    let n = target as {
      localName?: string
      className?: string
      parentNode?: unknown
    } | null;
    n && !/\bTable_Row\b/.test(n.className ?? '');
    n = n.parentNode as typeof n
  ) {
    if (['a', 'button', 'input', 'select', 'textarea'].includes(n.localName!)) {
      return true
    }
    if (/\b(Prop-live|Edit)\b/.test(n.className ?? '')) return true
  }
  return false
}

/** What a grid is drawn with. */
export type GridProps = {
  io: Io
  /** the table's state entity in the page's own graph */
  id: string
  columns: Column[]
  /** the page of rows the graph answered, or every row when `local` */
  rows: Bundle[]
  /** how many rows there are in all, when that is known */
  total?: number
  /** every row is in hand: the table pages them itself */
  local?: boolean
  size?: number
  /** the entity a press on a row opens (its own, unless this says
   * another); undefined opens nothing */
  pick?: ((b: Bundle) => string | undefined) | false
  /** the rows a row holds, which make the table a tree: shown under it once
   * its toggle opens it. A tree holds all its rows, as a `local` table does */
  holds?: (b: Bundle) => Bundle[]
  /** the order the page keeps for the table, and where a pressed heading
   * sends the next one; without it the order is the table's state */
  sorts?: { order?: string; to: (order?: string) => void }
}

/** What a pager is drawn with: the table it pages, how many rows this page
 * shows and the last of them, how many a page holds, how many there are in
 * all when that is known, and what its steps say. */
export type PagingProps = {
  io: Io
  id: string
  shown: number
  last?: string
  size: number
  total?: number
  steps?: [back: string, next: string]
}

/** Where a page of rows sits, and a step to the page either side of it: the
 * way back is the last row of each page before, kept in the table's state.
 * Nothing, for a table that fits on one page. */
export let Paging = (p: PagingProps): JSX.Element | null => {
  let { io, id, shown, size, total } = p
  let after = grid(io, id).after ?? []
  let page = after.length
  let to = page * size + shown
  let more = total != null ? to < total : shown == size
  let [back, next] = p.steps ?? ['‹ back', 'next ›']
  let step = (d: number) =>
    io.set(turned(id, {
      after: d < 0 ? after.slice(0, -1) : [...after, p.last ?? String(page)],
    }))
  return page || more
    ? h(
      Pager,
      {},
      h(
        Pager.Span,
        {},
        `${count(page * size + 1)}–${count(to)}`,
        total != null ? ` of ${count(total)}` : '',
      ),
      h(Pager.Step, {
        type: 'button',
        disabled: !page,
        onClick: () => step(-1),
      }, back),
      h(Pager.Step, {
        type: 'button',
        disabled: !more,
        onClick: () => step(1),
      }, next),
    )
    : null
}

// Which way a column runs: its heading's variant.
let way = (order: string | null | undefined, c: Column) =>
  !sorted(c)
    ? undefined
    : order == sorted(c)
    ? 'asc'
    : order == `-${sorted(c)}`
    ? 'desc'
    : undefined

// What a tree row's first cell starts with: an indent for each row it is
// under, then its toggle, or an indent where it holds none.
let Stem = (
  { io, id, at, open }: { io: Io; id: string; at: Branch; open: string[] },
) => {
  let eid = at.b.entity.eid
  let shown = open.includes(eid)
  return h(
    Fragment,
    null,
    Array.from({ length: at.depth }, (_, i) => h(Table.Indent, { key: i })),
    at.holds
      ? h(Table.Toggle, {
        type: 'button',
        mod: shown && 'open',
        'aria-expanded': shown,
        'aria-label': 'what it holds',
        onClick: () =>
          io.set(turned(id, {
            open: shown ? open.filter((o) => o != eid) : [...open, eid],
          })),
      })
      : h(Table.Indent, {}),
  )
}

/** A table of things, paged, its rows opened and its columns sorted. */
export let Grid = (p: GridProps): JSX.Element => {
  let { io, id, columns, local, holds } = p
  let size = p.size ?? SIZE
  let g = grid(io, id)
  let order = p.sorts ? p.sorts.order : g.order
  let open = g.open ?? []
  let tree: Branch[] = holds
    ? unfold(p.rows, columns, order, open, holds)
    : (local ? run(p.rows, columns, order) : p.rows)
      .map((b) => ({ b, depth: 0, holds: false }))
  let rows = tree.map((t) => t.b)
  let after = g.after ?? []
  let page = after.length
  let shown = local || holds ? tree.slice(page * size, (page + 1) * size) : tree
  let pick = p.pick === false
    ? () => undefined
    : p.pick ?? ((b: Bundle) => b.entity.eid)
  let sort = (c: Column) => {
    let by = sorted(c)!
    let next = order == by ? `-${by}` : order == `-${by}` ? null : by
    if (p.sorts) p.sorts.to(next ?? undefined)
    else io.set(turned(id, { order: next, after: [] }))
  }
  if (!rows.length && !page) return none()
  return h(
    Fragment,
    null,
    h(
      Table,
      {
        'data-table': id,
        ...holds ? { role: 'treegrid' } : {},
        cols: columns.map((c) => c.mod),
      },
      h(
        Table.Head,
        {},
        h(
          Table.Row,
          {},
          columns.map((c) => {
            let dir = way(order, c)
            return h(
              Table.Heading,
              {
                key: c.name,
                mod: [sorted(c) && 'sorts', dir, c.mod == 'num' && 'num'],
                'aria-sort': sorted(c)
                  ? dir == 'asc'
                    ? 'ascending'
                    : dir == 'desc'
                    ? 'descending'
                    : 'none'
                  : undefined,
              },
              sorted(c)
                ? h(
                  Table.Sort,
                  { type: 'button', onClick: () => sort(c) },
                  c.name,
                )
                : c.name,
            )
          }),
        ),
      ),
      h(
        Table.Body,
        {},
        shown.map((t) => {
          let { b } = t
          let at = pick(b)
          return h(
            Table.Row,
            {
              key: b.entity.eid,
              mod: at && 'picks',
              'data-pick': at,
              'aria-level': holds ? t.depth + 1 : undefined,
              tabIndex: at ? -1 : undefined,
              onClick: at
                ? (ev: { target: unknown }) => {
                  // Step aside without consuming the bubbled link click.
                  if (!own(ev.target)) io.go(io.link(at))
                }
                : undefined,
            },
            columns.map((c, i) =>
              h(
                Table.Cell,
                { key: c.name, mod: c.mod },
                holds && !i ? h(Stem, { io, id, at: t, open }) : null,
                c.cell(b),
              )
            ),
          )
        }),
      ),
    ),
    h(Paging, {
      io,
      id,
      shown: shown.length,
      last: shown.at(-1)?.b.entity.eid,
      size,
      total: local || holds ? rows.length : p.total,
    }),
  )
}
