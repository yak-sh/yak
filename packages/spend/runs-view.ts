/** The spaces, conversations and helpers that spent the platform's dollars.
 * @module */
import { createElement as h, type ReactNode } from 'react'
import { type Col, Empty, Table, Time } from '@yaks/ui/parts'
import { lasted } from '@yaks/ui/relative'
import { count, dollars } from '@yaks/text/money'
import { none, plus, type Ran, type Run } from './ledger.ts'
import { indented, link, table, total } from './ui-parts.ts'
import type { Asked, Payer } from './ui.ts'
import { tokens } from './words.ts'

let SHOWN = 100
// The newest helpers listed under each conversation; the rest are one line.
let HELPERS = 5
let TOP = 10

export let topSpaces = (spaces: Payer[], base: string, now: number) => {
  let top = spaces
    .map((s) => ({ s, n: total(s.trend?.spend, now) }))
    .filter((t) => t.n)
    .sort((a, b) => b.n - a.n)
    .slice(0, TOP)
  return top.length
    ? table(
      ['name', null, 'num', 'num'],
      ['Space', 'Plan', '30 days', 'This month'],
      top.map(({ s, n }) => ({
        values: [
          s.slug,
          s.plan,
          n,
          s.month,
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
        ),
      })),
    )
    : null
}

type Placed = Run & { space: Payer }

export let runsOf = (asked: Asked[]): Placed[] =>
  asked.flatMap((a) =>
    a.spending instanceof Error
      ? []
      : a.spending.runs.map((r) => ({ ...r, space: a.space }))
  )

let opens = (base: string, r: { space: Payer; open: string }) =>
  `${base}/${r.space.eid}/operator/${r.open}`

let used = (u: Ran) => [
  h(
    'span',
    null,
    dollars(u.settled ?? u.cost),
    u.unsettled ? ` · ${count(u.unsettled)} unsettled` : '',
    u.held ? ` · ${dollars(u.held)} held` : '',
  ),
  count(u.turns),
  tokens(u.input),
  tokens(u.cached),
  tokens(u.output),
  lasted(u.ms),
]
let USED = [
  'Settled cost',
  'Request attempts',
  'Input',
  'Cached',
  'Output',
  'Wall time',
]

export let topRuns = (runs: Placed[], base: string) => {
  let top = [...runs].sort((a, b) =>
    (b.settled ?? b.cost) - (a.settled ?? a.cost)
  ).slice(0, TOP)
  return top.length
    ? table(
      ['name', null, 'num', 'num', 'num'],
      ['Conversation', 'Space', 'Settled cost', 'Request attempts', 'Helpers'],
      top.map((r) => ({
        values: [
          r.title,
          r.space.slug,
          r.settled ?? r.cost,
          r.turns,
          r.helpers.length,
        ],
        content: h(
          Table.Row,
          null,
          h(Table.Cell, null, link(opens(base, r), r.title)),
          h(Table.Cell, null, r.space.slug),
          h(Table.Cell, { mod: 'num' }, used(r)[0]),
          h(Table.Cell, { mod: 'num' }, count(r.turns)),
          h(Table.Cell, { mod: 'num' }, count(r.helpers.length)),
        ),
      })),
    )
    : null
}

// Every conversation and task, newest first, each with its helpers under it.
export let sessions = (runs: Placed[], base: string) => {
  let shown = [...runs].sort((a, b) => b.until.localeCompare(a.until))
    .slice(0, SHOWN)
  let cols: Col[] = [
    'name',
    null,
    'num',
    'num',
    'num',
    'num',
    'num',
    'num',
    null,
  ]
  let line = (
    r: Ran & { space: Payer },
    first: ReactNode,
    mod?: string,
  ) =>
    h(
      Table.Row,
      { mod },
      h(Table.Cell, null, first),
      h(Table.Cell, null, r.space.slug),
      used(r).map((n) => h(Table.Cell, { mod: 'num' }, n)),
      h(Table.Cell, null, h(Time, { at: r.until })),
    )
  return shown.length
    ? table(
      cols,
      ['Conversation or helper', 'Space', ...USED, 'Last'],
      shown.map((r) => ({
        values: [
          r.title,
          r.space.slug,
          r.settled ?? r.cost,
          r.turns,
          r.input,
          r.cached,
          r.output,
          r.ms,
          Date.parse(r.until),
        ],
        content: [
          line(r, link(opens(base, r), r.title)),
          ...r.helpers.slice(0, HELPERS).map((helper) =>
            line(
              { ...helper, space: r.space },
              indented(
                link(opens(base, { ...helper, space: r.space }), helper.title),
              ),
              'quiet',
            )
          ),
          ...r.helpers.length > HELPERS
            ? [line(
              {
                ...r.helpers.slice(HELPERS).reduce(plus, none()),
                open: '',
                title: '',
                space: r.space,
              },
              indented(`${count(r.helpers.length - HELPERS)} more helpers`),
              'quiet',
            )]
            : [],
        ],
      })),
    )
    : h(
      Empty,
      null,
      h(Empty.Title, null, 'No conversation has spent anything yet'),
    )
}
