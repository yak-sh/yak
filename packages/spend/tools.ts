/**
 * The tools: `spend_show` reports a span of days from their tallies,
 * `spend_tally` tallies days again from the requests the graph holds, and
 * `spend_backfill` measures past requests (@yaks/session, @yaks/spawn
 * `recounted`) first. `shared` reads each topic's share of
 * the week against what its sessions used (./use.ts).
 *
 * @module
 */
import type { Bundle, Eid, Graph } from '@yaks/graph'
import { line, sub } from '@yaks/query'
import { argsOf } from '@yaks/graph/call'
import { Refused } from '@yaks/graph/errors'
import type { Runs } from '@yaks/graph/tools'
import { human } from '@yaks/id'
import { shares } from '@yaks/topic/share'
import { planned } from './now.ts'
import { accountLine, nextLines } from './now-words.ts'
import { recompute } from './counting.ts'
import { known, lineage, sessionRequests } from './day.ts'
import { breakdown, cell, type Ranking } from './breakdown.ts'
import {
  done,
  empty,
  merged,
  ranked,
  type Spend,
  spendOf,
  tally,
} from './tally.ts'
import { type Line, said, type Use, uses } from './use.ts'
import {
  accountNames,
  after,
  covers,
  current,
  dayOf,
  type Limit,
  limitsOf,
  midnight,
  mondayOf,
  paceOf,
  rates,
  span,
  weekOf,
} from './window.ts'
import { dollars, label, percent, tokens } from './words.ts'
import {
  histories,
  historyNote,
  historyQuery,
  historySpan,
  observed,
  pointOf,
  spendIn,
  stamp,
} from './history.ts'

export type { Billed, Use } from './use.ts'

let answer = (call: Bundle, body: string): Bundle[] => [{
  entity: { eid: '$said' },
  content: { body },
  output: { source: call.entity.eid },
}]

// A day the door already read (`format: date`), or none.
let dayArg = (v: unknown): string | undefined => v ? String(v) : undefined

// The tally of a span of days, and the plan limits beside it.
export let read = async (
  g: Graph,
  since?: string,
  until?: string,
  now: number = Date.now(),
): Promise<
  {
    spend: Spend
    limits: Limit[]
    rate: Map<Eid, number>
    accounts: Map<Eid, string>
    from: string
    to: string
  }
> => {
  let { limits, accounts } = await plans(g)
  let [from, to] = span(limits, now, since, until)
  // A week's rates are read from the days its week began, which can be
  // before the span.
  let all = await tallies(g, after(from, -7), to)
  let days = all.filter((d) => d.day >= from)
  return {
    spend: merged(days),
    limits,
    rate: rates(limits, all, now),
    accounts,
    from,
    to,
  }
}

// The plan limits, and what each account is called.
let plans = async (g: Graph) => {
  let providers = await names(g, 'provider')
  let accounts = accountNames(await g.read('.account *'), providers)
  let limits = limitsOf(
    await g.read('.rate_limit *'),
    new Map([...await names(g, 'model'), ...providers, ...accounts]),
  )
  return { limits, accounts }
}

// The tallies of the days from one to another, in order.
let tallies = async (g: Graph, from: string, to: string): Promise<Spend[]> =>
  (await g.read(
    line`.spend .spend.day>=${from} .spend.day<=${to} *`,
  )).map(spendOf).filter((s): s is Spend => !!s)
    .sort((a, b) => a.day < b.day ? -1 : 1)

/** Each topic's share of the week against what its sessions, and every
 * session they started, used of each plan's running week: a topic before the
 * topics below it, then the work no share covers ({@link uses}). Read from
 * the tallies at `now`; where no topic has a share, nothing is read. */
export let shared = async (
  g: Graph,
  now: number = Date.now(),
): Promise<Use[]> => {
  let given = await shares(g)
  if (!given.share.size) return []
  let { limits } = await plans(g)
  let from = limits.flatMap((l) => weekOf(l, now) ?? []).sort()[0]
  let days = from ? await tallies(g, from, dayOf(now)) : []
  let sessions = days.flatMap((d) =>
    Object.values(d.plans).flatMap((p) => Object.keys(p.sessions))
  )
  let rows = await lineage(g, sessions, ['session'])
  let ref = (b: Bundle, comp: string, prop: string): Eid | undefined => {
    let v = (b[comp] as Record<string, unknown> | undefined)?.[prop]
    return v ? String(v) : undefined
  }
  let lines = new Map<Eid, Line>(
    [...rows].map(([eid, b]) => [eid, {
      topic: ref(b, 'session', 'topic'),
      parent: ref(b, 'spawned', 'parent'),
    }]),
  )
  return uses({ shares: given, lines, limits, days, now })
}

// Each row of a kind, by eid, named.
let names = async (g: Graph, comp: string): Promise<Map<Eid, string>> =>
  new Map(
    (await g.read(line`.${comp} *`)).map((b) => [
      b.entity.eid,
      String((b[comp] as { name?: unknown }).name ?? b.entity.eid),
    ]),
  )

// The rows a report names, read once.
let named = async (g: Graph, eids: Eid[]) => {
  let id = human(g.vocab)
  let rows = await g.get([...new Set(eids)])
  return new Map(
    rows.filter((r) => r).map((r) => [r!.entity.eid, label(r!, id(r!))]),
  )
}

/** The cost per completed task in each UTC week (Monday to Sunday) from the
 * one `since` falls in to `until`'s: the dollars every tally to `until`
 * charged the tasks completed that week, over those of them charged any, as
 * cash and as usage at list price, never one total. Decisions are not counted.
 * The charge is the tally's `tasks` split, an estimate. */
export let perTask = async (
  g: Graph,
  since: string,
  until: string,
): Promise<string> => {
  let from = mondayOf(since)
  let days = (await g.read(line`.spend .spend.day<=${until} *`))
    .map(spendOf).filter((s): s is Spend => !!s)
  let finished = (await g.read(
    line`.task !decision .completed .completed.at>=${
      midnight(from)
    } .completed.at<${midnight(after(until))} .fields=completed.at`,
  )).map((b): [Eid, string] => [
    b.entity.eid,
    mondayOf(dayOf(String((b.completed as { at: string }).at))),
  ])
  let each = (n: number, of: number) => dollars(of ? n / of : 0)
  return [
    'Cost per completed task (the tasks split, an estimate: each session ' +
    'divided evenly across the tasks it worked on; a task charged nothing ' +
    'is left out of the divisor):',
    ...done(merged(days), finished).map((w) => {
      let paid = w.tasks - w.unpaid
      return `  week of ${w.week}${
        after(w.week, 6) > until ? ` (to ${until})` : ''
      }: ${each(w.cash, paid)} cash and ${
        each(w.usage, paid)
      } usage at list price a task, over ${paid} of ${w.tasks} completed (${w.unpaid} charged nothing); in all ${
        dollars(w.cash)
      } cash, ${dollars(w.usage)} usage`
    }),
  ].join('\n')
}

// The history reads the same daily tallies as the page, never the requests.
let historyReport = async (
  g: Graph,
  now: number,
  since?: string,
  until?: string,
): Promise<string> => {
  let span = historySpan(now, since, until)
  if (span.start > span.end) return 'No hours in the requested span.'
  let q = historyQuery(span.start, span.end)
  let readings: Bundle[] = []
  let last: Eid | undefined
  for (;;) {
    let page = await g.read(
      line`${sub(q)} .order=entity.eid .limit=2000${
        sub(last ? line` .after=${last}` : line``)
      }`,
    )
    readings.push(...page)
    if (page.length < 2000) break
    last = page.at(-1)!.entity.eid
  }
  let [limits, days, providers] = await Promise.all([
    g.read('.rate_limit .fields=rate_limit'),
    tallies(g, dayOf(span.start), dayOf(span.end)),
    names(g, 'provider'),
  ])
  let accounts = accountNames(
    await g.read('.account .fields=account'),
    providers,
  )
  let history = histories(readings, limits, days, accounts, span)
  if (!history.length) {
    return 'No weekly plan-meter readings in the requested span.'
  }
  return [
    `Weekly plan history · ${stamp(span.start)} to ${stamp(span.end)} UTC`,
    historyNote,
    ...history.flatMap(({ name, hours }) => [
      '',
      name,
      'UTC hour          Meter used  Tallied spend',
      ...observed(hours).map((h) =>
        `${stamp(h.at)}  ${pointOf(h).padStart(10)}  ${spendIn(h)}`
      ),
    ]),
  ].join('\n')
}

/** A span's report, as text. */
export let report = async (
  g: Graph,
  o: {
    since?: string
    until?: string
    top?: number
    now?: number
    plans?: boolean
    done?: boolean
    history?: boolean
  } = {},
): Promise<string> => {
  if (o.done) {
    let { limits } = await plans(g)
    let [from, to] = span(limits, o.now ?? Date.now(), o.since, o.until)
    return perTask(g, from, to)
  }
  if (o.history && !o.plans) {
    return historyReport(g, o.now ?? Date.now(), o.since, o.until)
  }
  let { spend: s, limits, rate, accounts, from, to } = await read(
    g,
    o.since,
    o.until,
    o.now,
  )
  let now = o.now ?? Date.now()
  let paced = limits.filter((l) => current(l, now)).map((l) => {
    let pace = paceOf(l, now)
    return `${l.name} ${covers(l)}: ${Math.round(l.used)}% used, ${
      Math.round(pace * 100)
    }% of it gone${
      l.resets ? `, resets ${l.resets.slice(0, 16).replace('T', ' ')} UTC` : ''
    }`
  })
  if (o.plans) {
    let n = await planned(g, now)
    return [
      ...paced.length ? paced : ['No plan limit has been read.'],
      ...n
        ? ['', ...n.accounts.map((a) => accountLine(a, now)), ...nextLines(n)]
        : [],
    ].join('\n')
  }
  let given = await shared(g, now)
  let rankings = breakdown(s, { top: o.top ?? 10 })
  let name = await named(
    g,
    rankings.filter((r) => r.row != 'parts')
      .flatMap((r) => r.rows.map((x) => x.key))
      .concat(given.flatMap((u) => u.topic ?? [])),
  )
  return [
    `${from} to ${to}: ${totals(s)}`,
    ...paced,
    ...given.length
      ? [
        '',
        "Shares of each plan's week (a topic's sessions and all they started):",
        ...given.map((u) =>
          `${'  '.repeat(u.depth + 1)}${
            said(u, name.get(u.topic ?? '') ?? u.topic)
          }`
        ),
      ]
      : [],
    ...Object.keys(s.plans).length
      ? [
        '',
        'Accounts:',
        ...ranked(
          Object.fromEntries(
            Object.entries(s.plans).map(([k, p]) => [k, [p.dollars]]),
          ),
          0,
        ).map(([k, [d]]) =>
          `  ${dollars(d).padStart(10)}  ${
            (rate.has(k) ? percent(d * rate.get(k)!) : 'no reading')
              .padStart(7)
          }  ${accounts.get(k) ?? k}`
        ),
      ]
      : [],
    ...rankings.flatMap((r) => ['', ...written(r, name)]),
  ].join('\n')
}

let sum = (ns: number[]) => ns.slice(0, 4).reduce((a, b) => a + b, 0)

// A tally's totals in a line.
let totals = (s: Spend) =>
  `${dollars(s.dollars)}, ${s.requests} requests, ${
    tokens(sum(s.tokens))
  } tokens (${tokens(s.tokens[0])} read from cache, ${
    tokens(s.tokens[1])
  } written to it, ${tokens(s.tokens[2])} fresh, ${
    tokens(s.tokens[3])
  } generated)`

// A ranking as text: a heading naming its columns, then a row a line.
let written = (r: Ranking, name: Map<string, string>): string[] => [
  `${r.title} (dollars, ${r.heads.map(([n]) => n).join(', ')}):`,
  ...r.rows.map((x) =>
    `  ${
      [
        dollars(x.dollars).padStart(9),
        ...x.cells.map((n, i) => cell(r.heads[i][1], n).padStart(6)),
      ].join(' ')
    }  ${name.get(x.key) ?? (x.key || 'none')}`
  ),
]

/** A request as {@link session} reads it. */
export type Asked = {
  eid: Eid
  at: string
  model: Eid
  account?: Eid
  /** [read, written, fresh, generated] */
  tokens: number[]
  dollars: number
}

/** One session's requests in order, each with its time, model, account,
 * tokens as paid and dollars, and the session's tally of them: what the Spend
 * page's tally says of it, from the same {@link tally}. */
export let session = async (
  g: Graph,
  eid: Eid,
): Promise<{ spend: Spend; requests: Asked[] }> => {
  let at = (b: Bundle) => String((b.created as { at?: string })?.at ?? '')
  let day = (b: Bundle) => dayOf(Date.parse(at(b)))
  let seq = (b: Bundle) => Number((b.entry as { seq?: number })?.seq ?? 0)
  let rows = (await sessionRequests(g, eid)).sort((a, b) => seq(a) - seq(b))
  if (!rows.length) return { spend: empty(''), requests: [] }
  let k = await known(g, day(rows[0]), rows)
  let requests = rows.map((b): Asked => {
    let one = tally(day(b), [b], k)
    return {
      eid: b.entity.eid,
      at: at(b),
      model: Object.keys(one.models)[0] ?? '',
      account: k.plans?.get(b.entity.eid),
      tokens: one.tokens,
      dollars: one.dollars,
    }
  })
  return { spend: tally(day(rows[0]), rows, k), requests }
}

/** One session's report, as text: its totals, its parts and models, then
 * its requests in order; past `top` requests, the costliest `top` of them. */
export let sessionReport = async (
  g: Graph,
  eid: Eid,
  top = 100,
): Promise<string> => {
  let { spend: s, requests } = await session(g, eid)
  if (!requests.length) {
    return `${(await named(g, [eid])).get(eid) ?? eid}: no requests`
  }
  let { accounts } = await plans(g)
  let rankings = breakdown(s, { only: ['parts', 'models'] })
  let name = await named(g, [eid, ...requests.map((r) => r.model)])
  let kept = new Set(
    [...requests].sort((a, b) => b.dollars - a.dollars).slice(0, top),
  )
  return [
    `${name.get(eid) ?? eid}: ${totals(s)}`,
    ...rankings.flatMap((r) => ['', ...written(r, name)]),
    '',
    `Requests (UTC, dollars, read, written, fresh, generated, model, account)${
      kept.size < requests.length
        ? `, the costliest ${kept.size} of ${requests.length}`
        : ''
    }:`,
    ...requests.filter((r) => kept.has(r)).map((r) =>
      `  ${r.at.slice(5, 19).replace('T', ' ')} ${
        [
          dollars(r.dollars).padStart(7),
          ...r.tokens.map((n) => tokens(n).padStart(6)),
        ].join(' ')
      }  ${name.get(r.model) ?? r.model}  ${
        r.account ? accounts.get(r.account) ?? r.account : 'by the token'
      }`
    ),
  ].join('\n')
}

/** Read in each transcript written since `since` that the graph has not
 * read to its end, measure what was written since then again, then tally
 * each day. What `person` typed is signed with them. */
export let backfill = async (
  g: Graph,
  since: string,
  now: number = Date.now(),
  person?: Eid,
): Promise<string> => {
  let session = await import('@yaks/session/service')
  let spawn = await import('@yaks/spawn')
  let read = await session.recounted(g, since, { person, now })
  let runs = await spawn.recounted(g, since)
  return `measured ${read} requests from transcripts and the graph's ` +
    `sessions and ${runs} from managed runs; ${await tallied(g, since, now)}`
}

/** Tally each day from `since` to today again from the requests the graph
 * holds, measuring nothing: what a changed price or plan needs to show
 * before the duty's next pass. Says what it tallied. */
export let tallied = async (
  g: Graph,
  since: string,
  now: number = Date.now(),
): Promise<string> => {
  let days: Spend[] = []
  for (let d = since; d <= dayOf(now); d = after(d)) {
    days.push(await recompute(g, d))
  }
  let all = merged(days)
  return `tallied ${days.length} days from ${since}: ${all.requests} ` +
    `requests, ${dollars(all.dollars)}`
}

/** The tools this package runs; a transcript read in is signed with the
 * config's `person`. */
export let runs = (host?: { config?: { person?: string } }): Runs => ({
  spend_show: async (call, graph) => {
    let a = argsOf(call)
    let top = a.top == null ? undefined : Number(a.top)
    if (a.session) {
      let said = String(a.session)
      let eid = (await graph.address([said])).get(said) ?? said
      return answer(call, await sessionReport(graph, eid, top))
    }
    return answer(
      call,
      await report(graph, {
        since: dayArg(a.since),
        until: dayArg(a.until),
        top,
        plans: a.plans === true,
        history: a.history === true,
        done: a.done === true,
      }),
    )
  },
  spend_tally: async (call, graph) =>
    answer(
      call,
      await tallied(graph, dayArg(argsOf(call).since) ?? dayOf(Date.now())),
    ),
  spend_backfill: async (call, graph) => {
    let since = dayArg(argsOf(call).since)
    if (!since) throw new Refused('say since, the first UTC day to measure')
    let said = host?.config?.person
    let person = said && ((await graph.address([said])).get(said) ?? said)
    return answer(
      call,
      await backfill(graph, since, Date.now(), person || undefined),
    )
  },
})
