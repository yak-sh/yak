/**
 * The admin's Funnel page, drawn: how far strangers got as a funnel, each
 * step against the period before; the steps by day, with a mark where
 * something changed; each ad as itself beside what it cost and what its
 * visitors did here; every source in one table; who signed up and the
 * sessions recorded; who was left out, in a line; and every count the
 * funnel keeps, folded under the last line.
 *
 * @module
 */
import { createElement as h, Fragment, type ReactNode } from 'react'
import { Card } from '@yaks/ui/Card'
import { run } from '@yaks/dashboard/page-presentation'
import {
  type CohortCounts,
  type Cohorts,
  LINKED_SINCE,
} from './funnel-cohort.ts'
import { sparkline } from '@yaks/ui/chart'
import { Group } from '@yaks/ui/Group'
import {
  Columns,
  Funnel as Drawn,
  Metrics,
  More,
  Notice,
  Table,
} from '@yaks/ui/parts'
import { Report } from '@yaks/ui/Report'
import { Rows } from '@yaks/ui/Rows'
import { Tabs } from '@yaks/ui/Tabs'
import { count, dollars } from '@yaks/text/money'
import { type Ad, type AdReport, adTotals } from './ad-report.ts'
import { Search } from '@yaks/ui/Search'
import { Stack } from '@yaks/ui/Stack'
import { NAMES } from '@yaks/ui/navigate'
import { day } from '@yaks/ui/relative'
import { empty, facts, linkedRow, listCard } from '@yaks/dashboard/page-parts'
import {
  badgeReferralSays,
  cameSays,
  CHANGES,
  followedSays,
  type Funnel,
  type FunnelPerson,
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
  // A stage counted more often than the one it follows says no share.
  let stop = early ? undefined : stopped(
    (f.stages ?? []).filter((s) => s.share == null || s.share <= 1),
  )
  let share = (s: NonNullable<Funnel['stages']>[number]) =>
    s.share == null || s.share > 1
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
    section('Aggregate acquisition steps', way(f)),
    section(
      'Each step',
      f.steps.map((s) => [
        s.name == 'paid' ? 'Legacy paid-tier changes (not payments)' : s.say,
        `${s.n}${
          s.share == null || s.share > 1
            ? ''
            : ` · ${pct(s.share)} of ${of(s.name)}`
        }`,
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

/** What the page draws beside the counts: each ad network's report, who
 * signed up in the window, and the sessions recorded in it. */
export type FunnelMore = {
  cohorts?: Cohorts
  ads?: AdReport[]
  people?: FunnelPerson[]
  sessions?: { session: string; at: string; paths: string[]; width: number }[]
}

let DAY = 86_400_000
// Under this many visits, a share says little.
let FEW = 30

// A stranger's way as the page draws it, each a step the funnel counts.
let WAY = [
  ['Came', 'home_loaded'],
  ['Started', 'started'],
  ['Built an app', 'first_app'],
  ['Signed up', 'signup'],
  ['Paid', 'plan_payment'],
] as const satisfies readonly [string, keyof CohortCounts][]

// Exact instants are localized by the browser, including after a window tab
// swaps the page. Day buckets are UTC dates, not instants that move a column.
let local = (at: string, face: 'date' | 'moment' = 'moment') =>
  h(
    'time',
    { dateTime: at, 'data-funnel-time': face },
    face == 'date'
      ? day(at, 'UTC')
      : `${day(at, 'UTC')} ${at.slice(11, 16)} UTC`,
  )

let localize = () =>
  run(`
let date = new Intl.DateTimeFormat(navigator.language, {year: 'numeric', month: 'short', day: 'numeric'});
let moment = new Intl.DateTimeFormat(navigator.language, {month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit', timeZoneName: 'short'});
for (let node of document.querySelectorAll('time[data-funnel-time]')) {
  let instant = Date.parse(node.dateTime);
  if (Number.isFinite(instant)) node.textContent = (node.dataset.funnelTime === 'date' ? date : moment).format(instant);
}
`)

let earlier = (days: number) =>
  days == 1
    ? 'the day before'
    : days == 7
    ? 'the week before'
    : `the ${days} days before`

let drawn = (f: Funnel, days: number, cohort?: Cohorts) =>
  h(
    Report,
    { title: 'New visitors' },
    h(
      'p',
      null,
      'First recorded home-page visits since ',
      local(cohort?.partial ? LINKED_SINCE : f.since),
      '. Each bar counts only visitors who reached the steps above it.',
    ),
    !cohort
      ? h(
        Notice,
        null,
        'Linked visits could not be read. The activity counts below are still available.',
      )
      : null,
    cohort?.partial
      ? h(
        Notice,
        null,
        'Earlier visits can’t be linked to later steps. Their totals are in Every count.',
      )
      : null,
    cohort
      ? h(
        Drawn,
        { 'aria-label': 'How far new visitors got' },
        WAY.map(([say, step], i) => {
          let here = cohort.current[step]
          let prior = i ? cohort.current[WAY[i - 1][1]] : 0
          let was = cohort.previous?.[step]
          let note = [
            prior ? `${pct(here / prior)} of the previous step` : null,
            was == null ? null : `${count(was)} ${earlier(days)}`,
          ].filter(Boolean).join(' · ')
          return h(
            Drawn.Step,
            {
              key: step,
              share: here / Math.max(1, cohort.current.home_loaded),
            },
            h(Drawn.Label, null, say),
            h(Drawn.Bar, null),
            h(Drawn.Value, null, count(here)),
            note ? h(Drawn.Note, null, note) : null,
          )
        }),
      )
      : null,
    cohort && cohort.current.home_loaded < FEW
      ? h(
        Notice,
        null,
        'Too few new visitors to draw conclusions from these percentages.',
      )
      : null,
    h(
      'p',
      null,
      'Paid counts confirmed plan payments, not trials, comps or tests.',
    ),
  )

let returning = (cohort?: Cohorts) =>
  cohort &&
  h(
    Report,
    {
      title: 'Returning visitors',
      actions: h(Report.Total, null, count(cohort.returning)),
    },
    h(
      'p',
      null,
      'People who visited before this window and came back, or whose account was active again after at least a day. New visitors above are not counted here.',
    ),
  )

let changes = (f: Funnel, ads: AdReport[]) => {
  let from = Date.parse(f.daily!.from)
  // Ad groups begun together are one change.
  let started = new Map<string, string>()
  for (let r of ads) {
    let by = Map.groupBy(r.ads.filter((a) => a.from), (a) => a.from!)
    for (let [at, all] of by) {
      let groups = [...new Set(all.map((a) => a.group))]
      started.set(
        groups.length == 1
          ? `${r.title} ad ${groups[0]} started`
          : `${r.title} ads started`,
        at,
      )
    }
  }
  return [
    ...CHANGES,
    ...[...started].map(([say, at]) => ({ at, say })),
  ].filter((c) => Date.parse(c.at) >= from)
    .sort((a, b) => a.at.localeCompare(b.at))
}

// The steps by day: visits a column a day with a line through each day
// something changed, what changed under it, then each step's own line.
let days = (f: Funnel, ads: AdReport[]) => {
  let d = f.daily
  if (!d) return null
  let length = Math.max(0, ...Object.values(d.steps).map((v) => v.length))
  if (!length) return null
  let of = (step: string) => d.steps[step] ?? Array(length).fill(0)
  let changed = changes(f, ads)
  let last = new Date(Date.parse(d.from) + (length - 1) * DAY).toISOString()
  return h(
    Report,
    { title: 'Visits by day', subtitle: 'Daily totals (UTC)' },
    h(
      Report.Plot,
      null,
      h(Columns, {
        from: d.from,
        values: of('home_loaded'),
        noun: 'visit',
        // Two changes on one day are one line through it.
        marks: [
          ...new Set(
            changed.map((c) =>
              Math.floor((Date.parse(c.at) - Date.parse(d.from)) / DAY)
            ),
          ),
        ],
      }),
      h(
        Report.Span,
        null,
        h('span', null, day(d.from, 'UTC')),
        h('span', null, day(last, 'UTC')),
      ),
    ),
    changed.length
      ? h(
        Report.List,
        null,
        changed.map((c) =>
          h(
            Report.Item,
            { key: c.say },
            h(Report.Label, null, c.say),
            h(Report.Value, null, local(c.at)),
          )
        ),
      )
      : null,
  )
}

let figure = (value: string, label: string) =>
  h(
    Metrics.Item,
    { key: label },
    h(Metrics.Value, null, value),
    h(Metrics.Label, null, label),
  )

let per = (spend: number, of: number) => of ? dollars(spend / of) : '–'

// One ad as itself: its picture and its words, then what it cost.
let adCard = (ad: Ad, since: string) => {
  let t = adTotals(ad, since)
  return h(
    Card,
    {
      key: ad.id,
      as: 'article',
      title: ad.content ?? ad.group,
      titleAs: 'h3',
      status: ad.running ? 'Running' : 'Stopped',
    },
    ad.picture
      ? h('img', {
        className: 'Funnel_Picture',
        src: ad.picture,
        alt: '',
        loading: 'lazy',
      })
      : null,
    h('p', { className: 'Funnel_Words' }, ad.words),
    h(
      Metrics,
      { mod: 'plain' },
      figure(dollars(t.spend), 'Spent'),
      figure(count(t.views), 'Views'),
      figure(count(t.clicks), 'Clicks'),
      figure(per(t.spend, t.clicks), 'Per click'),
    ),
  )
}

// A network's ads, campaign by campaign: what the campaign's visitors did
// here beside what it cost, then each of its ads.
let network = (f: Funnel, r: AdReport) => {
  let by = [...Map.groupBy(r.ads, (a) => a.campaign)]
  return h(
    Stack,
    { as: 'section', key: r.network },
    h(Group, null, `${r.title} ads`),
    r.failed ? h(Notice, { mod: 'negative' }, r.failed) : null,
    by.map(([campaign, ads]) => {
      let here = f.campaigns.find((c) => c.name == campaign)
      let spend = ads.reduce((t, a) => t + adTotals(a, f.since).spend, 0)
      let clicks = ads.reduce((t, a) => t + adTotals(a, f.since).clicks, 0)
      return h(
        Report,
        {
          key: campaign,
          title: ads[0].group,
          subtitle: campaign,
          actions: h(
            Report.Total,
            null,
            `${dollars(spend)} `,
            h(Report.Unit, null, 'spent'),
          ),
        },
        h(
          Metrics,
          { mod: 'plain' },
          figure(count(clicks), 'Clicks'),
          figure(count(here?.home_loaded ?? 0), 'Came'),
          figure(count(here?.started ?? 0), 'Started'),
          figure(count(here?.signup ?? 0), 'Signed up'),
          figure(per(spend, here?.signup ?? 0), 'Per sign-up'),
        ),
        h(
          'div',
          { className: 'Funnel_Ads' },
          ads.map((a) => adCard(a, f.since)),
        ),
      )
    }),
    r.at && !r.ads.length ? h(Notice, null, 'No ads yet.') : null,
    r.at
      ? h(Notice, null, `${r.title}'s numbers, read `, local(r.at), '.')
      : !r.failed &&
        h(
          Notice,
          null,
          `${r.title}'s numbers are being read. Reload to see them.`,
        ),
    h(
      More,
      null,
      h(More.Summary, null, 'How an ad is matched'),
      h(
        More.Body,
        null,
        h(
          'p',
          null,
          "An ad's visitors are counted under its link's source, medium and campaign. Ads that share a campaign share its visits, so what happened here is said for the campaign, and spend, views and clicks for each ad.",
        ),
      ),
    ),
  )
}

type Source = {
  name: string
  kind: string
  came: number
  started?: number
  signup?: number
  built?: number
  spent?: number
  days?: number[]
}

// A campaign as a person says it: its source, then what else it names.
let named = (campaign: string) => {
  let [source, , name] = campaign.split('/')
  return [source, name].filter(Boolean).join(' · ')
}

let SEARCH = /(^|\.)(google|bing|duckduckgo|yahoo|ecosia|brave)\./

// Every source in one list, most visits first: the campaigns, with every
// step counted under them; the sites that linked here, and the spaces whose
// badges were followed, which say how many came and no more.
let sources = (f: Funnel, ads: AdReport[]): Source[] => {
  let spent = new Map<string, number>()
  for (let r of ads) {
    for (let a of r.ads) {
      spent.set(
        a.campaign,
        (spent.get(a.campaign) ?? 0) + adTotals(a, f.since).spend,
      )
    }
  }
  let sites = new Map<string, number>()
  for (let r of f.from) {
    let site = r.site.replace(/^www\./, '')
    sites.set(site, (sites.get(site) ?? 0) + r.n)
  }
  return [
    ...f.campaigns.map((c): Source => ({
      name: named(c.name),
      kind: spent.has(c.name) ? 'Ad' : 'Campaign',
      came: c.home_loaded ?? 0,
      started: c.started ?? 0,
      signup: c.signup,
      built: c.first_app ?? 0,
      spent: spent.get(c.name),
      days: f.campaignDaily?.[c.name],
    })),
    ...[...sites].map(([name, came]): Source => ({
      name,
      kind: SEARCH.test(name) ? 'Search' : 'Link',
      came,
    })),
    ...(f.badges ?? []).map((b): Source => ({
      name: b.space,
      kind: 'Badge',
      came: b.n,
    })),
  ].sort((a, b) => b.came - a.came)
}

let cell = (v?: number, money = false) =>
  h(
    Table.Cell,
    { mod: 'num' },
    v == null ? '–' : money ? dollars(v) : count(v),
  )

let sourceTable = (f: Funnel, ads: AdReport[]) => {
  let all = sources(f, ads)
  if (!all.length) return null
  return h(
    Report,
    { title: 'Sources' },
    h(
      Table,
      { cols: ['name', 'whole', 'num', 'num', 'num', 'num', 'num', 'whole'] },
      h(
        Table.Head,
        null,
        h(
          Table.Row,
          null,
          h(Table.Heading, null, 'Source'),
          h(Table.Heading, null, 'Kind'),
          ...['Came', 'Started', 'Signed up', 'Built', 'Spent'].map((say) =>
            h(Table.Heading, { key: say, mod: 'num' }, say)
          ),
          h(Table.Heading, null, 'By day'),
        ),
      ),
      h(
        Table.Body,
        null,
        all.map((s) =>
          h(
            Table.Row,
            { key: `${s.kind} ${s.name}` },
            h(Table.Cell, null, s.name),
            h(Table.Cell, null, s.kind),
            cell(s.came),
            cell(s.started),
            cell(s.signup),
            cell(s.built),
            cell(s.spent, true),
            h(
              Table.Cell,
              null,
              s.days && f.daily
                ? sparkline(h as never, {
                  from: f.daily.from,
                  values: s.days,
                  noun: 'visit',
                }) as never
                : null,
            ),
          )
        ),
      ),
    ),
    h(
      More,
      null,
      h(More.Summary, null, 'What each kind counts'),
      h(
        More.Body,
        null,
        h(
          'p',
          null,
          'An ad or a campaign counts every step its tagged link led to. A search or a link counts requests for a home page that named the site, and a badge counts requests that followed an app\'s badge or its "Website by yaks.app" line.',
        ),
      ),
    ),
  )
}

// Who: each person who signed up, opening on the directory, and the
// sessions recorded, each opening on its replay.
let who = (more: FunnelMore) => {
  let people = more.people ?? [], sessions = more.sessions ?? []
  return h(
    Stack,
    { as: 'section', id: 'who' },
    h(Group, null, 'Who'),
    people.length
      ? listCard(people.map((p) =>
        linkedRow(
          `${ADMIN}/people?q=${encodeURIComponent(p.who)}`,
          p.who,
          cameSays(p),
          local(p.at, 'date'),
        )
      ))
      : h(Notice, null, 'Nobody signed up.'),
    sessions.length
      ? listCard([
        ...sessions.map((s) =>
          linkedRow(
            `${ADMIN}/replays/${s.session}`,
            local(s.at),
            s.paths.join(' → '),
            s.width < 768 ? 'Phone' : 'Desktop',
          )
        ),
        h(
          Rows.Item,
          { as: 'li', key: 'all' },
          h(
            Rows.Main,
            null,
            h(Rows.Open, { href: `${ADMIN}/replays` }, 'Every replay'),
          ),
        ),
      ])
      : null,
  )
}

// Who is in no count above, in a line.
let leftOut = (f: Funnel) => {
  let sum = (is: (client: string) => boolean) =>
    f.apart.filter((r) => is(r.client)).reduce((t, r) => t + r.n, 0)
  let ours = ['signed_in', 'owner_network', 'untold']
  let parts = [
    [sum((c) => c == 'test'), 'by test accounts'],
    [sum((c) => ours.includes(c)), 'our own'],
    [sum((c) => c != 'test' && !ours.includes(c)), 'by bots and agents'],
  ] as const
  return h(
    Notice,
    null,
    `Left out: ${parts.map(([n, say]) => `${count(n)} ${say}`).join(', ')}.`,
  )
}

let page = (f: Funnel, window: number, more: FunnelMore) =>
  h(
    Stack,
    null,
    drawn(f, window, more.cohorts),
    returning(more.cohorts),
    days(f, more.ads ?? []),
    (more.ads ?? []).map((r) => network(f, r)),
    sourceTable(f, more.ads ?? []),
    who(more),
    leftOut(f),
    localize(),
    h(
      More,
      null,
      h(More.Summary, null, 'Every count'),
      h(More.Body, null, h(Stack, null, counts(f))),
    ),
  )

/** The search over the page's figures. */
export let funnelSearch = (): ReactNode =>
  h(Search, {
    label: 'Search funnel',
    items: '.Fields_Row, .Table_Body > .Table_Row',
    groups: 'section.Stack',
  })

/** The funnel over `days`: its counts drawn, with what `more` says beside
 * them; why they could not be read, or that visits are not counted here
 * (null). */
export let funnelView = (
  f: Funnel | null | Error,
  days: number,
  more: FunnelMore = {},
): ReactNode =>
  h(
    Fragment,
    null,
    h(
      'div',
      { className: 'Directory_Bar' },
      h(
        Tabs,
        { role: 'group', 'aria-label': 'Window' },
        WINDOWS.map((n) =>
          h(Tabs.Tab, {
            key: n,
            href: `${ADMIN}/funnel?days=${n}`,
            [NAMES]: 'Funnel',
            mod: n == days && 'on',
            'aria-current': n == days ? 'page' : undefined,
          }, n == 1 ? '1 day' : `${n} days`)
        ),
      ),
    ),
    f instanceof Error
      ? empty(`The counts could not be read: ${f.message}`)
      : f
      ? page(f, days, more)
      : empty(NOT_ON),
  )
