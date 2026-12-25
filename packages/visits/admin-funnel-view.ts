/**
 * The admin's Funnel page: how far strangers got, stage by stage, and where
 * most of them stop; each step's count over the window and its share of the
 * step it follows; then where the home page's visitors came from, what they
 * clicked and the campaigns, and last the steps crawlers, agents and test
 * accounts took, which count apart.
 *
 * @module
 */
import { createElement as h, Fragment, type ReactNode } from 'react'
import { Group } from '@yaks/ui/Group'
import { Search } from '@yaks/ui/Search'
import { Stack } from '@yaks/ui/Stack'
import { NAMES } from '@yaks/ui/navigate'
import { day } from '@yaks/ui/relative'
import { empty, facts } from '@yaks/dashboard/page-parts'
import {
  badgeReferralSays,
  followedSays,
  type Funnel,
  signupSourceFacts,
  splitSays,
  STEPS,
  stopped,
  untold,
} from './funnel.ts'
import { ADMIN } from '@yaks/platform/routes'
import { NOT_ON } from '@yaks/dashboard/visit-counts'

// The windows the funnel is read over, in days.
let WINDOWS = [1, 7, 30, 90]

let pct = (share: number) => `${Math.round(share * 100)}%`

// How far strangers got, a line a stage, and where most of them stop.
let way = (f: Funnel): [string, string][] => {
  let early = untold(f)
  let stop = early ? undefined : stopped(f.stages)
  let share = (s: NonNullable<Funnel['stages']>[number]) =>
    s.share == null
      ? ''
      : ` · ${pct(s.share)} of ${
        f.stages!.find((o) => o.name == s.of)?.say.toLowerCase()
      }`
  return [
    ...(f.stages ?? []).map((s): [string, string] => [
      s.say,
      `${s.n}${share(s)}`,
    ]),
    ...early ? [[early.say, String(early.n)]] as [string, string][] : [],
    ...stop
      ? [[
        'Most stop after',
        `${stop.after.say} · ${pct(stop.went)} went on`,
      ]] as [string, string][]
      : [],
  ]
}

let say = (name: string) => STEPS.find((s) => s.name == name)?.say ?? name
let of = (name: string) => {
  let s = STEPS.find((s) => s.name == name)
  return s && 'of' in s ? say(s.of).toLowerCase() : ''
}

let section = (title: string, rows?: [string, string][]) =>
  rows?.length
    ? h(
      Stack,
      { as: 'section', key: title },
      h(Group, null, title),
      facts(rows),
    )
    : null

let counts = (f: Funnel) =>
  h(
    Fragment,
    null,
    section(`How far strangers got since ${day(f.since, 'UTC')}`, way(f)),
    section(
      'Each step',
      f.steps.map((s) => [
        s.say,
        `${s.n}${s.share == null ? '' : ` · ${pct(s.share)} of ${of(s.name)}`}`,
      ]),
    ),
    section(
      'Came to the home page from',
      f.from.map((r) => [r.site, String(r.n)]),
    ),
    section(
      'Clicked on the home page',
      f.buttons.map((r) => [r.say, String(r.n)]),
    ),
    section(
      'Badges and lines followed, by space',
      f.badges?.map((r) => [r.space, followedSays(r)]),
    ),
    section(
      'Badge referrals, by app',
      f.badgeReferrals?.map((r) => [r.label, badgeReferralSays(r)]),
    ),
    ...(f.signupSources ?? []).map((source) =>
      section(
        `Verified sign-up source ${source.source}`,
        signupSourceFacts(source),
      )
    ),
    ...([
      ['Came from campaigns', f.campaigns],
      ['Home page variants', f.variants],
      ['Test accounts and visits by campaign', f.testCampaigns ?? []],
    ] as const).map(([title, all]) =>
      section(title, all.map((r) => [r.name, splitSays(r)]))
    ),
    section(
      'Not strangers, counted apart',
      f.apart.map((r) => [`${r.client} · ${say(r.step)}`, String(r.n)]),
    ),
  )

/** The search over the page's figures. */
export let funnelSearch = (): ReactNode =>
  h(Search, {
    label: 'Search funnel',
    items: '.Fields_Row',
    groups: 'section.Stack',
  })

/** The funnel over `days`: its counts, why they could not be read, or that
 * visits are not counted here (null). */
export let funnelView = (f: Funnel | null | Error, days: number): ReactNode =>
  h(
    Fragment,
    null,
    h(
      'div',
      { className: 'Directory_Bar' },
      h(
        'nav',
        { 'aria-label': 'Window' },
        WINDOWS.flatMap((n, i) => [
          i ? ' · ' : null,
          h('a', {
            key: n,
            href: `${ADMIN}/funnel?days=${n}`,
            [NAMES]: 'Funnel',
            'aria-current': n == days ? 'page' : undefined,
          }, n == 1 ? '1 day' : `${n} days`),
        ]),
      ),
    ),
    f instanceof Error
      ? empty(`The counts could not be read: ${f.message}`)
      : f
      ? counts(f)
      : empty(NOT_ON),
  )
