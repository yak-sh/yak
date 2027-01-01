/**
 * A space's Visits page (Manage, T-34497), drawn from rows: the space's apps
 * (./side-rows.ts `appsOf`) and each one's views (@yaks/dashboard/visit-counts). A block
 * an app: a bar per day for the window, then three short lists (the pages
 * people opened, the sites that sent them, the countries they were in) as
 * tables, because a table reads on a phone. The server draws it for the first
 * paint, and the browser draws it again as the rows move
 * (./visits-browser.ts).
 *
 * @module
 */
import { Search } from '@yaks/ui/Search'
import { createElement as h, type ReactElement, type ReactNode } from 'react'
import { Card } from '@yaks/ui/Card'
import { Form } from '@yaks/ui/Form'
import { Report } from '@yaks/ui/Report'
import { Tabs } from '@yaks/ui/Tabs'
import { columns } from '@yaks/ui/chart'
import { day } from '@yaks/ui/relative'
import type { MarkedApp } from '@yaks/platform/routes'
import { count } from '@yaks/text/money'
import { empty } from '@yaks/dashboard/page-parts'
import {
  type Counted,
  type Line,
  NOT_ON,
  type Split,
} from '@yaks/dashboard/visit-counts'

/** What the Visits page says about itself beside the rows: whose page it is,
 * the space it counts (its eid), where its apps are served, and whether it
 * counts bots' visits beside people's. */
export type VisitsView = {
  person: string
  space: string
  site: string
  bots?: boolean
}

/** How many of a window's visits were people's, likely bots' and verified
 * bots' (@yaks/visits/visitor), in a line, and how many from before they
 * were told apart are unknown, where any are. */
/// says({ people: 1, bots: 1200, verified: 3, unknown: 0 }) -> '1 person, 1,200 likely bots, 3 verified bots'
/// says({ people: 3, bots: 39, verified: 0, unknown: 120 }) -> '3 people, 39 likely bots, 0 verified bots, 120 unknown'
export let says = (s: Split): string =>
  [
    `${count(s.people)} ${s.people == 1 ? 'person' : 'people'}`,
    `${count(s.bots)} likely bot${s.bots == 1 ? '' : 's'}`,
    `${count(s.verified)} verified bot${s.verified == 1 ? '' : 's'}`,
    ...s.unknown ? [`${count(s.unknown)} unknown`] : [],
  ].join(', ')

/** The two ways visits are counted, each a link: people alone, the
 * default, or every visit with bots'. The Visits page and the admin's pages
 * draw the same tabs. */
export let botTabs = (
  bots: boolean,
  mod?: 'page',
  hidden = false,
): ReactElement =>
  h(
    Tabs,
    {
      role: 'group',
      'aria-label': 'Visits counted',
      mod,
      hidden,
      'data-visits-tabs': mod == 'page' ? '' : undefined,
    },
    h(Tabs.Tab, {
      href: '?',
      mod: !bots && 'on',
      'aria-current': !bots ? 'true' : undefined,
    }, 'People'),
    h(Tabs.Tab, {
      href: '?bots',
      mod: bots && 'on',
      'aria-current': bots ? 'true' : undefined,
    }, 'With bots'),
  )

// Short enough for the ends of an axis.
let axisDay = (iso: string): string => day(iso, 'UTC')

/** A bar a day over `days`, the first and last day under it: the chart every
 * visits report draws, a space's and the platform's (./admin-visits-view.ts). */
export let chart = (days: Counted['daily']): ReactElement =>
  h(
    Report.Plot,
    null,
    columns(h as never, {
      from: days[0]?.day ?? '',
      values: days.map((d) => d.views),
      noun: 'visit',
    }) as ReactElement,
    h(
      Report.Span,
      null,
      h('span', null, axisDay(days[0]?.day ?? '')),
      h('span', null, axisDay(days[days.length - 1]?.day ?? '')),
    ),
  )

/** A line of a top list, with the page it opens where there is one. */
export type Linked = Line & { href?: string }

/** A short list under its heading, a name and its views a line; nothing for
 * an empty list. */
export let column = (head: string, rows: Linked[]): ReactElement | null =>
  rows.length
    ? h(
      Report.Column,
      null,
      h(Report.Heading, null, head),
      h(
        Report.List,
        null,
        rows.map((r) =>
          h(
            Report.Item,
            {
              'data-row': JSON.stringify({
                doc: { title: r.name },
                place: { visits: r.views },
              }),
            },
            h(
              Report.Label,
              { 'data-tip': r.href ? undefined : r.name },
              r.href
                ? h('a', { href: r.href, 'data-tip': r.name }, r.name)
                : r.name,
            ),
            h(Report.Value, null, count(r.views)),
          )
        ),
      ),
    )
    : null

/** What heads a report: its title and its total. */
export type VisitHeading = {
  'aria-labelledby': string
  titleId: string
  title: ReactNode
  actions: ReactElement
  empty: true
}

/** A report still shows its total when there are no visits to plot. */
export let visitHeading = (
  id: string,
  title: ReactNode,
  total: number,
): VisitHeading => ({
  'aria-labelledby': `visits-${id}`,
  titleId: `visits-${id}`,
  title,
  actions: h(
    Report.Total,
    null,
    `${count(total)} `,
    h(Report.Unit, null, total == 1 ? 'visit' : 'visits'),
  ),
  empty: true,
})

/** One app's block of the Visits page: its total, people's or every visit's
 * as `c` counts them, the split of people and bots, a bar per day and the
 * pages, sites and countries, served at `site`. The admin's page of the app
 * draws the same block (yaks.app's @yaks/admin/admin-door). */
export let appVisits = (
  app: MarkedApp,
  c: Counted,
  site: string,
): ReactElement =>
  h(
    Report,
    {
      'data-key': app.eid,
      ...visitHeading(
        app.slug,
        h(Card.Link, {
          href: `${site}/${encodeURIComponent(app.slug)}/`,
          target: '_self',
        }, app.title || app.slug),
        c.total,
      ),
      subtitle: c.split && says(c.split),
    },
    c.total
      ? [
        chart(c.daily),
        h(
          Report.Tops,
          null,
          column('Pages', c.pages),
          column('Came from', c.from),
          column('First came by', c.arrived ?? []),
          column('Countries', c.countries),
        ),
      ]
      : null,
  )

export let visitsSearch = (hidden = false): ReactNode =>
  h(Search, {
    label: 'Search visits',
    items: '[aria-labelledby^="visits-"]',
    'data-visits-search': '',
    hidden,
  })

/** The Visits page under its tabs: each of `apps` with its views in
 * `counts`, an app not yet counted left out until it is; one sentence where
 * the platform cannot count (`counts` null). */
export let visitsView = (
  view: VisitsView,
  apps: MarkedApp[],
  counts: Map<string, Counted> | null,
): { hideTabs: boolean; reports: ReactElement | ReactElement[] } => ({
  hideTabs: !apps.length || counts == null,
  reports: !apps.length
    ? empty(
      'No visits yet',
      h('p', null, 'App visit counts are available once you have an app.'),
    )
    : counts == null
    ? h(Form.Hint, null, NOT_ON)
    : apps.flatMap((a) => {
      let c = counts.get(a.eid)
      return c ? [appVisits(a, c, view.site)] : []
    }),
})
