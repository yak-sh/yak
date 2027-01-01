/**
 * The `@yaks/spend/ui` facet: where a platform's dollars went over the last
 * thirty days, across the spaces it hosts. Each day's dollars are drawn by
 * what sold them, by who covered them and by whose work spent them; then the
 * spaces and conversations that spent most, and what each request carried
 * (./ledger.ts). It only draws: the host reads the rows, and says in its own
 * words what a seller, a plan and a grant are called.
 *
 * @module
 */
import {
  createElement as h,
  Fragment,
  type ReactElement,
  type ReactNode,
} from 'react'
import { Card, Rows } from '@yaks/ui/parts'
import { RefineForm } from '@yaks/ux/refine-form'
import type { ByDay } from '@yaks/ui/chart'
import type { Spending } from './ledger.ts'
import { byWho, daily } from './days-view.ts'
import { carried } from './pieces-view.ts'
import { runsOf, sessions, topRuns, topSpaces } from './runs-view.ts'
import { facts, note, section } from './ui-parts.ts'

/** A space whose budget pays, as the page counts it. */
export type Payer = {
  eid: string
  slug: string
  /** its plan's name, and what there is to say of it, such as that it was
   * granted without payment */
  plan: string
  about?: string
  /** what it spent this month, as measured */
  month: number
  /** what open holds draw on its month beside that, and what unmeasured
   * calls were estimated at, which draws nothing */
  held?: number
  estimated?: number
  /** dollars by day: all of them, by seller, and those its plan covered */
  trend?: {
    spend?: ByDay
    sources?: Record<string, ByDay>
    paid?: ByDay
  }
}

/** What a space's sessions spent, or what kept them from being read. */
export type Asked = { space: Payer; spending: Spending | Error }

/** Dollars by day for each person's work, and for work no person started. */
export type Attributed = { people: Record<string, ByDay>; nobody: ByDay }

/** Credit a provider granted, as facts to read. */
export type Grant = { name: string; facts: [string, string][]; note?: string }

/** What the page draws. */
export type SpendingProps = {
  spaces: Payer[]
  asked: Asked[]
  /** where a space (`base/<eid>`), a person and a conversation open */
  base: string
  now?: number
  /** each person's name, by eid */
  names?: Map<string, string>
  attributed?: Attributed
  /** each seller's name, by the key its dollars are kept under */
  sellers?: Record<string, string>
  grants?: Grant[]
}

let granted = (grants: Grant[]) =>
  section(
    'Provider credit pools',
    ...grants.map((g) =>
      h(
        Card,
        { key: g.name, title: g.name, titleAs: 'h3' },
        facts(g.facts),
        g.note ? note(g.note) : null,
      )
    ),
  )

let unreadable = (asked: Asked[]) =>
  section(
    'Could not be read',
    h(
      Card,
      null,
      h(
        Rows,
        { as: 'ul' },
        asked.map(({ space, spending }) =>
          h(
            Rows.Item,
            { as: 'li', key: space.eid },
            h(Rows.Main, null, h(Rows.Name, { mod: 'wrap' }, space.slug)),
            h(Rows.Detail, { mod: 'plain' }, (spending as Error).message),
          )
        ),
      ),
    ),
  )

/** The filter over the page's rows and facts, each table's row read by its
 * headings, whose own sort orders it. */
export let spendingSearch = (): ReactNode =>
  h(RefineForm, {
    view: {
      list: 'spending',
      label: 'Filter spending',
      items: '[data-sort-values], .Rows_Item, .Pairs',
      groups: 'section.Stack',
    },
  })

/** The page: each day, the grants, each person's work, the top spaces and
 * conversations, every conversation and helper, and what each request
 * carries. */
export let SpendingPage = ({
  spaces,
  asked,
  base,
  now = Date.now(),
  names = new Map(),
  attributed = { people: {}, nobody: {} },
  sellers = {},
  grants = [],
}: SpendingProps): ReactElement => {
  let runs = runsOf(asked)
  let unread = asked.filter((a) => a.spending instanceof Error)
  return h(
    Fragment,
    null,
    daily(spaces, asked, sellers, now),
    grants.length ? granted(grants) : null,
    byWho(attributed, names, base, now),
    section('Top spaces', topSpaces(spaces, base, now)),
    section('Top conversations', topRuns(runs, base)),
    section('Conversations and helpers, newest first', sessions(runs, base)),
    carried(asked, now),
    unread.length ? unreadable(unread) : null,
  )
}
