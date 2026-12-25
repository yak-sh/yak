/** The spaces that spent the platform's dollars.
 * @module */
import { createElement as h } from 'react'
import { Table } from '@yaks/ui/parts'
import { dollars } from '@yaks/text/money'
import { link, table, total } from './ui-parts.ts'
import type { Payer } from './ui.ts'

let TOP = 10

export let topSpaces = (spaces: Payer[], base: string, now: number) => {
  let top = spaces
    .map((s) => ({ s, n: total(s.trend?.spend, now) }))
    .filter((t) => t.n)
    .sort((a, b) => b.n - a.n)
    .slice(0, TOP)
  return top.length
    ? table(
      ['name', null, 'num', 'num', null],
      ['Space', 'Plan', '30 days', 'This month', 'Tokens'],
      top.map(({ s, n }) => ({
        values: [
          s.slug,
          s.plan,
          n,
          s.month,
          '',
        ],
        content: h(
          Table.Row,
          null,
          h(Table.Cell, null, link(`${base}/${s.eid}`, s.slug)),
          h(
            Table.Cell,
            { title: s.about },
            s.plan,
          ),
          h(Table.Cell, { mod: 'num' }, dollars(n)),
          h(Table.Cell, { mod: 'num' }, dollars(s.month)),
          h(
            Table.Cell,
            null,
            link(`${base}/${s.eid}/_web/spend`, 'Where they went'),
          ),
        ),
      })),
    )
    : null
}
