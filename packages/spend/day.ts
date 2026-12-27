import { env } from '@yaks/process/env'
/**
 * What a day's tally reads from the graph (./counting.ts counts it): the
 * requests whose entries were written that UTC day (an imported entry is
 * dated when its line was written), the prices, the sessions' fixed parts,
 * and the tasks each session worked on: the ones it claims, or commented on,
 * filed or finished from that day to the next. A subagent writes as the
 * session that started it, so its tasks are the ones its brief names, else
 * that session's.
 *
 * @module
 */
import type { Bundle, Comp, Eid, Graph } from '@yaks/graph'
import { type Built, line, sub } from '@yaks/query'
import { idsIn, parse } from '@yaks/id'
import {
  accountEid,
  accountHome,
  listPrice,
  type Price,
  type Runner,
} from '@yaks/model'
import { absolute } from '@yaks/file/local'
import { secretEids } from '@yaks/secrets/sealed'
import { after, midnight } from './window.ts'
import type { Known } from './tally.ts'
import { NATIVE } from './words.ts'

let PAGE = 2000
let comp = (b: Bundle | undefined, name: string) => (b?.[name] ?? {}) as Comp
let str = (v: unknown) => v == null ? '' : String(v)

/** Which CLI's plan each provider that serves models bills against, read
 * from the provider rows: a row's `plan` names the provider whose plan it
 * spends, else it spends its own, and that plan bills where its provider is
 * `claude` or `codex`, the CLIs with subscriptions. OpenAI's API spends the
 * ChatGPT sign-in's, which is Codex's, unless an API key pays for it by the
 * token (the harness takes a key first). Any other provider bills no plan. */
export let plansOf = (providers: Bundle[], key = false): Map<Eid, Runner> => {
  let names = new Map(
    providers.map((b) => [b.entity.eid, str(comp(b, 'provider').name)]),
  )
  return new Map(providers.flatMap((b): [Eid, Runner][] => {
    let { name, plan } = comp(b, 'provider')
    if (key && name == 'openai') return []
    let runner = names.get(str(plan) || b.entity.eid)
    return runner == 'claude' || runner == 'codex'
      ? [[b.entity.eid, runner]]
      : []
  }))
}

// What the account whose directory holds a file has in `homes`.
let within = (homes: Map<string, Eid>, path = ''): Eid | undefined =>
  [...homes].find(([dir]) => path.startsWith(`${dir}/`))?.[1]

// The provider a request's session had asked for by then.
let askedOf = (asked: Map<Eid, [number, Eid][]>, b: Bundle) => {
  let { session, seq } = comp(b, 'entry')
  return asked.get(str(session))?.findLast(([at]) => at <= Number(seq))?.[1]
}

/**
 * The harness a request ran in. The native harness writes its requests into
 * the graph itself; every other one's are read from what a CLI wrote, so they
 * wear the line they came from. That file is in the home of an account, whose
 * provider in `homes` is the CLI's, else it is a managed run's output, by the
 * CLI of the provider its session asked for. `clis` says which CLI each
 * provider's row speaks. One that neither names is `''`.
 *
 * ```ts
 * import { harnessOf } from './day.ts'
 * import { equal } from '@yaks/testing'
 *
 * let ran = harnessOf(
 *   new Map([['c', 'claude'], ['x', 'codex']]),
 *   new Map([['f', '/u/.claude-work/projects/p/s.jsonl'], ['o', '/u/runs/s.out']]),
 *   new Map([['/u/.claude-work', 'c']]),
 *   new Map([['s', [[1, 'x']] as [number, string][]]]),
 * )
 * let from = (file: string, session = 's') =>
 *   ran({ entity: { eid: 'r' }, lines: { file }, entry: { session, seq: 2 } })
 * equal([from('f'), from('o'), from('o', 'other')], ['claude', 'codex', ''])
 * equal(ran({ entity: { eid: 'r' }, using: { provider: 'c' } }), 'yaks')
 * ```
 */
export let harnessOf = (
  clis: Map<Eid, string> = new Map(),
  paths: Map<Eid, string> = new Map(),
  homes: Map<string, Eid> = new Map(),
  asked: Map<Eid, [number, Eid][]> = new Map(),
) =>
(b: Bundle): string => {
  if (!b.lines) return NATIVE
  let at = within(homes, paths.get(str(comp(b, 'lines').file))) ??
    askedOf(asked, b)
  return clis.get(at ?? '') ?? ''
}

/**
 * The account whose plan a request billed against: the account its
 * transcript is in, which `paths` says where each file of this computer is
 * and `homes` where each account keeps its own; else, for one the native
 * harness sent, the account its `using` names, which the step signed in
 * with, else the account the CLI of its `using` provider signs in with
 * here. A managed run's transcript is its command's output, kept in no
 * account's home, so its requests bill the account of the provider its
 * session asked for: of the session's requests in `asked`, each the entry
 * that asked and the provider, the last at or before this one. A request
 * that billed no plan was paid by the token.
 *
 * ```ts
 * import { planOf, plansOf } from './day.ts'
 * import { home } from '@yaks/session/files'
 * import { accountEid } from '@yaks/model'
 * import { identityEid } from '@yaks/graph/identity'
 * import { equal } from '@yaks/testing'
 *
 * let p = (name: string) => identityEid('provider', [name])
 * let row = (name: string, plan?: string) =>
 *   ({ entity: { eid: p(name) }, provider: { name, ...plan ? { plan: p(plan) } : {} } })
 * let rows = [row('claude'), row('codex'), row('openai', 'codex'), row('openrouter')]
 * let plans = (key = false) => plansOf(rows, key)
 * let paths = new Map([['f', '/u/.claude-work/projects/p/s.jsonl']])
 * let homes = new Map([['/u/.claude-work', 'w']])
 * let plan = planOf(plans(), paths, homes)
 * let r = { entity: { eid: 'r' } }
 * equal(plan({ ...r, lines: { file: 'f', start: 3 } }), 'w')
 * equal(plan({ ...r, using: { provider: p('openai') } }), accountEid(home('codex')!))
 * equal(planOf(plans(true))({ ...r, using: { provider: p('openai') } }), undefined)
 * equal(plan({ ...r, using: { provider: p('openrouter') } }), undefined)
 * equal(plan({ ...r, using: { provider: p('claude'), account: 'j' } }), 'j')
 *
 * let asked = new Map([['s', [[1, p('claude')], [9, p('openrouter')]] as [number, string][]]])
 * let run = planOf(plans(), new Map([['o', '/u/.tasks/processes/s.out']]), homes, asked)
 * let sent = (seq: number) => ({ ...r, lines: { file: 'o' }, entry: { session: 's', seq } })
 * equal([run(sent(4)), run(sent(12))], [accountEid(home('claude')!), undefined])
 * ```
 */
export let planOf = (
  plans: Map<Eid, Runner>,
  paths: Map<Eid, string> = new Map(),
  homes: Map<string, Eid> = new Map(),
  asked: Map<Eid, [number, Eid][]> = new Map(),
) => {
  let accounts = new Map(
    [...plans].map(([provider, runner]) => {
      let dir = accountHome(runner, env.get)
      return [provider, dir && accountEid(dir)]
    }),
  )
  let signed = (provider?: Eid) => accounts.get(provider ?? '') || undefined
  return (b: Bundle): Eid | undefined => {
    let { account, provider } = comp(b, 'using')
    if (account) return str(account)
    if (provider) return signed(str(provider))
    return within(homes, paths.get(str(comp(b, 'lines').file))) ??
      signed(askedOf(asked, b))
  }
}

// The provider each of these sessions asked for, at each entry that asked: a
// managed run's requests (@yaks/spawn), in the order they were made.
let requested = async (
  g: Graph,
  sessions: Eid[],
): Promise<Map<Eid, [number, Eid][]>> => {
  let out = new Map<Eid, [number, Eid][]>()
  for (let i = 0; i < sessions.length; i += 200) {
    let rows = await g.rows(
      line`.using${
        sub(g.vocab.comp('lines') ? line` !lines` : line``)
      } !ask .entry.session=${
        sessions.slice(i, i + 200)
      } .order=entry.seq .fields=entry.session,entry.seq,using.provider`,
    ) as Record<string, unknown>[]
    for (let r of rows) {
      let provider = str(r['using.provider'])
      if (!provider) continue
      let s = str(r['entry.session'])
      let at = out.get(s) ?? out.set(s, []).get(s)!
      at.push([Number(r['entry.seq']), provider])
    }
  }
  return out
}

// Where each transcript the rows were read from is on this computer's disks.
let located = async (g: Graph, rows: Bundle[]): Promise<Map<Eid, string>> => {
  let files = [
    ...new Set(rows.map((b) => str(comp(b, 'lines').file)).filter(Boolean)),
  ]
  let found = await Promise.all(
    (files.length ? await g.get(files, ['file']) : []).map(async (f) =>
      [f.entity.eid, await absolute(g, f)] as const
    ),
  )
  return new Map(found.flatMap(([eid, path]) => path ? [[eid, path]] : []))
}

// Every row a query finds, a page at a time.
let every = async (
  g: Graph,
  q: Built,
  what: Built = line`*`,
): Promise<Bundle[]> => {
  let out: Bundle[] = []
  let last: Eid | undefined
  for (;;) {
    let page = await g.read(
      line`${sub(q)} .order=entity.eid .limit=${PAGE}${
        sub(last ? line` .after=${last}` : line``)
      } ${sub(what)}`,
    )
    out.push(...page)
    if (page.length < PAGE) return out
    last = page.at(-1)!.entity.eid
  }
}

/** The row of each of these sessions and of every session above it by
 * `spawned.parent`, however long its line, with `spawned` and these
 * components. */
export let lineage = async (
  g: Graph,
  sessions: Eid[],
  comps: string[],
): Promise<Map<Eid, Bundle>> => {
  let rows = new Map<Eid, Bundle>()
  for (let ask = [...new Set(sessions)]; ask.length;) {
    let got = await g.get(ask, ['spawned', ...comps])
    ask = []
    for (let r of got) {
      if (!r || rows.has(r.entity.eid)) continue
      rows.set(r.entity.eid, r)
      ask.push(str(comp(r, 'spawned').parent))
    }
    ask = [...new Set(ask)].filter((s) => s && !rows.has(s))
  }
  return rows
}

// Each session's root: the session that started it, and that one's, up.
let roots = async (g: Graph, sessions: Eid[]) => {
  let parent = new Map<Eid, Eid>()
  let fixed = new Map<Eid, Record<string, number>>()
  for (let [eid, r] of await lineage(g, sessions, ['fixed'])) {
    let parts = comp(r, 'fixed').parts as Record<string, number> | undefined
    if (parts) fixed.set(eid, parts)
    let up = str(comp(r, 'spawned').parent)
    if (up) parent.set(eid, up)
  }
  let root = (s: Eid) => {
    for (let seen = new Set<Eid>(); parent.has(s) && !seen.has(s);) {
      seen.add(s)
      s = parent.get(s)!
    }
    return s
  }
  return { root, parent, fixed }
}

// The tasks a subagent was started on: those its brief, the first thing its
// transcript says, names. Its writes are its parent's, so they cannot say. An
// id is its number, whatever its letter, and it names a task when the entity
// carrying that number is one; a number nothing carries names nothing.
let briefed = async (
  g: Graph,
  subagents: Eid[],
): Promise<Map<Eid, Eid[]>> => {
  let named = new Map<Eid, number[]>()
  for (let s of subagents) {
    let [first] = await g.rows(
      line`.entry.session=${s} .content .order=entry.seq .limit=1 .fields=content.body`,
    ) as Record<string, unknown>[]
    let nums = idsIn(str(first?.['content.body']))
      .map((id) => parse(id)!.num)
    if (nums.length) named.set(s, [...new Set(nums)])
  }
  let all = [...new Set([...named.values()].flat())]
  let tasks = new Map<number, Eid>()
  if (all.length) {
    let found = await g.read(
      line`.task .entity.num=${all} .fields=entity.num`,
    )
    for (let b of found) tasks.set(Number(b.entity.num), b.entity.eid)
  }
  return new Map(
    [...named].map((
      [s, ns],
    ) => [s, ns.map((n) => tasks.get(n)).filter((e): e is Eid => !!e)]),
  )
}

// The tasks each root session worked on from `day` to the next.
let worked = async (
  g: Graph,
  day: string,
  root: (s: Eid) => Eid,
): Promise<Map<Eid, Eid[]>> => {
  let from = midnight(day), to = midnight(after(day, 2))
  let links: [Eid, Eid][] = [] // session, entity
  let rows = async (q: Built, of: string, by: string) => {
    for (let r of await g.rows(q) as Record<string, unknown>[]) {
      if (r[of] && r[by]) links.push([str(r[by]), str(r[of])])
    }
  }
  await rows(
    line`.claim .fields=entity.eid,claim.session`,
    'eid',
    'claim.session',
  )
  await rows(
    line`.comment .created.at>=${from} .created.at<${to} .fields=comment.target,created.via`,
    'comment.target',
    'created.via',
  )
  await rows(
    line`.task .created.at>=${from} .created.at<${to} .fields=entity.eid,created.via`,
    'eid',
    'created.via',
  )
  await rows(
    line`.task .completed.at>=${from} .completed.at<${to} .fields=entity.eid,completed.via`,
    'eid',
    'completed.via',
  )
  let named = [...new Set(links.map(([, e]) => e))]
  let tasks = new Set(
    (await g.get(named, ['task'])).filter((r) => r?.task).map((r) =>
      r!.entity.eid
    ),
  )
  let out = new Map<Eid, Set<Eid>>()
  for (let [s, e] of links) {
    if (!tasks.has(e)) continue
    let at = out.get(root(s)) ?? out.set(root(s), new Set()).get(root(s))!
    at.add(e)
  }
  return new Map([...out].map(([s, ts]) => [s, [...ts]]))
}

// Whether an API key pays for OpenAI's API: one kept as a secret, else one the
// environment holds, as the harness looks for it.
let keyed = async (g: Graph): Promise<boolean> => {
  let name = 'OPENAI_API_KEY'
  let kept = g.vocab.comp('secret') ? await g.get(secretEids(name)) : []
  return kept.some((b) => b.secret && !b.failed) || !!env.get(name)
}

/** Each model's price, by its eid. */
export let pricing = async (g: Graph): Promise<Map<Eid, Price>> =>
  new Map(
    (await g.read('.price *')).map((b) => [b.entity.eid, b.price as Price]),
  )

/** What these sessions carried and worked on from `day` to the next. */
export let workOf = async (
  g: Graph,
  day: string,
  sessions: Eid[],
): Promise<Pick<Known, 'fixed' | 'tasks'>> => {
  let { root, parent, fixed } = await roots(g, sessions)
  let byRoot = await worked(g, day, root)
  let brief = await briefed(g, [...parent.keys()])
  // A subagent's tasks are its brief's, else the nearest brief up its line,
  // else what the session at its root worked on.
  let of = (s: Eid): Eid[] => {
    let seen = new Set<Eid>()
    for (let at: Eid | undefined = s; at && !seen.has(at);) {
      if (brief.get(at)?.length) return brief.get(at)!
      seen.add(at)
      at = parent.get(at)
    }
    return byRoot.get(root(s)) ?? []
  }
  return { fixed, tasks: new Map(sessions.map((s) => [s, of(s)])) }
}

/** Whether a request says itself who paid for it. */
export let signedFor = (b: Bundle): boolean => !!comp(b, 'using').account

/** Who paid for a request, and the harness it ran in. */
export type Origin = {
  /** the account it billed ({@link planOf}) */
  payer: (b: Bundle) => Eid | undefined
  /** {@link harnessOf} */
  harness: (b: Bundle) => string
}

/** Reads the accounts and providers once, and answers what finds where each of
 * some requests came from. */
export let origins = async (
  g: Graph,
): Promise<(rows: Bundle[]) => Promise<Origin>> => {
  let accounts = await g.read('.account *')
  let providers = await g.read('.provider *')
  let homes = (of: (b: Bundle) => Eid) =>
    new Map(accounts.map((b) => [str(comp(b, 'account').home), of(b)]))
  let payers = homes((b) => b.entity.eid)
  let runners = homes((b) => str(comp(b, 'account').provider))
  let clis = new Map(providers.map((b) => {
    let { api, name } = comp(b, 'provider')
    return [b.entity.eid, str(api ?? name)]
  }))
  let plans = plansOf(providers, await keyed(g))
  // Where no account signs in, as in a hosted store, every request is paid by
  // the token, and who asked needs no reading.
  let signs = [...plans.values()].some((runner) => accountHome(runner, env.get))
  let tokens = !payers.size && !signs
  return async (rows) => {
    let silent = rows.filter((b) =>
      b.lines || !tokens && !signedFor(b) && !comp(b, 'using').provider
    )
    let paths = await located(g, silent)
    let asked = await requested(g, sessionsOf(silent))
    return {
      payer: tokens
        ? (b) => str(comp(b, 'using').account) || undefined
        : planOf(plans, paths, payers, asked),
      harness: harnessOf(clis, paths, runners, asked),
    }
  }
}

/** What a tally reads of where these requests came from: the account each
 * billed, where one did, and the CLI each ran in, where one did. */
export let sources = (
  rows: Bundle[],
  { payer, harness }: Origin,
): Required<Pick<Known, 'plans' | 'harnesses'>> => ({
  plans: new Map(rows.flatMap((b): [Eid, Eid][] => {
    let at = payer(b)
    return at ? [[b.entity.eid, at]] : []
  })),
  harnesses: new Map(rows.flatMap((b): [Eid, string][] => {
    let at = harness(b)
    return at == NATIVE ? [] : [[b.entity.eid, at]]
  })),
})

/** The sessions these requests were made in. */
export let sessionsOf = (rows: Bundle[]): Eid[] => [
  ...new Set(rows.map((b) => str(comp(b, 'entry').session)).filter(Boolean)),
]

/** What a tally of these requests reads beside them. */
export let known = async (
  g: Graph,
  day: string,
  rows: Bundle[],
): Promise<Known> => {
  return {
    prices: await pricing(g),
    ...await workOf(g, day, sessionsOf(rows)),
    ...sources(rows, await (await origins(g))(rows)),
  }
}

// What a tally reads of a request. A store that keeps no transcript files
// declares no `lines`.
let REQUEST = [
  'ask',
  'usage',
  'cost',
  'context_parts',
  'using',
  'entry',
  'lines',
  'created',
]

/** The requests made from one moment to another, with what a tally reads of
 * each: every entry with usage that asked a model. */
export let requests = (
  g: Graph,
  from: string,
  to: string,
): Promise<Bundle[]> =>
  every(
    g,
    line`.ask .usage .created.at>=${from} .created.at<${to}`,
    line`.fields=${REQUEST.filter((c) => g.vocab.comp(c))}`,
  )

/** When the first request from one moment to another was made. */
export let nextRequest = async (
  g: Graph,
  from: string,
  to: string,
): Promise<string | undefined> => {
  let [first] = await g.rows(
    line`.ask .usage .created.at>=${from} .created.at<${to} .order=created.at .limit=1 .fields=created.at`,
  ) as Record<string, unknown>[]
  return first && str(first['created.at'])
}

/** When the last request from one moment to another was made. */
export let lastRequest = async (
  g: Graph,
  from: string,
  to: string,
): Promise<string | undefined> => {
  let [last] = await g.rows(
    line`.ask .usage .created.at>=${from} .created.at<${to} .order=-created.at .limit=1 .fields=created.at`,
  ) as Record<string, unknown>[]
  return last && str(last['created.at'])
}

/** A session's requests, on every day. */
export let sessionRequests = (g: Graph, session: Eid): Promise<Bundle[]> =>
  every(g, line`.ask .usage .entry.session=${session}`)

/** Give each of these models its list price on its row, where the table
 * holds its name: a row made before the table knew it, or by a writer that
 * names a model by its row. Says whether any took one. */
export let listed = async (g: Graph, models: Eid[]): Promise<boolean> => {
  let prices = (await g.get(models.filter(Boolean), ['model'])).flatMap(
    (b): Bundle[] => {
      let price = listPrice(str(comp(b, 'model').name))
      return price ? [{ entity: { eid: b.entity.eid }, price }] : []
    },
  )
  if (prices.length) await g.apply(prices, { trusted: true })
  return prices.length > 0
}
