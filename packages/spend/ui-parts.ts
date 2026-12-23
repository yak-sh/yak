/** The parts the platform's spending page is drawn with: a sortable table and
 * its rows, facts, notes and sections. @module */
import { createElement as h, Fragment, type ReactNode } from 'react'
import {
  Card,
  type Col,
  Form,
  Group,
  Pairs,
  Stack,
  Table,
} from '@yaks/ui/parts'
import { Sort, sortAt, type SortRow, type SortValue } from '@yaks/ux'
import { type ByDay, series } from '@yaks/ui/chart'

export let DAYS = 30
export let DAY = 86_400_000

export let total = (byDay: ByDay | undefined, now: number, days = DAYS) =>
  series(byDay, days, now).values.reduce((a, b) => a + b, 0)

export let pct = (n: number, of: number) =>
  of ? `${Math.round(n / of * 100)}%` : '0%'

// A table's items keep their raw sort values beside the rows they draw.
export let table = (cols: Col[], heads: string[], rows: SortRow[]) =>
  h(
    Card,
    { as: 'div' },
    h(
      Table.Scroll,
      null,
      h(Sort, {
        e: { entity: { eid: sortAt(`spending/${heads[0]}`) } },
        onChange: () => {},
        cols,
        heads,
        rows,
      }),
    ),
  )
export let row = (
  first: ReactNode,
  nums: ReactNode[],
  values: SortValue[],
  mod?: string,
): SortRow => ({
  values,
  content: h(
    Table.Row,
    { mod },
    h(Table.Cell, null, first),
    nums.map((n) => h(Table.Cell, { mod: 'num' }, n)),
  ),
})
export let indented = (said: ReactNode) =>
  h(Fragment, null, h(Table.Indent, null), said)

export let facts = (all: [string, string][]) =>
  h(
    Card,
    { as: 'div' },
    h(
      Pairs,
      { mod: 'nested' },
      all.map(([say, n]) =>
        h(
          Pairs.Row,
          { key: say },
          h(Pairs.Key, null, say),
          h(Pairs.Value, null, n),
        )
      ),
    ),
  )
export let note = (said: ReactNode) => h(Form.Hint, null, said)
export let section = (title: string, ...body: ReactNode[]) =>
  h(Stack, { as: 'section' }, h(Group, null, title), ...body)

export let link = (href: string, said: string) => h('a', { href }, said)
