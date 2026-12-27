/**
 * Where the tokens went, as the browsing app draws it: the plan limits
 * against their pace, then a span's tally (the Claude plan's week by
 * default, beside the week before it) by part of the context, session, task,
 * large entry and model. A day's row is the same tally for its day. Every
 * number comes from the `spend` rows the duty keeps (./service.ts); nothing
 * here reads a request. Rows a tally names are drawn by name through the
 * shared renderers.
 *
 * @module
 */
import {
  createElement as h,
  Fragment,
  type JSX,
  type ReactNode,
  useEffect,
  useState,
} from 'react'
import { and, eq, ge, lt, parse, stringify } from '@yaks/query'
import { labelOf } from '@yaks/model'
import { partQuery } from '@yaks/session/parts'
import { mention, type Props, useNamed, type View } from '@yaks/inspect'
import { Head, Loading, Meter, Metrics, Rows, Section, Table } from '@yaks/ui'
import { lasted, pretty } from '@yaks/ui/relative'
import { breakdown, cell, entities, plain } from './breakdown.ts'
import {
  merged,
  ranked,
  type Rows as Tallied,
  type Spend,
  spendOf,
} from './tally.ts'
import {
  accountNames,
  after,
  covers,
  current,
  type Limit,
  limitRates,
  limitsOf,
  paceOf,
  rates,
  span,
  unpricedRates,
} from './window.ts'
import { dollars, percent, tokens } from './words.ts'
import { accountLine, nextLines, type Now } from './now-words.ts'
import { histories, historyQuery, historySpan } from './history.ts'
import { MeterHistory } from './history-view.ts'

let { Body, Cell, Heading, Row } = Table
let sum = (ns: number[]) => ns.slice(0, 4).reduce((a, b) => a + b, 0)

let waiting = (got: Props['got'][string] | undefined, what: string) =>
  got?.error
    ? h(Section.Sub, { role: 'alert' }, got.error)
    : !got?.ready
    ? h(Loading, {}, `Loading ${what}…`)
    : null

// The models a figure was built without a price for: it is missing them, not
// zero, so it says so in place of a number.
let Unpriced = ({ io, models }: { io: Props['io']; models: string[] }) => {
  useNamed(io, models)
  return h(
    Fragment,
    {},
    'unpriced: ',
    ...models.flatMap((m, i) => [i ? ', ' : '', mention(io, m)]),
  )
}

// One limit's numbers, each over what it says: used, against an even pace,
// when it resets on the reader's clock, and, for a week, what 1% is worth.
let Readings = (
  { io, limit: l, now, worth, unpriced }: {
    io: Props['io']
    limit: Limit
    now: number
    worth?: number
    unpriced?: string[]
  },
) => {
  let pace = paceOf(l, now)
  let off = Math.round(l.used) - Math.round(pace * 100)
  let points = Math.abs(off)
  let { Item, Value, Label, Note } = Metrics
  return h(
    Metrics,
    { mod: 'plain' },
    h(
      Item,
      {},
      h(Value, {}, `${Math.round(l.used)}%`),
      h(Label, {}, 'used'),
      h(Note, {}, h(Meter, { value: l.used / 100, mark: pace })),
    ),
    h(
      Item,
      {},
      h(
        Value,
        { mod: off > 0 && 'caution' },
        off
          ? `${points} point${points == 1 ? '' : 's'} ${
            off > 0 ? 'ahead' : 'behind'
          }`
          : 'even',
      ),
      h(Label, {}, 'against an even pace'),
    ),
    l.resets
      ? h(
        Item,
        {},
        h(Value, {}, `in ${lasted(Date.parse(l.resets) - now)}`),
        h(Label, {}, 'resets'),
        h(Note, {}, pretty(l.resets)),
      )
      : null,
    l.window == 10080 && (unpriced || worth)
      ? h(
        Item,
        {},
        h(
          Value,
          {},
          unpriced
            ? h(Unpriced, { io, models: unpriced })
            : dollars(1 / worth!),
        ),
        h(Label, {}, '1% at list price'),
      )
      : null,
  )
}

// The plan limits against their pace, listed by account.
let Limits = (
  { io, limits, now, worth, unpriced }: {
    io: Props['io']
    limits: Limit[]
    now: number
    worth: Map<Limit, number>
    unpriced: Map<string, string[]>
  },
) => {
  let shown = limits.filter((l) => current(l, now))
  return h(
    Section,
    {},
    h(Section.Title, {}, 'Plan limits'),
    h(
      Section.Sub,
      {},
      'Each bar is what is used; the mark is how much of its window is gone, which is what an even spend would have used by now. The week % beside each row below is an estimate of its share of its plan’s weekly limit: the week’s used % over the dollars, at list price, its requests ran up since the week began. A request paid per token uses no plan.',
    ),
    h(
      Rows,
      { as: 'ul' },
      [...new Set(shown.map((l) => l.of))].map((of) => {
        let own = shown.filter((l) => l.of == of)
        return h(
          Rows.Item,
          { key: of, as: 'li' },
          h(Rows.Main, {}, h(Rows.Name, { mod: 'wrap' }, own[0].name)),
          h(
            Rows.Detail,
            { mod: 'plain' },
            h(
              Rows,
              { as: 'ul', 'aria-label': own[0].name },
              own.map((l) =>
                h(
                  Rows.Item,
                  { key: `${l.model ?? ''} ${l.window}`, as: 'li' },
                  h(Rows.Main, {}, h('span', {}, covers(l))),
                  h(
                    Rows.Detail,
                    { mod: 'plain' },
                    h(Readings, {
                      io,
                      limit: l,
                      now,
                      worth: worth.get(l),
                      unpriced: l.model ? undefined : unpriced.get(l.of),
                    }),
                  ),
                )
              ),
            ),
          ),
        )
      }),
    ),
  )
}

// What share of each plan's weekly limit a row used, in words, from the
// dollars it billed each plan and what a dollar of that plan is worth. Shares
// of two plans don't add, so each is said apart, by its plan's name where
// more than one plan is measured.
type Share = (row: Tallied, key: string, dollars: number) => ReactNode

let shareOf = (
  io: Props['io'],
  s: Spend,
  rate: Map<string, number>,
  unpriced: Map<string, string[]>,
  names: Map<string, string>,
): Share =>
(row, key, spent) => {
  let billed = Object.entries(s.plans).map(([p, plan]) =>
    [p, plan[row]?.[key] ?? 0] as const
  )
  let rated = billed.filter(([p, n]) => n && rate.has(p))
  let named = (p: string) => rate.size > 1 ? ` ${names.get(p) ?? p}` : ''
  return rated.length
    ? rated.flatMap(([p, d], i) => [
      i ? ' · ' : '',
      unpriced.has(p)
        ? h(Unpriced, { io, models: unpriced.get(p)! })
        : percent(d * rate.get(p)!),
      named(p),
    ])
    : billed.some(([, n]) => n)
    ? 'no reading'
    : spent
    ? 'per token'
    : ''
}

// A ranking: each row's name, a bar of its share of the costliest, its
// dollars and what else the caller says about it.
let Ranking = (
  {
    title,
    sub,
    row,
    rows,
    at,
    name,
    more,
    heads,
    share,
    named = 'name',
    paid = (_, n) => dollars(n),
  }: {
    title: string
    sub: string
    /** which of a tally's rows these are, for `share` */
    row?: Tallied
    rows: [string, number[]][]
    at: number
    name: (key: string) => ReactNode
    more: (ns: number[], key: string) => ReactNode[]
    heads: string[]
    share?: Share
    /** how its names' column runs: `whole` where they are short */
    named?: 'name' | 'whole'
    /** what a row's dollars say (default: the dollars) */
    paid?: (key: string, n: number) => ReactNode
  },
) => {
  let most = rows[0]?.[1][at] || 1
  let shared = share ? ['num'] : []
  return h(
    Section,
    {},
    h(Section.Title, {}, title, ' ', h(Section.Count, {}, String(rows.length))),
    h(Section.Sub, {}, sub),
    h(
      Table,
      { cols: [named, null, 'num', ...shared, ...heads.map(() => 'num')] },
      h(
        Table.Head,
        {},
        h(
          Row,
          {},
          h(Heading, {}, ''),
          h(Heading, {}, ''),
          h(Heading, { mod: ['num', 'desc'] }, 'dollars'),
          share ? h(Heading, { mod: 'num' }, 'week %') : null,
          ...heads.map((k) => h(Heading, { key: k, mod: 'num' }, k)),
        ),
      ),
      h(
        Body,
        {},
        rows.map(([k, ns]) =>
          h(
            Row,
            { key: k },
            h(Cell, {}, name(k)),
            h(Cell, {}, h(Meter, { value: ns[at] / most, width: 10 })),
            h(Cell, { mod: 'num' }, paid(k, ns[at])),
            share && row
              ? h(Cell, { mod: 'num' }, share(row, k, ns[at]))
              : null,
            ...more(ns, k).map((s, i) => h(Cell, { key: i, mod: 'num' }, s)),
          )
        ),
      ),
    ),
  )
}

// What each account ran up, beside its share of its own plan's week and the
// week before; what billed no plan is the last row, paid by the token.
let Accounts = (
  { io, s, before, rate, unpriced, names }: {
    io: Props['io']
    s: Spend
    before: Spend
    rate: Map<string, number>
    unpriced: Map<string, string[]>
    names: Map<string, string>
  },
) => {
  let rows: Record<string, number[]> = {}
  for (let [k, p] of Object.entries(s.plans)) rows[k] = [p.dollars]
  for (let k of Object.keys(before.plans)) rows[k] ??= [0]
  let billed = Object.values(rows).reduce((n, [d]) => n + d, 0)
  if (s.dollars - billed > 0.005) rows[''] = [s.dollars - billed]
  let was = (k: string) =>
    k ? before.plans[k]?.dollars ?? 0 : before.dollars -
      Object.values(before.plans).reduce((n, p) => n + p.dollars, 0)
  return h(Ranking, {
    title: 'Accounts',
    named: 'whole',
    sub:
      'What each account’s requests ran up at list price, and their share of that account’s own weekly limit. A request paid by the token bills no account.',
    rows: ranked(rows, 0),
    at: 0,
    name: (k) => h('span', {}, k ? names.get(k) ?? k : 'paid by the token'),
    more: (ns, k) => [
      !k
        ? ''
        : unpriced.has(k)
        ? h(Unpriced, { io, models: unpriced.get(k)! })
        : rate.has(k)
        ? percent(ns[0] * rate.get(k)!)
        : 'no reading',
      dollars(was(k)),
    ],
    heads: ['week %', 'week before'],
  })
}

// A part's name, linked to the entries it is made of that were written in
// the span the tally covers, where a query names them.
let part = (io: Props['io'], [from, to]: [string, string]) => (k: string) => {
  let q = partQuery(k)
  return q
    ? h('a', {
      href: io.find(
        stringify(
          and(
            q,
            ...(from == to
              ? [eq('created.at', from)]
              : [ge('created.at', from), lt('created.at', after(to))]),
          ),
        ),
      ),
    }, k)
    : h('span', {}, k)
}

/** A tally of the days from one to another, ranked as `spend_show` says it
 * ({@link breakdown}), beside an earlier one to read it against. */
let Breakdown = (
  { io, s, span, before, share }: {
    io: Props['io']
    s: Spend
    span: [string, string]
    before?: Spend
    share?: Share
  },
) => {
  let rankings = breakdown(s)
  useNamed(io, entities(rankings))
  let named = (k: string) => k ? mention(io, k) : h('span', {}, 'none')
  let parts = part(io, span)
  return h(
    Fragment,
    {},
    ...rankings.map((r) => {
      let was = r.row == 'parts' ? before : undefined
      let cells = new Map(r.rows.map((x) => [x.key, x.cells]))
      return h(Ranking, {
        key: r.row,
        title: r.title,
        sub: r.sub,
        row: r.row,
        named: ['parts', 'harnesses', 'models'].includes(r.row)
          ? 'whole'
          : 'name',
        share,
        rows: r.rows.map((x): [string, number[]] => [x.key, [x.dollars]]),
        at: 0,
        name: r.row == 'parts' ? parts : (k) => {
          let said = plain(r.row, k)
          return said == null ? named(k) : h('span', {}, said)
        },
        more: (_, k) => [
          ...cells.get(k)!.map((n, i) => cell(r.heads[i][1], n)),
          ...was ? [dollars(was.parts[k]?.[4] ?? 0)] : [],
        ],
        heads: [...r.heads.map(([n]) => n), ...was ? ['week before'] : []],
        ...r.row == 'models'
          ? {
            paid: (k: string, n: number) =>
              s.unpriced.includes(k)
                ? h(Unpriced, { io, models: [k] })
                : dollars(n),
          }
          : {},
      })
    }),
  )
}

let facts = (s: Spend) => [
  dollars(s.dollars),
  `${s.requests.toLocaleString('en-US')} requests`,
  `${tokens(sum(s.tokens))} tokens`,
]

/** Every account as it stands and where the router sends work next. */
export let AccountsNow = ({ now }: { now: Now }): JSX.Element =>
  h(
    Section,
    {},
    h(Section.Title, {}, 'Accounts now'),
    ...[
      ...now.accounts.map((a) => accountLine(a, Date.parse(now.at))),
      ...nextLines(now),
    ].map((said) => h(Section.Sub, { key: said }, said)),
  )

// Every account now and where the router sends work next, asked again each
// minute while the page is open.
let Accountable = () => {
  let [now, setNow] = useState<Now | null>()
  let [error, setError] = useState<string>()
  useEffect(() => {
    let abort = new AbortController()
    let ask = () =>
      fetch('/spend/now', { signal: abort.signal }).then(async (r) => {
        if (!r.ok) throw new Error(`The accounts now: ${r.status}`)
        setNow(await r.json())
        setError(undefined)
      }).catch((e) => {
        if (!abort.signal.aborted) setError(String(e))
      })
    ask()
    let timer = setInterval(ask, 60_000)
    return () => {
      clearInterval(timer)
      abort.abort()
    }
  }, [])
  if (now === null) return null
  return h(
    Fragment,
    {},
    error ? h(Section.Sub, { role: 'alert' }, error) : null,
    now
      ? h(AccountsNow, { now })
      : error
      ? null
      : h(Loading, {}, 'Loading the accounts…'),
  )
}

/** The page: the limits, then the span the Claude week covers, beside the
 * week before. */
export let Page = ({ io, got }: Props): JSX.Element => {
  let now = Date.now()
  let providers = new Map(
    (got.providers?.rows ?? []).map((b) => [
      b.entity.eid,
      String((b.provider as { name?: unknown }).name ?? ''),
    ]),
  )
  let names = new Map([
    ...(got.models?.rows ?? []).map((b): [string, string] => [
      b.entity.eid,
      labelOf(b.model as { name?: unknown; label?: unknown }),
    ]),
    ...providers,
    ...accountNames(got.accounts?.rows ?? [], providers),
  ])
  let limits = limitsOf(got.limits?.rows ?? [], names)
  let days = (got.days?.rows ?? []).map(spendOf).filter((s): s is Spend => !!s)
  let [from, to] = span(limits, now)
  let within = (a: string, b: string) =>
    days.filter((d) => d.day >= a && d.day <= b)
  let week = merged(within(from, to))
  let before = merged(within(after(from, -7), after(from, -1)))
  let rate = rates(limits, days, now)
  let worth = limitRates(limits, days, now)
  let unpriced = unpricedRates(limits, days, now)
  return h(
    'article',
    {},
    h(
      Head,
      {},
      h(Head.Title, {}, 'Where the tokens went'),
      h(
        Head.Sub,
        {},
        `${from} to ${to} (UTC): ${
          limits.length ? 'this Claude plan week so far' : 'the last seven days'
        }, beside the week before. Tallied from every model request.`,
      ),
      h(
        Head.Facts,
        {},
        ...facts(week),
        `the week before ${dollars(before.dollars)}`,
      ),
    ),
    waiting(got.limits, 'the plan limits') ??
      (limits.length ? h(Limits, { io, limits, now, worth, unpriced }) : null),
    // A host whose models are all paid by the token keeps no accounts.
    got.accounts?.rows?.length ? h(Accountable) : null,
    waiting(got.history, 'the plan history') ??
      waiting(got.days, 'the tallies') ??
      (limits.length
        ? h(MeterHistory, {
          history: histories(
            got.history?.rows ?? [],
            got.limits?.rows ?? [],
            days,
            names,
            historySpan(now),
          ),
        })
        : null),
    waiting(got.days, 'the tallies') ??
      (Object.keys(week.plans).length
        ? h(Accounts, { io, s: week, before, rate, unpriced, names })
        : null),
    waiting(got.days, 'the tallies') ??
      h(Breakdown, {
        io,
        s: week,
        span: [from, to],
        before,
        share: rate.size ? shareOf(io, week, rate, unpriced, names) : undefined,
      }),
  )
}

/** A day's page: its tally. */
export let DayPage = ({ e, io }: Props): JSX.Element => {
  let s = spendOf(e)
  return h(
    'article',
    {},
    h(
      Head,
      {},
      h(Head.Title, {}, `Where the tokens went on ${s?.day ?? ''}`),
      h(Head.Sub, {}, 'One UTC day, tallied from its model requests.'),
      s ? h(Head.Facts, {}, ...facts(s)) : null,
    ),
    s ? h(Breakdown, { io, s, span: [s.day, s.day] }) : null,
  )
}

/** The views this package draws in the browsing app. */
export let inspectViews: View[] = [
  {
    view: 'Spend.Page',
    match: true,
    asks: () => ({
      days: '.spend * .order=-spend.day .limit=21',
      limits: '.rate_limit *',
      history: historyQuery(
        historySpan(Date.now()).start,
        Date.now() + 86_400_000,
      ),
      providers: '.provider *',
      accounts: '.account *',
      models: '.model *',
    }),
    Render: Page,
  },
  { view: 'Full', match: parse('.spend'), Render: DayPage },
]
