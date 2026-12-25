// The code behind `spend_check`: after a request is priced, or an alert is
// set, every alert on that session's tree and the trees above it is weighed.
// One reached is marked and knocks its setter once. A hard limit first stops
// the tree's sessions, each at the end of its step (`stop{graceful}`), and
// knocks when they have. A stopped session a person or its setter resumes
// runs on: the limit was reached and said so once.

import type { Bundle, Comp, Eid, Graph } from '@yaks/graph'
import { guarded, token } from '@yaks/graph/guard'
import { derivedEid } from '@yaks/graph/identity'
import { signed } from '@yaks/graph/provenance'
import { human } from '@yaks/id'
import { line } from '@yaks/query'
import { workingChildren } from './working.ts'
import { amountText, money } from './meter.ts'
import { setterOf } from './spend-alert.ts'
import { planWaits, unwait } from './plan-wait.ts'
import { belowOf, lineageOf, spentOf } from './tree-meter.ts'
import { parked } from './wake.ts'
import { speaking } from './who.ts'

export type Checking = {
  /** whether a process is still running a step of this session */
  running?: (session: Eid) => Promise<boolean>
  /** ask again in `ms`; absent, the knock is said at once */
  later?: (ms: number) => Promise<unknown> | undefined
  now?: number
}

// A background call not yet answered. It runs outside the pass that made it,
// so no lease says it is still going, and one may be taken up just after the
// stop lands.
let calling = async (g: Graph, session: Eid): Promise<boolean> =>
  !!g.vocab.comp('tool_async') &&
  (await g.read(
      line`.entry.session=${session}&.call&.tool_async&!results&.limit=1&.fields=entity.eid`,
    )).length > 0

/** How long a step may finish before the knock stops waiting for it (ms). */
let LONG = 10 * 60_000

let comp = (b: Bundle | undefined, name: string) =>
  b?.[name] as Comp | undefined

export let checkSpend = async (
  g: Graph,
  eid: Eid,
  o: Checking = {},
): Promise<void> => {
  if (!g.vocab.comp('spend_alert')) return
  let [b] = await g.get([eid], ['entry', 'spend_alert'])
  let session = comp(b, 'spend_alert')?.session ?? comp(b, 'entry')?.session
  if (typeof session != 'string') return
  let waits: number[] = []
  for (let alert of await alertsOf(g, session)) {
    waits.push(await weigh(g, alert, o))
  }
  let soonest = Math.min(...waits.filter((ms) => ms > 0))
  if (Number.isFinite(soonest)) await o.later?.(soonest)
}

let alertsOf = async (g: Graph, session: Eid, hardOnly = false) => {
  if (!g.vocab.comp('spend_alert')) return []
  let { path } = await lineageOf(g, session)
  return g.read(
    hardOnly
      ? line`.spend_alert.session=${path}&.spend_alert.stop=true *`
      : line`.spend_alert.session=${path} *`,
  )
}

// A settled native reply with an open claim may still be followed by a
// recovery turn. It is not idle for the purposes of a hard limit.
export let claimedWork = async (g: Graph, session: Eid): Promise<boolean> =>
  !!g.vocab.comp('task') && !!g.vocab.comp('claim') &&
  (await g.read(
      line`.task&.claim.session=${session}&!completed&!cancelled&.limit=1&.fields=entity.eid`,
    )).length > 0

// Reconcile stops before settling a claimed reply: the effect owed by the
// priced request might not have run yet. That effect still owns the knock
// and can wait for other sessions' in-flight steps, unlike this runner.
export let stopAtSpendLimit = async (g: Graph, session: Eid): Promise<void> => {
  for (let alert of await alertsOf(g, session, true)) {
    await weigh(g, alert, {}, true)
  }
}

// Answers 0 once there is nothing more to say of this alert for now, else how
// long to give a step still finishing before asking again (ms).
let weigh = async (
  g: Graph,
  alert: Bundle,
  o: Checking,
  stopOnly = false,
): Promise<number> => {
  let set = comp(alert, 'spend_alert')!
  let root = String(set.session)
  let unit: 'points' | 'dollars' = set.points != null ? 'points' : 'dollars'
  let now = o.now ?? Date.now()
  let at = comp(alert, 'spend_reached')?.at as string | undefined
  let knock = (at: string) =>
    derivedEid(`spend knock ${alert.entity.eid} ${at}`)
  if (at && (await g.get([knock(at)], ['knock']))[0]?.knock) return 0
  let spent = await spentOf(g, root)
  if (!at) {
    if (spent[unit] < Number(set[unit])) return 0
    at = new Date(now).toISOString()
    let marked = await guarded(g, [{
      entity: alert.entity,
      spend_reached: { at, dollars: spent.dollars, points: spent.points },
      $was: {
        spend_alert: { [unit]: token(set[unit]) },
        spend_reached: { at: null },
      },
    }], { trusted: true })
    if (!marked) {
      let [latest] = await g.get([alert.entity.eid])
      return latest?.spend_alert &&
          (!stopOnly || comp(latest, 'spend_alert')?.stop)
        ? weigh(g, latest, o, stopOnly)
        : 0
    }
  }
  let [held] = await g.get([alert.entity.eid], ['created'])
  let by = comp(held, 'created')
  let setter = await setterOf(g, by) ?? root
  let stopped: Eid[] = [], finishing: Eid[] = [], beyond: Eid[] = []
  if (set.stop) {
    let marker = (s: Eid) =>
      derivedEid(`spend stop ${alert.entity.eid} ${at} ${s}`)
    beyond = await stop(g, spent.sessions, marker, setter)
    if (stopOnly) return 0
    let rows = await g.get(spent.sessions.flatMap((s) => [marker(s), s]))
    let found = new Map(rows.filter(Boolean).map((b) => [b.entity.eid, b]))
    stopped = spent.sessions.filter((s) =>
      found.has(marker(s)) || !!found.get(s)?.stop
    )
    for (let s of stopped) {
      if (await calling(g, s) || await o.running?.(s)) finishing.push(s)
    }
    // A step that ended between those reads may have started a session.
    let more = !!finishing.length ||
      (await belowOf(g, root)).size + 1 > spent.sessions.length
    let waited = now - Date.parse(at)
    if (more && o.later && waited < LONG) {
      return Math.min(10_000, Math.max(500, waited / 4))
    }
  }
  let [top] = await g.get([root], [])
  let name = (b: Bundle | undefined, eid: Eid) =>
    human(g.vocab)(b ?? { entity: { eid } })
  let tree = `${name(top, root)}'s tree`
  let said = `${money(spent.dollars)}${
    unit == 'points'
      ? `, ${Number(spent.points.toPrecision(3))} plan points`
      : ''
  } spent`
  let body = set.stop
    ? [
      `Hard limit ${amountText(set)} reached on ${tree}: ${said}.`,
      stopped.length
        ? 'Stopped at the end of their step:'
        : 'No session of it was still working.',
      ...await Promise.all(
        stopped.map((s) => where(g, s, spent.rows, finishing.includes(s))),
      ),
      ...await Promise.all(beyond.map(async (s) => {
        let [row] = await g.get([s], ['doc'])
        return `${
          name(row, s)
        } runs in a harness of its own and cannot be stopped from here.`
      })),
      `Resume one with session send, after raising the limit with \`session alert ${
        name(top, root)
      } --limit <amount>\` if it should be held to one.`,
    ].join('\n')
    : `Spend alert ${
      amountText(set)
    } reached on ${tree}: ${said}. It keeps running.`
  // A setter the limit stopped cannot hear it until resumed: who started the
  // tree does, else the actor the setter works for.
  let to = setter
  if (stopped.includes(setter)) {
    let { path } = await lineageOf(g, root)
    to = path.findLast((s) => !stopped.includes(s) && s != root) ??
      String(by?.by ?? setter)
  }
  await guarded(g, [{
    entity: { eid: knock(at) },
    $was: { knock: { target: null } },
    knock: { target: to, about: root },
    doc: { body },
  }], { trusted: true })
  return 0
}

// A stop on every session of the tree that may still take a step: one working
// or queued, and one between turns that waits on helpers, a wake or a
// dependency. Each limit stops a session once. Answers those it cannot stop:
// a harness's own file is not ours to run.
let stop = async (
  g: Graph,
  sessions: Eid[],
  marker: (s: Eid) => Eid,
  setter: Eid,
): Promise<Eid[]> => {
  let [who] = await g.get([setter], ['session'])
  let actor = who?.session ? await speaking(g, who) : { by: setter }
  let comps = ['session', 'native', 'process', 'stop'].filter((c) =>
    g.vocab.comp(c)
  )
  let rows = await g.get(sessions, comps)
  let waits = await planWaits(g, sessions)
  let marks = await g.get(sessions.map(marker), ['stop'])
  let done = new Set(marks.filter(Boolean).map((b) => b.entity.eid))
  let out: Bundle[] = [], beyond: Eid[] = []
  for (let b of rows) {
    let s = b.entity.eid
    let status = comp(b, 'session')?.status
    if (done.has(marker(s)) || status == 'stopped' || status == 'failed') {
      continue
    }
    let working = status == 'pending' || status == 'running' ||
      status == 'queued' || waits.has(s) ||
      status == 'settled' && !!b.native && await claimedWork(g, s)
    if (!working && !await workingChildren(g, s) && !await parked(g, s)) {
      continue
    }
    if (comp(b, 'session')?.transcript && !b.process) {
      beyond.push(s)
      continue
    }
    if (waits.has(s)) out.push(...await unwait(g, s))
    // A command line takes no step of ours: it is signalled to end.
    out.push(
      b.process && !b.native ? { entity: { eid: s }, stop: {} } : {
        entity: { eid: marker(s) },
        entry: { session: s },
        stop: { graceful: true },
        content: { body: 'Stopped: a spend limit on this tree was reached.' },
      },
    )
  }
  if (out.length) await g.apply(signed(out, actor), { trusted: true })
  return beyond
}

// Where one session stopped: what it spent, and the last thing it did.
let where = async (
  g: Graph,
  session: Eid,
  rows: Bundle[],
  finishing: boolean,
): Promise<string> => {
  let [[row], [said], [call]] = await Promise.all([
    g.get([session], ['doc']),
    g.read(
      line`.entry.session=${session}&.content&.output&.order=-entry.seq&.limit=1&*`,
    ),
    g.read(line`.entry.session=${session}&.call&.order=-entry.seq&.limit=1&*`),
  ])
  let seq = (b: Bundle | undefined) => Number(comp(b, 'entry')?.seq ?? -1)
  let to = comp(call, 'call')?.to
  let [tool] = seq(call) > seq(said) && to
    ? await g.get([String(to)], ['tool'])
    : []
  let last = seq(call) > seq(said)
    ? `last called ${comp(tool, 'tool')?.name ?? 'a tool'}`
    : said
    ? `last said “${
      String(comp(said, 'content')?.body).replace(/\s+/g, ' ').slice(0, 160)
    }”`
    : 'had not answered yet'
  let cost = rows.reduce(
    (n, b) =>
      comp(b, 'entry')?.session == session
        ? n + Number(comp(b, 'cost')?.dollars ?? 0)
        : n,
    0,
  )
  let title = comp(row, 'doc')?.title
  return `- ${human(g.vocab)(row ?? { entity: { eid: session } })}${
    title ? ` ${title}` : ''
  }: ${money(cost)}; ${last}${finishing ? '; still finishing that step' : ''}`
}
