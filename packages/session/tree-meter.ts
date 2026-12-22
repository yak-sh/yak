// Budget awareness for a native turn. Ownership follows spawned.parent, not
// the fork's inherited transcript, so reading history again never bills it twice.
import type { Bundle, Comp, Eid, Graph } from '@yaks/graph'
import { identityEid } from '@yaks/graph/identity'
import { human } from '@yaks/id'
import { pace, type Reading, weeks } from '@yaks/model/route'
import { resetsOf } from './accounts.ts'
import { line, whole } from '@yaks/query'

let comp = (b: Bundle | undefined, name: string) =>
  b?.[name] as Comp | undefined
let parent = (b: Bundle | undefined) =>
  comp(b, 'spawned')?.parent as Eid | undefined
let name = human()

export type Spend = { dollars?: number; latest?: number }
export type TreeMeter = {
  path: string[]
  fork: boolean
  descendants: number
  own: Spend
  total: Spend
  children: { id: string; own: Spend; spend: Spend; spread: boolean }[]
  plan?: {
    account: string
    used?: number
    adjusted?: number
    paced?: number
    /** when the first reset it holds expires */
    reset?: string
    points?: number
    other: number
  }
}

let weekOf = (
  rows: Bundle[],
  now: number,
  model: boolean,
): Reading | undefined =>
  rows.map((b) => b.rate_limit as Reading).filter((r) =>
    !!r.model == model && Date.parse(r.resets ?? '') > now &&
    Number.isFinite(r.used)
  ).sort((a, b) => (b.at ?? '').localeCompare(a.at ?? ''))[0]

let spend = (rows: Bundle[]): Spend => {
  let costs = rows.filter((b) => typeof comp(b, 'cost')?.dollars == 'number')
  let latest = rows.filter((b) => b.ask).reduce<Bundle | undefined>(
    (last, b) =>
      !last || Number(comp(b, 'entry')?.seq) > Number(comp(last, 'entry')?.seq)
        ? b
        : last,
    undefined,
  )
  return {
    dollars: costs.length
      ? costs.reduce((n, b) => n + Number(comp(b, 'cost')!.dollars), 0)
      : undefined,
    latest: comp(latest, 'cost')?.dollars as number | undefined,
  }
}

// Empirical estimate from the Claude Haiku 5.5 drain: ~3M output tokens per
// weekly point. Never convert list-price dollars or guess for other models.
let planOf = (
  account: Bundle,
  readings: Bundle[],
  rows: Bundle[],
  now: number,
  resets: string[] = [],
): TreeMeter['plan'] => {
  let provider = comp(account, 'account')?.provider
  let same = readings.filter((b) => comp(b, 'rate_limit')?.provider == provider)
  let week = weekOf(same, now, false)
  let label = String(comp(account, 'account')?.home ?? account.entity.eid)
    .split('/').at(-1)!
  if (!week) return { account: label, other: 0 }
  let cap = weekOf(same, now, true)
  let p = pace(week, now, (cap?.used ?? 0) / 2)
  let start = Date.parse(week.resets!) - 10080 * 60_000
  let own = rows.filter((b) =>
    comp(b, 'using')?.account == account.entity.eid &&
    Date.parse(String(comp(b, 'created')?.at)) >= start &&
    Date.parse(String(comp(b, 'created')?.at)) <= now
  )
  let output = own.flatMap((b) => {
    let model = comp(b, 'ask')?.served ?? comp(b, 'ask')?.to ??
      comp(b, 'using')?.model
    let tokens = comp(b, 'usage')?.output_tokens
    return provider === CLAUDE && model === HAIKU && typeof tokens == 'number'
      ? [tokens]
      : []
  })
  return {
    account: label,
    used: week.used,
    ...p.spent != week.used ? { adjusted: p.spent } : {},
    paced: p.gone,
    ...weeks({ resets }, week.used, now) ? { reset: resets[0] } : {},
    points: output.length
      ? output.reduce((a, n) => a + n, 0) / 3_000_000
      : undefined,
    other: own.length - output.length,
  }
}

let CLAUDE = identityEid('provider', ['claude'])
let HAIKU = identityEid('model', ['claude-haiku-5-5'])

let ancestry = (session: Eid, byId: Map<Eid, Bundle>): Eid[] => {
  let path = new Set<Eid>()
  let at: Eid | undefined = session
  while (at && !path.has(at)) {
    path.add(at)
    at = parent(byId.get(at))
  }
  return [...path].reverse()
}

// The measured rows of each tree a meter read before, and the newest seq of
// each session's among them. Every hop of every turn metered its whole tree
// again: on the jeff Builder that was 10k-40k rows a read while five sessions
// stepped, and its isolate ran out of memory (bug 39d70e26). A session's
// entries only grow, and an ask is priced before the session appends past
// it, so a later read asks only for what each session appended since.
type Seen = { rows: Map<Eid, Bundle>; floor: Map<Eid, number> }
const TREES = 64
let seen = new WeakMap<Graph, Map<Eid, Seen>>()

let since = async (
  g: Graph,
  root: Eid,
  owners: Eid[],
  read: (owners: string) => Promise<Bundle[]>,
): Promise<Bundle[]> => {
  let trees = seen.get(g) ?? new Map<Eid, Seen>()
  seen.set(g, trees)
  let tree = trees.get(root) ?? { rows: new Map(), floor: new Map() }
  trees.delete(root)
  trees.set(root, tree)
  if (trees.size > TREES) trees.delete(trees.keys().next().value!)
  let fresh = owners.filter((s) => !tree.floor.has(s))
  let arms = [
    ...fresh.length ? [line`.entry.session=${fresh}`] : [],
    ...owners.filter((s) => tree.floor.has(s)).map((s) =>
      line`.entry.session=${s} .entry.seq>${tree.floor.get(s)!}`
    ),
  ]
  for (let b of await read(arms.map((a) => `(${a})`).join('|'))) {
    tree.rows.set(b.entity.eid, b)
    let at = comp(b, 'entry')
    let s = at?.session as Eid
    tree.floor.set(s, Math.max(tree.floor.get(s) ?? -1, Number(at?.seq)))
  }
  for (let s of fresh) if (!tree.floor.has(s)) tree.floor.set(s, -1)
  let wanted = new Set(owners)
  return [...tree.rows.values()].filter((b) =>
    wanted.has(comp(b, 'entry')?.session as Eid)
  )
}

/** Read the current session and its descendants, including settled children.
 * Only usage and cost-bearing entries are read, never their transcript text. */
export let treeMeter = async (
  g: Graph,
  session: Eid,
  account: Eid | undefined,
  now: number,
): Promise<TreeMeter> => {
  let spawned = !!g.vocab.prop('spawned', 'parent')
  let lineage = ['spawned', 'fork'].filter((c) => g.vocab.comp(c))
  let [here, below, above, accounts, readings, held] = await Promise.all([
    g.get([session], lineage.length ? lineage : ['session']),
    spawned
      ? g.read(line`.spawned.parent->${session} .fields=spawned.parent`)
      : [],
    spawned
      ? g.read(line`.spawned.parent<-${session} .fields=spawned.parent`)
      : [],
    account && g.vocab.comp('account') ? g.get([account], ['account']) : [],
    account && g.vocab.comp('rate_limit')
      ? g.read(
        line`.rate_limit.account=${account} .rate_limit.window=10080 .fields=rate_limit`,
      )
      : [],
    resetsOf(g, account ? [account] : [], now),
  ])
  let byId = new Map(
    [...below, ...above, ...here].filter(Boolean).map((b) => [b.entity.eid, b]),
  )
  let descendants = new Set(
    below.map((b) => b.entity.eid).filter((eid) => eid != session),
  )
  let branches = new Map<Eid, Bundle[]>()
  for (let eid of descendants) {
    if (parent(byId.get(eid)) == session) branches.set(eid, [])
  }
  let fields = [
    'entry.session',
    'entry.seq',
    'ask.to',
    'ask.served',
    'using.account',
    'using.model',
    ...['cost.dollars', 'usage.output_tokens', 'created.at'].filter((f) => {
      let [c, p] = f.split('.')
      return g.vocab.prop(c, p)
    }),
  ].join(',')
  let hasCost = !!g.vocab.prop('cost', 'dollars')
  let hasUsage = !!g.vocab.comp('usage')
  let measured = hasCost && hasUsage
    ? '(.cost|.usage)'
    : hasCost
    ? '.cost'
    : '.usage'
  let rows = hasCost || hasUsage
    ? await since(
      g,
      session,
      [session, ...descendants],
      async (owners) =>
        await g.read(whole(`(${owners}) ${measured} .fields=${fields}`)),
    )
    : []
  let owner = (b: Bundle) => comp(b, 'entry')?.session as Eid
  let branch = new Map([...descendants].map((eid) => {
    let path = ancestry(eid, byId)
    return [eid, path[path.indexOf(session) + 1]]
  }))
  for (let b of rows) branches.get(branch.get(owner(b))!)?.push(b)
  let own = rows.filter((b) => owner(b) == session)
  let label = (eid: Eid) => name(byId.get(eid) ?? { entity: { eid } })
  return {
    path: ancestry(session, byId).map(label),
    fork: !!here[0]?.fork,
    descendants: descendants.size,
    own: spend(own),
    total: spend(rows),
    children: [...branches].map(([eid, rows]) => ({
      id: label(eid),
      own: spend(rows.filter((b) => owner(b) == eid)),
      spend: spend(rows),
      spread: rows.some((b) => owner(b) != eid),
    })).sort((a, b) => a.id.localeCompare(b.id, 'en', { numeric: true })),
    plan: accounts[0]?.account
      ? planOf(accounts[0], readings, rows, now, held.get(account!))
      : undefined,
  }
}
