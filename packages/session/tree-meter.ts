// What a session's tree has spent, for a native turn's budget awareness and
// for spend alerts (./spend-alert.ts). A session is under the one that started
// it (`spawned.parent`, or the session a `session spawn` was called from), not
// the fork's inherited transcript, so reading history again never bills it
// twice.
import type { Bundle, Comp, Eid, Graph } from '@yaks/graph'
import { identityEid } from '@yaks/graph/identity'
import { human } from '@yaks/id'
import { pace, type Reading, weeks } from '@yaks/model/route'
import { resetsOf } from './accounts.ts'
import { amountText } from './meter.ts'
import { line, whole } from '@yaks/query'
import { system } from '@yaks/fp'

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
  /** the spend alerts and hard limits set on this tree or one it is under */
  alerts?: { id: string; amount: string; stop: boolean; reached: boolean }[]
  plan?: {
    account: string
    used?: number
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
): Reading | undefined =>
  rows.map((b) => b.rate_limit as Reading).filter((r) =>
    !r.model && Date.parse(r.resets ?? '') > now &&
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
let haikuOutput = (rows: Bundle[]): number[] =>
  rows.flatMap((b) => {
    let model = comp(b, 'ask')?.served ?? comp(b, 'ask')?.to ??
      comp(b, 'using')?.model
    let tokens = comp(b, 'usage')?.output_tokens
    return model === HAIKU && typeof tokens == 'number' ? [tokens] : []
  })
let pointsFor = (output: number[]) =>
  output.reduce((a, n) => a + n, 0) / 3_000_000

let planOf = (
  account: Bundle,
  readings: Bundle[],
  rows: Bundle[],
  now: number,
  resets: string[] = [],
): TreeMeter['plan'] => {
  let provider = comp(account, 'account')?.provider
  let same = readings.filter((b) => comp(b, 'rate_limit')?.provider == provider)
  let week = weekOf(same, now)
  let label = String(comp(account, 'account')?.home ?? account.entity.eid)
    .split('/').at(-1)!
  if (!week) return { account: label, other: 0 }
  let p = pace(week, now)
  let start = Date.parse(week.resets!) - 10080 * 60_000
  let own = rows.filter((b) =>
    comp(b, 'using')?.account == account.entity.eid &&
    Date.parse(String(comp(b, 'created')?.at)) >= start &&
    Date.parse(String(comp(b, 'created')?.at)) <= now
  )
  let output = provider === CLAUDE ? haikuOutput(own) : []
  return {
    account: label,
    used: p.spent,
    paced: p.gone,
    ...weeks({ resets }, week.used, now) ? { reset: resets[0] } : {},
    points: output.length ? pointsFor(output) : undefined,
    other: own.length - output.length,
  }
}

let CLAUDE = identityEid('provider', ['claude'])
let HAIKU = identityEid('model', ['claude-haiku-5-5'])

// The session that started this one: its parent, or the session a spawn was
// called from, which wrote it (`session.source` names the call).
let starter = (b: Bundle | undefined): Eid | undefined =>
  parent(b) ??
    (comp(b, 'session')?.source
      ? comp(b, 'created')?.via as Eid | undefined
      : undefined)

// A session's place in its tree, by the stored properties that say it. Read
// whole, its `session` computes a status from its transcript, which took a
// second a session on a busy box, for every priced request (T-10218).
let placed = async (g: Graph, session: Eid): Promise<Bundle | undefined> => {
  let fields = [
    'spawned.parent',
    'fork.from',
    'session.source',
    'created.via',
  ].filter((f) => {
    let [c, p] = f.split('.')
    return g.vocab.prop(c, p)
  })
  let [row] = await g.read(
    whole(
      line`.entity.eid=${session}&.session` +
        `&.fields=${['entity', ...fields].join(',')}`,
    ),
  )
  return row
}

/** The sessions above and including this one, the top first, with the row read
 * for each. */
export let lineageOf = async (
  g: Graph,
  session: Eid,
): Promise<{ path: Eid[]; rows: Bundle[] }> => {
  let path = new Set<Eid>([session])
  let rows: Bundle[] = []
  let at = await placed(g, session)
  while (at) {
    rows.push(at)
    let up = starter(at)
    if (!up || path.has(up)) break
    let row = await placed(g, up)
    // A writer that is no session (a process, a person) started nothing.
    if (!row && !parent(at)) break
    path.add(up)
    at = row
  }
  return { path: [...path].reverse(), rows }
}

// The runs each session's calls started with `session spawn`, as found, and
// when it was last looked at. Finding them reads all a session wrote, every
// entry among it, so only the first look does: later ones read what it wrote
// since.
type Started = { runs: Map<Eid, Bundle>; since: string }
const SESSIONS = 4096
let started = new WeakMap<Graph, Map<Eid, Started>>()
// A write stamped just before a look may commit after it (ms).
let SLACK = 60_000

let spawnsOf = async (g: Graph, at: Eid[], now: number): Promise<Bundle[]> => {
  let known = started.get(g) ?? new Map<Eid, Started>()
  started.set(g, known)
  let fresh = at.filter((s) => !known.has(s))
  let seen = at.filter((s) => known.has(s))
  let floor = seen.map((s) => known.get(s)!.since).sort()[0]
  let arms = [
    ...fresh.length ? [line`.created.via=${fresh}`] : [],
    ...seen.length ? [line`.created.via=${seen} .created.at>=${floor}`] : [],
  ]
  let fields = [
    'session.source',
    'created.via',
    ...g.vocab.prop('spawned', 'parent') ? ['spawned.parent'] : [],
  ].join(',')
  let rows = await g.read(whole(
    `${arms.map((a) => `(${a} .session.source)`).join('|')} .fields=${fields}`,
  ))
  let since = new Date(now - SLACK).toISOString()
  for (let s of at) {
    let k = { runs: known.get(s)?.runs ?? new Map<Eid, Bundle>(), since }
    known.delete(s)
    known.set(s, k)
  }
  for (let b of rows) {
    known.get(comp(b, 'created')!.via as Eid)?.runs.set(b.entity.eid, b)
  }
  let found = at.flatMap((s) => [...known.get(s)!.runs.values()])
  while (known.size > SESSIONS) known.delete(known.keys().next().value!)
  return found
}

/** The sessions this one started and theirs, settled ones included, each with
 * the one that started it. */
export let belowOf = async (
  g: Graph,
  session: Eid,
  now: number = system.now(),
): Promise<Map<Eid, Eid>> => {
  let spawned = !!g.vocab.prop('spawned', 'parent')
  // Only where `session spawn` exists: without it nothing is started that way,
  // and looking would read every entry each session wrote.
  let sourced = spawned && !!g.vocab.prop('session', 'source') &&
    !!g.vocab.prop('created', 'via') &&
    g.vocab.docs.some((d) => d.$defs?.session_spawn)
  let below = new Map<Eid, Eid>()
  for (let at = [session]; at.length;) {
    let [children, spawns] = await Promise.all([
      spawned ? g.read(line`.spawned.parent=${at} .fields=spawned.parent`) : [],
      sourced ? spawnsOf(g, at, now) : [],
    ])
    at = []
    for (let b of [...children, ...spawns]) {
      let eid = b.entity.eid
      if (eid == session || below.has(eid)) continue
      below.set(eid, starter(b)!)
      at.push(eid)
    }
  }
  return below
}

// The measured rows of each tree a meter read before, and the newest seq of
// each session's among them. Every hop of every turn metered its whole tree
// again: on the jeff Builder that was 10k-40k rows a read while five sessions
// stepped, and its isolate ran out of memory (bug 39d70e26). A session's
// entries only grow, and an ask is priced before the session appends past
// it, so a later read asks only for what each session appended since.
type Seen = { rows: Map<Eid, Bundle>; floor: Map<Eid, number> }
const TREES = 64
// How many sessions one read asks after. Each is an arm of its own, and a tree
// of a few hundred in one statement was longer than workerd reads (bug
// 55599897).
const ARMS = 64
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
  let rows: Bundle[] = []
  for (let i = 0; i < arms.length; i += ARMS) {
    rows.push(
      ...await read(arms.slice(i, i + ARMS).map((a) => `(${a})`).join('|')),
    )
  }
  for (let b of rows) {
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

/** The usage and cost-bearing entries of the sessions of `root`'s tree, never
 * their transcript text. */
export let measuredOf = async (
  g: Graph,
  root: Eid,
  owners: Eid[],
): Promise<Bundle[]> => {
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
  return hasCost || hasUsage
    ? await since(
      g,
      root,
      owners,
      async (owners) =>
        await g.read(whole(`(${owners}) ${measured} .fields=${fields}`)),
    )
    : []
}

/** A tree's spend so far: its sessions, the measured rows, their dollars and
 * the plan points they are estimated to have used. */
export let spentOf = async (
  g: Graph,
  root: Eid,
): Promise<
  { sessions: Eid[]; rows: Bundle[]; dollars: number; points: number }
> => {
  let sessions = [root, ...(await belowOf(g, root)).keys()]
  let rows = await measuredOf(g, root, sessions)
  return {
    sessions,
    rows,
    dollars: spend(rows).dollars ?? 0,
    points: pointsFor(haikuOutput(rows)),
  }
}

/** What one session has spent itself, reading and keeping none of its tree:
 * all a host that words its own meter is told (./react.ts `metered`). */
export let ownSpend = async (g: Graph, session: Eid): Promise<Spend> =>
  spend(await measuredOf(g, session, [session]))

/** Read the current session and its descendants, including settled children. */
export let treeMeter = async (
  g: Graph,
  session: Eid,
  account: Eid | undefined,
  now: number,
): Promise<TreeMeter> => {
  let [lineage, below, accounts, readings, held] = await Promise.all([
    lineageOf(g, session),
    belowOf(g, session),
    account && g.vocab.comp('account') ? g.get([account], ['account']) : [],
    account && g.vocab.comp('rate_limit')
      ? g.read(
        line`.rate_limit.account=${account} .rate_limit.window=10080 .fields=rate_limit`,
      )
      : [],
    resetsOf(g, account ? [account] : [], now),
  ])
  let byId = new Map(lineage.rows.map((b) => [b.entity.eid, b]))
  let rows = await measuredOf(g, session, [session, ...below.keys()])
  let alerts = g.vocab.comp('spend_alert')
    ? await g.read(line`.spend_alert.session=${lineage.path} *`)
    : []
  // The direct child each descendant is under.
  let under = (eid: Eid): Eid => {
    let up = below.get(eid)!
    return up == session ? eid : under(up)
  }
  let branches = new Map<Eid, Bundle[]>()
  for (let [eid, up] of below) if (up == session) branches.set(eid, [])
  let owner = (b: Bundle) => comp(b, 'entry')?.session as Eid
  for (let b of rows) {
    if (owner(b) != session) branches.get(under(owner(b)))?.push(b)
  }
  let own = rows.filter((b) => owner(b) == session)
  for (let b of await g.get([...branches.keys()], [])) {
    byId.set(b.entity.eid, b)
  }
  let label = (eid: Eid) => name(byId.get(eid) ?? { entity: { eid } })
  return {
    path: lineage.path.map(label),
    fork: !!byId.get(session)?.fork,
    descendants: below.size,
    own: spend(own),
    total: spend(rows),
    children: [...branches].map(([eid, rows]) => ({
      id: label(eid),
      own: spend(rows.filter((b) => owner(b) == eid)),
      spend: spend(rows),
      spread: rows.some((b) => owner(b) != eid),
    })).sort((a, b) => a.id.localeCompare(b.id, 'en', { numeric: true })),
    alerts: alerts.map((b) => {
      let a = comp(b, 'spend_alert')!
      return {
        id: label(a.session as Eid),
        amount: amountText(a),
        stop: !!a.stop,
        reached: !!b.spend_reached,
      }
    }),
    plan: accounts[0]?.account
      ? planOf(accounts[0], readings, rows, now, held.get(account!))
      : undefined,
  }
}
