/**
 * A query's page: the line, run, and its answer. Rows show as a table whose
 * columns are the components the rows share, each cell what that component
 * holds, a page at a time (unless the line names its own window) with how
 * many there are in all; a press on a row picks it, and a press on a heading
 * has the graph run the rows by the property that column shows first, the
 * rows with no value last either way. The order is the line's own
 * `.order[last]=`, so the page's address keeps it through a reload or a
 * shared link; a line typed with a plain `.order=` runs as it was written
 * until a heading is pressed. A host that keeps a choice of columns (a saved
 * board's) hands it in as `columns`, and with `choose` the table offers a
 * Columns menu of every component the rows carry, each turned on or off. A
 * line `kept` elsewhere (a saved board's) is never rewritten by a heading:
 * the table runs its rows by that column in its own state instead.
 * An aggregate shows as what it counts: a number, or each value beside how
 * many hold it.
 *
 * @module
 */

import { createElement as h, Fragment, type JSX } from 'react'
import {
  conjoin,
  type Order,
  order as ordered,
  parse,
  type Query,
  stringify,
  tokens,
  windowOf,
} from '@yaks/query'
import { Head, Menu, Rows, Toolbar, Value } from '@yaks/ui'
import type { Bundle, Io } from './host.ts'
import { Grid, paged, SIZE } from './grid.ts'
import { comp, comps, count, line, named } from './read.ts'
import { rows, waiting } from './rows.ts'
import { useNamed, useSets } from './notes.ts'
import { grid, key } from './state.ts'
import { mention, reads } from './value.ts'

let AGGREGATES = new Set(['count', 'tally', 'distinct'])

/** A query as typed: its tree, the aggregate it asks for, or why it does not
 * parse. */
export let read = (
  text: string,
): { ast?: Query; agg?: string; error?: string } => {
  try {
    let ast = parse(text)
    let agg = ast.clauses.find((c) => AGGREGATES.has(c.kind))?.kind
    return { ast, agg }
  } catch (e) {
    return { error: e instanceof Error ? e.message : String(e) }
  }
}

// Every component each row brings, unless the line says what it brings.
let whole = (text: string) =>
  /(^|&)(\*|\.fields=[^&]*|\?[\w]+)(&|$)/.test(text) ? text : conjoin(text, '*')

/**
 * The components every row carries, in the order the first row carries them.
 *
 * ```ts
 * import { shared } from './Query.ts'
 * shared([
 *   { entity: { eid: 'a' }, doc: {}, task: {}, created: {} },
 *   { entity: { eid: 'b' }, task: {}, doc: {} },
 * ]) // ['doc', 'task']
 * ```
 */
export let shared = (rows: Bundle[]): string[] =>
  rows.length
    ? comps(rows[0]).map(([n]) => n).filter((n) => rows.every((b) => b[n]))
    : []

/**
 * Every component the rows carry, in the order they first appear.
 *
 * ```ts
 * import { carried } from './Query.ts'
 * carried([
 *   { entity: { eid: 'a' }, doc: {}, task: {} },
 *   { entity: { eid: 'b' }, goal: {}, doc: {} },
 * ]) // ['doc', 'task', 'goal']
 * ```
 */
export let carried = (rows: Bundle[]): string[] => [
  ...new Set(rows.flatMap((b) => comps(b).map(([n]) => n))),
]

/**
 * The columns a choice gives: `name` added at the end, or taken out. Taking
 * out the last leaves none, which shows what every row carries again.
 *
 * ```ts
 * import { toggled } from './Query.ts'
 * toggled(['doc', 'task'], 'goal') // ['doc', 'task', 'goal']
 * toggled(['doc', 'task'], 'doc') // ['task']
 * ```
 */
export let toggled = (columns: string[], name: string): string[] =>
  columns.includes(name) ? columns.filter((c) => c != name) : [...columns, name]

// The values a component holds that are there, in the order it holds them.
let held = (b: Bundle, name: string) =>
  Object.entries(comp(b, name)).filter(([, v]) => v != null && v !== '')

/**
 * The property a component's column runs by: the first one the rows show.
 *
 * ```ts
 * import { leads } from './Query.ts'
 * leads([
 *   { entity: { eid: 'a' }, created: { by: null, at: '2026-11-10' } },
 * ], 'created') // 'created.at'
 * ```
 */
export let leads = (rows: Bundle[], name: string): string | undefined => {
  let prop = rows.map((b) => held(b, name)[0]?.[0]).find(Boolean)
  return prop && `${name}.${prop}`
}

/**
 * A query line run by `order` in place of any order it names, the rows with no
 * value last, or as it comes without one.
 *
 * ```ts
 * import { runBy } from './Query.ts'
 * runBy('.task .order=doc.title', '-task.status') // '.task&.order[last]=-task.status'
 * runBy('.a|.b&.order[last]=x') // '.a | .b'
 * ```
 */
export let runBy = (text: string, order?: string): string =>
  conjoin(
    tokens(text).filter((t) => !/^\.order[=[]/.test(t)).join(' '),
    order ? stringify(ordered(order, true)) : '',
  )

// What a component holds, in a cell: its first few values that are there,
// each as a person reads it.
let summed = (io: Io, b: Bundle, name: string) => {
  if (!b[name]) return null
  let set = held(b, name)
  return set.length
    ? set.slice(0, 3).flatMap(([k, v], i) => [
      i ? ' ' : null,
      h(Value, { mod: 'id' }, k),
      ' ',
      reads(io, v, io.vocab.prop(name, k)),
    ])
    : h(Value, { mod: 'nil' }, 'present')
}

// Every entity the rows' values name, so each reads by its name.
let mentioned = (rows: Bundle[], names: string[]) =>
  rows.flatMap((b) =>
    names.flatMap((n) => Object.values(comp(b, n)).filter(named))
  )

// A tally, or a distinct list read as one: each value beside its count, an
// entity by its name.
let Tallied = ({ io, id, tally }: {
  io: Io
  id: string
  tally: Record<string, number>
}) => {
  let values = Object.keys(tally).toSorted((a, b) => tally[b] - tally[a])
  let page = grid(io, id).after?.length ?? 0
  useNamed(io, values.slice(page * SIZE, (page + 1) * SIZE).filter(named))
  return h(Grid, {
    io,
    id,
    local: true,
    pick: (b) => named(b.entity.eid) ? b.entity.eid : undefined,
    rows: values.map((v): Bundle => ({ entity: { eid: v } })),
    columns: [
      {
        name: 'value',
        value: (b) => b.entity.eid || null,
        cell: (b) =>
          named(b.entity.eid)
            ? mention(io, b.entity.eid)
            : line(b.entity.eid, 120) || '""',
      },
      {
        name: 'entities',
        mod: 'num',
        value: (b) => tally[b.entity.eid] ?? 0,
        cell: (b) => count(tally[b.entity.eid] ?? 0),
      },
    ],
  })
}

// The Columns menu: every component the rows carry, the shown ones checked.
let Chooser = ({ all, shown, choose }: {
  all: string[]
  shown: string[]
  choose: (columns: string[]) => void
}) =>
  h(
    Menu.Fold,
    { 'data-columns': '' },
    h(Menu.Summary, {}, 'Columns'),
    h(
      Menu,
      { mod: 'below' },
      ...all.map((n) =>
        h(
          Menu.Item,
          {
            key: n,
            type: 'button',
            role: 'menuitemcheckbox',
            'aria-checked': shown.includes(n),
            onClick: () => choose(toggled(shown, n)),
          },
          shown.includes(n) ? '✓ ' : '\u2003',
          n,
        )
      ),
    ),
  )

/** The rows a query answers, a page at a time. */
let Answered = ({ io, text, ast, columns, choose, kept }: {
  io: Io
  text: string
  ast: Query
  columns?: string[]
  choose?: (columns: string[]) => void
  kept?: boolean
}) => {
  let id = key('query', text)
  let own = windowOf(ast).limit != null
  let [run, ...then] = ast.clauses.filter((c): c is Order => c.kind == 'order')
  let order = run?.value
  let base = runBy(text)
  let got = io.ask(
    own ? { rows: { query: whole(text), typed: true } } : {
      rows: {
        query: whole(paged(io, id, base, { order, last: run?.last, then })),
        typed: true,
      },
      total: { query: conjoin(base, '.count'), once: true, typed: true },
    },
  )
  let all = rows(got.rows)
  useSets(io, all)
  let cols = columns?.length ? columns : shared(all)
  useNamed(io, mentioned(all, cols))
  // A column the rows run by keeps its property, whichever rows came back.
  let by = order?.replace(/^-/, '')
  let table = h(Grid, {
    io,
    id,
    rows: all,
    total: own ? all.length : got.total?.count,
    sorts: kept
      ? undefined
      : { order, to: (o) => io.go(io.find(runBy(text, o))) },
    columns: [
      {
        name: 'id',
        cell: (b) => io.show(b, 'Inspect.Reference.Inline'),
      },
      ...cols.map((n) => ({
        name: n,
        sort: by?.startsWith(`${n}.`) ? by : leads(all, n),
        cell: (b: Bundle) => summed(io, b, n),
      })),
    ],
  })
  return waiting(got.rows) ??
    (choose
      ? h(
        Fragment,
        {},
        h(
          Toolbar,
          { mod: 'plain' },
          h(Chooser, {
            all: [...new Set([...cols, ...carried(all)])],
            shown: cols,
            choose,
          }),
        ),
        table,
      )
      : table)
}

/** A query's own page. */
export let QueryPage = (
  { io, text, columns, choose, kept }: {
    io: Io
    text: string
    columns?: string[]
    choose?: (columns: string[]) => void
    kept?: boolean
  },
): JSX.Element => {
  let { ast, agg, error } = read(text)
  let got = io.ask(agg ? { answer: { query: text, typed: true } } : {})
  let a = got.answer
  return h(
    'div',
    { 'data-query': text },
    h(
      Head,
      {},
      h(Head.Title, {}, 'query', h(Head.Kind, {}, agg ?? 'rows')),
      h(Head.Sub, {}, h(Value, { mod: 'id' }, text)),
    ),
    error
      ? h(Rows.More, {}, error)
      : agg == 'count'
      ? waiting(a) ?? h(Value, { mod: 'num' }, count(a?.count ?? 0))
      : agg
      ? waiting(a) ??
        h(Tallied, { io, id: key('query', text), tally: a?.tally ?? {} })
      : h(Answered, { io, text, ast: ast!, columns, choose, kept }),
  )
}
