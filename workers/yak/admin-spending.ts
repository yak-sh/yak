import { detailRow, listCard } from '@yaks/platform/page-parts'
// The admin's Spending page (T-151607): where the platform's dollars went
// over the last thirty days. Each day's dollars, by what sold them and by who
// covered them, come from the directory's space rows (`trend`, meter.ts
// `trended`); what each conversation, helper and piece of a request cost
// comes from the rows each space's Operator records for its model requests
// (operator-spending.ts). Nothing is estimated past what those rows say;
// where they keep nothing for a range, the page says which.
//
// It only draws: admin.ts reads the rows and puts this on its desk.
import {
  createElement as h,
  Fragment,
  type ReactElement,
  type ReactNode,
} from 'react'
import {
  Card,
  type Col,
  Empty,
  Group,
  Search,
  Stack,
  Table,
  Time,
} from '@yaks/ui/parts'
import { Sort, sortAt, type SortRow, type SortValue } from '@yaks/ux'
import { type ByDay, columns, series, sparkline, summed } from '@yaks/ui/chart'
import { creditFacts, type CreditPool } from '@yaks/platform/provider-credits'
import { perUnit } from '@yaks/platform/price'
import { count, dollars } from '@yaks/platform/standing'
import { type byPerson, SOURCES } from '@yaks/platform/meter'
import { day } from './html.ts'
import { NAMES as PLANS, type Tier } from '@yaks/platform/plans'
import {
  joined,
  none,
  type Part,
  plus,
  type Ran,
  type Run,
  type Spending,
} from '@yaks/platform/operator-spending'

/** A space as the page counts it. */
export type Counted = {
  eid: string
  slug: string
  /** every person seated in it is a test account */
  test: boolean
  /** the plan's effective tier, including grants */
  tier: Tier
  /** it pays for its plan */
  paying: boolean
  /** what it spent this month, as measured */
  month: number
  /** what open holds draw on its month beside that, and what unmeasured
   * calls were estimated at, which draws nothing */
  held?: number
  estimated?: number
  trend?: {
    spend?: ByDay
    sources?: Record<string, ByDay>
    paid?: ByDay
    people?: Record<string, ByDay>
  }
}

/** What a space's Operator answered, or what kept it from answering. */
export type Asked = { space: Counted; spending: Spending | Error }

let DAYS = 30
let DAY = 86_400_000
let SHOWN = 100
// The newest helpers listed under each conversation; the rest are one line.
let HELPERS = 5
let TOP = 10

let total = (byDay: ByDay | undefined, now: number, days = DAYS) =>
  series(byDay, days, now).values.reduce((a, b) => a + b, 0)

let tokens = (n: number) =>
  n >= 1e6
    ? `${(n / 1e6).toFixed(1)}M`
    : n >= 1e4
    ? `${Math.round(n / 1e3)}k`
    : count(Math.round(n))

let lasted = (ms: number) => {
  let s = Math.round(ms / 1000)
  return s < 60
    ? `${s}s`
    : s < 3600
    ? `${Math.floor(s / 60)}m ${s % 60}s`
    : `${Math.floor(s / 3600)}h ${Math.floor(s % 3600 / 60)}m`
}

let pct = (n: number, of: number) => of ? `${Math.round(n / of * 100)}%` : '0%'

// A table's items keep their raw sort values beside the rows they draw.
let table = (cols: Col[], heads: string[], rows: SortRow[]) =>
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
let row = (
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
let indented = (said: ReactNode) =>
  h(Fragment, null, h(Table.Indent, null), said)

let facts = (all: [string, string][]) =>
  h(
    Card,
    { as: 'div' },
    h(
      'dl',
      { className: 'Fields Directory_Facts' },
      all.map(([say, n]) =>
        h(
          'div',
          { className: 'Fields_Row' },
          h('dt', { className: 'Fields_Label' }, say),
          h('dd', { className: 'Fields_Value' }, n),
        )
      ),
    ),
  )
let note = (said: ReactNode) => h('p', { className: 'Spending_Note' }, said)
let section = (title: string, ...body: ReactNode[]) =>
  h(Stack, { as: 'section' }, h(Group, null, title), ...body)

// The first day any of these maps holds.
let firstOf = (maps: (ByDay | undefined)[]) =>
  maps.flatMap((m) => Object.keys(m ?? {})).sort()[0] ?? null

// ---- each day ---------------------------------------------------------------

// A line's dollars over the window: the last 30 and 7 days, today, and the
// line of its days, the lines that spent most first.
type Line = { name: string; said?: ReactNode; days: ByDay }
let byLine = (lines: Line[], now: number) =>
  lines
    .map((l) => ({ ...l, n: total(l.days, now) }))
    .filter((l) => l.n)
    .sort((a, b) => b.n - a.n)
    .map(({ name, said, days, n }) =>
      row(said ?? name, [
        dollars(n),
        dollars(total(days, now, 7)),
        dollars(total(days, now, 1)),
        sparkline(h as never, {
          ...series(days, DAYS, now),
          money: true,
        }) as ReactElement,
      ], [
        name,
        n,
        total(days, now, 7),
        total(days, now, 1),
        n,
      ])
    )

let bySource = (byDay: Record<string, ByDay>, now: number) =>
  byLine(
    Object.entries(byDay).map(([source, days]) => ({
      name: SOURCES[source] ?? source,
      days,
    })),
    now,
  )

// Each person's work, in whichever space they did it, and what no person's
// work spent (@yaks/platform/meter `byPerson`): for watching who uses what,
// while each space's budget and bill stay its own.
let byWho = (
  { people, nobody }: ReturnType<typeof byPerson>,
  names: Map<string, string>,
  base: string,
  now: number,
) => {
  let lines: Line[] = Object.entries(people).map(([eid, days]) => {
    let name = names.get(eid)
    return name
      ? { name, said: link(`${base}/${eid}`, name), days }
      : { name: 'Someone not in the directory', days }
  })
  let rows = byLine([...lines, { name: NOBODY, days: nobody }], now)
  return section(
    'By person',
    rows.length
      ? table(
        [null, 'num', 'num', 'num', null],
        ['Person', '30 days', '7 days', 'Today', 'Each day'],
        rows,
      )
      : null,
    note(
      `Each dollar is the work of the person in the Operator conversation, the one who built, or the app's caller, in whichever space it was spent. ${NOBODY} is what no person started (an app's own automation, a sweep), and what was spent before spends named a person.`,
    ),
  )
}
let NOBODY = 'No person’s work'

let daily = (spaces: Counted[], asked: Asked[], now: number) => {
  let spend = summed(spaces.map((s) => s.trend?.spend))
  let sources: Record<string, ByDay> = {}
  for (let s of spaces) {
    for (let [k, v] of Object.entries(s.trend?.sources ?? {})) {
      sources[k] = summed([sources[k], v])
    }
  }
  let since = firstOf(Object.values(sources))
  let shown = (day: string) => !!since && day >= since
  let recorded = Object.entries(spend).filter(([d]) => shown(d))
    .reduce((a, [, n]) => a + n, 0)
  let paid = Object.entries(summed(spaces.map((s) => s.trend?.paid)))
    .filter(([d]) => shown(d) && d >= ymd(now - (DAYS - 1) * DAY))
    .reduce((a, [, n]) => a + n, 0)
  let operator: Record<string, ByDay> = {}
  for (let a of asked) {
    if (a.spending instanceof Error) continue
    for (let [d, by] of Object.entries(a.spending.days)) {
      for (let [p, n] of Object.entries(by)) {
        operator[p] = summed([operator[p], { [d]: n }])
      }
    }
  }
  let heads = ['', '30 days', '7 days', 'Today', 'Each day']
  let cols: Col[] = [null, 'num', 'num', 'num', null]
  return section(
    'Each day',
    facts([
      [
        '30 days, with holds',
        dollars(total(spend, now)),
      ],
      ['Spent this month', dollars(spaces.reduce((a, s) => a + s.month, 0))],
      [
        'Held by calls still running',
        dollars(spaces.reduce((a, s) => a + (s.held ?? 0), 0)),
      ],
      [
        'Estimated this month, not counted',
        dollars(spaces.reduce((a, s) => a + (s.estimated ?? 0), 0)),
      ],
      ...since
        ? [
          [
            `Covered by paying plans since ${day(since)}`,
            `${dollars(paid)} of ${dollars(recorded)} (${pct(paid, recorded)})`,
          ],
          [
            'Given by the platform',
            `${dollars(recorded - paid)} (${pct(recorded - paid, recorded)})`,
          ],
        ] as [string, string][]
        : [],
    ]),
    h(
      Card,
      { as: 'div' },
      columns(h as never, { ...series(spend, DAYS, now), money: true }),
    ),
    since
      ? table(cols, ['By source', ...heads.slice(1)], bySource(sources, now))
      : null,
    note(
      since
        ? `By source and by who covered it since ${
          day(since)
        }; before that each day's total alone was recorded.`
        : "Each day's dollars by source and by who covered them are recorded from this deploy on; before it only each day's total was.",
    ),
    Object.keys(operator).length
      ? table(
        cols,
        ['The Operator’s model calls', ...heads.slice(1)],
        bySource(operator, now),
      )
      : null,
  )
}

let ymd = (t: number) => new Date(t).toISOString().slice(0, 10)

// ---- spaces and conversations ------------------------------------------------

let link = (href: string, said: string) => h('a', { href }, said)

let topSpaces = (spaces: Counted[], base: string, now: number) => {
  let top = spaces
    .map((s) => ({ s, n: total(s.trend?.spend, now) }))
    .filter((t) => t.n)
    .sort((a, b) => b.n - a.n)
    .slice(0, TOP)
  return top.length
    ? table(
      [null, null, 'num', 'num'],
      ['Space', 'Plan', '30 days', 'This month'],
      top.map(({ s, n }) => ({
        values: [
          s.slug,
          PLANS[s.tier],
          n,
          s.month,
        ],
        content: h(
          Table.Row,
          null,
          h(Table.Cell, null, link(`${base}/${s.eid}`, s.slug)),
          h(
            Table.Cell,
            {
              title: [
                s.test && 'Test space',
                s.tier != 'free' && !s.paying && 'Plan granted without payment',
              ].filter(Boolean).join('. ') || undefined,
            },
            PLANS[s.tier],
          ),
          h(Table.Cell, { mod: 'num' }, dollars(n)),
          h(Table.Cell, { mod: 'num' }, dollars(s.month)),
        ),
      })),
    )
    : null
}

type Placed = Run & { space: Counted }

let runsOf = (asked: Asked[]): Placed[] =>
  asked.flatMap((a) =>
    a.spending instanceof Error
      ? []
      : a.spending.runs.map((r) => ({ ...r, space: a.space }))
  )

let opens = (base: string, r: { space: Counted; open: string }) =>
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

let topRuns = (runs: Placed[], base: string) => {
  let top = [...runs].sort((a, b) =>
    (b.settled ?? b.cost) - (a.settled ?? a.cost)
  ).slice(0, TOP)
  return top.length
    ? table(
      [null, null, 'num', 'num', 'num'],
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
let sessions = (runs: Placed[], base: string) => {
  let shown = [...runs].sort((a, b) => b.until.localeCompare(a.until))
    .slice(0, SHOWN)
  let cols: Col[] = [
    null,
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
    r: Ran & { space: Counted },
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
    : h(Empty, null, h(Empty.Title, null, 'No Operator has spent anything yet'))
}

// ---- what each request carries -------------------------------------------------

// What a piece is called on the page, and the group it is listed under.
let NAMES: Record<string, string> = {
  system: 'The harness’s system prompt',
  instructions: 'Instructions',
  skills: 'Skills',
  fixed: 'Not split (its session recorded no pieces)',
  input: 'What people typed',
  output: 'What the model said',
  reasoning: 'Reasoning',
  notice: 'Notices',
  checkpoint: 'Checkpoints',
}
let groupOf = (piece: string) =>
  piece.startsWith('tool ')
    ? 'The tool list'
    : piece.startsWith('persona ')
    ? 'The persona'
    : piece.startsWith('call ')
    ? 'Tool calls'
    : piece.startsWith('result ')
    ? 'Tool results'
    : piece
let nameOf = (piece: string) =>
  NAMES[piece] ?? piece.replace(/^(tool|persona|call|result) /, '')

let merged = (all: Record<string, Part>[]) => {
  let out: Record<string, Part> = {}
  for (let parts of all) {
    for (let [k, p] of Object.entries(parts)) {
      out[k] = out[k] ? joined(out[k], p) : p
    }
  }
  return out
}
// A group's pieces as one: every request that carries the group carries
// each of them, so it was carried as often as its most carried piece.
let grouped = (all: Part[]) => ({
  ...all.reduce(joined),
  sends: Math.max(...all.map((p) => p.sends)),
})
let costOf = (p: Part) => p.cached + p.written + p.uncached
let sentOf = (p: Part) => p.read + p.write + p.fresh + p.generated

// A piece's line: tokens a request, how many carried it, its dollars read
// from the provider's cache, written to it and sent fresh, and what that
// comes to a month at this rate.
let partLine = (
  said: ReactNode,
  p: Part,
  month: number,
  mod?: string,
  name = String(said),
) =>
  row(said, [
    tokens(sentOf(p) / Math.max(1, p.sends)),
    count(p.sends),
    dollars(p.cached),
    dollars(p.written),
    dollars(p.uncached),
    dollars(costOf(p) * month),
  ], [
    name,
    sentOf(p) / Math.max(1, p.sends),
    p.sends,
    p.cached,
    p.written,
    p.uncached,
    costOf(p) * month,
  ], mod)

// The pieces, a group a line by what they cost, each group's pieces under it
// where it has more than one.
let partsTable = (
  title: string,
  parts: Record<string, Part>,
  month: number,
) => {
  let groups = new Map<string, [string, Part][]>()
  for (let [k, p] of Object.entries(parts)) {
    groups.set(groupOf(k), [...groups.get(groupOf(k)) ?? [], [k, p]])
  }
  let lines = [...groups].map(([group, all]) => ({
    group,
    all: all.sort((a, b) => costOf(b[1]) - costOf(a[1])),
    sum: grouped(all.map(([, p]) => p)),
  })).sort((a, b) => costOf(b.sum) - costOf(a.sum))
  return table(
    [null, 'num', 'num', 'num', 'num', 'num', 'num'],
    [
      title,
      'Tokens a request',
      'Requests',
      'Cache reads',
      'Cache writes',
      'Uncached',
      'A month',
    ],
    lines.map(({ group, all, sum }) => {
      if (all.length == 1) return partLine(nameOf(all[0][0]), all[0][1], month)
      let parent = partLine(`${nameOf(group)} (${all.length})`, sum, month)
      return {
        values: parent.values,
        content: [
          parent.content,
          ...all.slice(0, 25).map(([k, p]) =>
            partLine(indented(nameOf(k)), p, month, 'quiet', nameOf(k)).content
          ),
        ],
      }
    }),
  )
}

let carried = (asked: Asked[], now: number) => {
  let read = asked.flatMap((a) =>
    a.spending instanceof Error ? [] : [a.spending]
  )
  let prompt = merged(read.map((s) => s.prompt))
  let rest = merged(read.map((s) => s.rest))
  let split = read.map((s) => s.split).filter((s): s is string => !!s).sort()[0]
  if (!split) {
    return section(
      'What each request carries',
      note('No Operator has recorded where its tokens went yet.'),
    )
  }
  // The days the split covers, and what a month is of them.
  let days = Math.min(DAYS, Math.max(1, (now - Date.parse(split)) / DAY))
  let month = DAYS / days
  let fixed = Object.entries(prompt)
  let all = grouped(fixed.map(([, p]) => p))
  let tools = fixed.filter(([k]) => k.startsWith('tool '))
  let each = (p: Part) => sentOf(p) / Math.max(1, all.sends)
  return section(
    'What each request carries',
    facts([
      [
        'Before its conversation, a request carries',
        `${tokens(each(all))} tokens`,
      ],
      [
        'Of them, the tool list',
        tools.length
          ? `${tokens(each(grouped(tools.map(([, p]) => p))))} tokens`
          : 'none',
      ],
      [
        `That part cost, in ${count(Math.round(days))} ${
          Math.round(days) == 1 ? 'day' : 'days'
        }`,
        `${dollars(costOf(all))}, about ${
          perUnit(dollars(costOf(all) * month), 'month')
        }`,
      ],
      ['Read from the provider’s cache', pct(all.read, sentOf(all))],
    ]),
    partsTable('The fixed part', prompt, month),
    partsTable('The rest of each request', rest, month),
    note(
      `Where each request's tokens went is kept 30 days, and recorded from ${
        day(split)
      }. The provider reports each request's totals; the fixed part is shared among its pieces by their sizes.`,
    ),
  )
}

let grant = (pool: CreditPool, today: string) =>
  h(
    Card,
    { key: pool.name, title: pool.name, titleAs: 'h3' },
    facts(creditFacts(pool, today)),
    pool.note ? note(pool.note) : null,
  )

let grants = (pools: CreditPool[], now: number) =>
  section(
    'Provider credit pools',
    ...pools.map((pool) =>
      grant(pool, new Date(now).toISOString().slice(0, 10))
    ),
  )

export let spendingSearch = () =>
  h(Search, {
    label: 'Search spending',
    items: '[data-sort-values], .Rows_Item, .Directory_Facts',
    groups: 'section.Stack',
  })

/** The page's body: each day, the top spaces, the top conversations, every
 * conversation and helper, and what each request carries. */
export let spendingBody = (
  spaces: Counted[],
  asked: Asked[],
  base: string,
  now = Date.now(),
  names: Map<string, string> = new Map(),
  attributed: ReturnType<typeof byPerson> = { people: {}, nobody: {} },
  pools: CreditPool[] = [],
): ReactElement => {
  let runs = runsOf(asked)
  let unread = asked.filter((a) => a.spending instanceof Error)
  return h(
    Fragment,
    null,
    daily(spaces, asked, now),
    pools.length ? grants(pools, now) : null,
    byWho(attributed, names, base, now),
    section('Top spaces', topSpaces(spaces, base, now)),
    section('Top conversations', topRuns(runs, base)),
    section('Conversations and helpers, newest first', sessions(runs, base)),
    carried(asked, now),
    unread.length
      ? section(
        'Could not be read',
        listCard(unread.map((a) =>
          detailRow(a.space.slug, (a.spending as Error).message)
        )),
      )
      : null,
  )
}
