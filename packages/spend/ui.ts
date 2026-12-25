/**
 * The `@yaks/spend/ui` facet: where a platform's dollars went over the last
 * thirty days, across the spaces it hosts. Each day's dollars are drawn by
 * what sold them, by who covered them and by whose work spent them; then the
 * spaces that spent most, each opening on its own tally (./page.ts), which says
 * what its conversations and requests cost. It only draws: the host reads the rows, and says in its own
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
import { Card, Search } from '@yaks/ui/parts'
import type { ByDay } from '@yaks/ui/chart'
import { byWho, daily } from './days-view.ts'
import { topSpaces } from './spaces-view.ts'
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

/** Dollars by day for each person's work, and for work no person started. */
export type Attributed = { people: Record<string, ByDay>; nobody: ByDay }

/** Credit a provider granted, as facts to read. */
export type Grant = { name: string; facts: [string, string][]; note?: string }

/** What the page draws. */
export type SpendingProps = {
  spaces: Payer[]
  /** where a space and a person open (`base/<eid>`), and a space's own tally
   * (`base/<eid>/_web/spend`) */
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

/** The search that narrows the page's rows and facts: the kit's `Search`
 * itself, so the page's frame can say which pane it controls. */
export let spendingSearch = (): ReactNode =>
  h(Search, {
    label: 'Search spending',
    items: '[data-sort-values], .Rows_Item, .Pairs',
    groups: 'section.Stack',
  })

/** The page: each day, the grants, each person's work and the top spaces. */
export let SpendingPage = ({
  spaces,
  base,
  now = Date.now(),
  names = new Map(),
  attributed = { people: {}, nobody: {} },
  sellers = {},
  grants = [],
}: SpendingProps): ReactElement => {
  return h(
    Fragment,
    null,
    daily(spaces, sellers, now),
    grants.length ? granted(grants) : null,
    byWho(attributed, names, base, now),
    section('Top spaces', topSpaces(spaces, base, now)),
  )
}
