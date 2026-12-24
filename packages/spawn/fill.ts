// Queued work started by itself on an account about to lose use it paid for
// (@yaks/model/route `burning`): a week resetting well under pace, or a held
// reset expiring. The duty at `@yaks/spawn/service` makes a pass each sweep.
//
// The queue is a board, {@link READY}, so a person sees and edits what may
// start with nobody asking: its query and order choose the tasks, and its
// project is who the runs are started as. A graph without that board starts
// nothing. Of the board's tasks that are ready (@yaks/task `ready`), one that
// came from a letter or already had a run is passed over: each wants someone's judgement.
//
// A pass starts at most one run, so the plan's meter and the machine's room
// are read again before the next. Near the five-hour cap no account is `open`,
// so starts pause there and go on once those hours reset. When the queue runs
// thin, one planning run per burn files more steps from the goals.

import type { Bundle, Comp, Eid, Graph } from '@yaks/graph'
import { derivedEid } from '@yaks/graph/identity'
import { token } from '@yaks/graph/guard'
import { lacks, managedRoom, type Room } from '@yaks/machine/room'
import { accountHome, type Runner as Cli } from '@yaks/model'
import type { Burn } from '@yaks/model/route'
import { env } from '@yaks/process/env'
import { line, parse } from '@yaks/query'
import { assigned, type ReadUsage } from '@yaks/session/accounts'
import {
  burns,
  NATIVE_SUBSCRIPTIONS,
  subscriptionUsing,
} from '@yaks/session/subscription'
import { cached } from '@yaks/session/usage'
import { handOver, type Offer, offered } from '@yaks/task'
import { type Call, Fault } from './call.ts'

/** The board whose tasks may start by themselves. */
export let READY: Eid = derivedEid('ready to start board')

/** The most tasks of the board a pass reads. */
export let PAGE = 500

/** What a pass can be told, each with its default. */
export type Fill = {
  /** the most sessions at work on one account while it is filled (20) */
  atOnce?: number
  /** the queue is thin below this many tasks (10) */
  thin?: number
  now?: () => number
  usage?: ReadUsage
  room?: () => Promise<Room>
}

let comp = (b: Bundle | undefined, name: string): Comp =>
  (b?.[name] ?? {}) as Comp
let login = (cli: string) => accountHome(cli as Cli, env.get)

// The board's work as an offer (@yaks/task `Offer`): its query, passing over a
// task that came from a letter or already had a run.
let queued = async (g: Graph): Promise<Offer | undefined> => {
  if (!g.vocab.comp('board') || !g.vocab.comp('task')) return
  let query = comp((await g.get([READY], ['board']))[0], 'board').query
  if (!query) return
  return {
    query: parse(`${query} .limit=${PAGE} .fields=doc.title,low_risk`),
    passed: (tasks) => judged(g, tasks.map((b) => b.entity.eid)),
  }
}

// Those of `ids` that want someone's judgement before a run.
let judged = async (g: Graph, ids: Eid[]): Promise<Set<Eid>> => {
  let about = g.vocab.comp('about') && g.vocab.comp('mail')
  let [ran, said] = await Promise.all([
    g.read(line`.session.task=${ids} .fields=session.task`),
    about ? g.read(line`.edge.from=${ids} .about .fields=edge`) : [],
  ])
  let end = (b: Bundle, at: 'from' | 'to') => String(comp(b, 'edge')[at])
  let letters = new Set(
    (said.length
      ? await g.get([...new Set(said.map((b) => end(b, 'to')))], ['mail'])
      : []).filter((b) => b?.mail).map((b) => b.entity.eid),
  )
  return new Set([
    ...ran.map((b) => String(comp(b, 'session').task)),
    ...said.filter((b) => letters.has(end(b, 'to')))
      .map((b) => end(b, 'from')),
  ])
}

/** The tasks that may start now, in the board's order; nothing where the
 * graph keeps no {@link READY} board. */
export let ready = async (g: Graph): Promise<Bundle[] | undefined> => {
  let offer = await queued(g)
  return offer && await offered(g, offer)
}

let hoursTo = (ends: string, now: number) =>
  Math.max(1, Math.floor((Date.parse(ends) - now) / 3_600_000))

// The five-hour points a session at work spends an hour: 16 sessions spent 42
// points in 44 minutes on 2026-12-23. Too low only starts a few too many, and
// starts stop at the five-hour cap whatever it says.
const SPENDS = 4

/**
 * How many sessions at work would spend an account's five-hour room in the
 * time left for it.
 *
 * ```ts
 * import { wanted } from './fill.ts'
 * import { equal } from '@yaks/testing'
 *
 * let now = Date.parse('2026-11-14T00:00:00Z')
 * equal(wanted({ room: 40, by: '2026-11-14T04:00:00Z' }, now), 3)
 * equal(wanted({ room: 80, by: '2026-11-14T01:00:00Z' }, now), 20)
 * equal(wanted({ room: 0, by: '2026-11-14T01:00:00Z' }, now), 0)
 * ```
 */
export let wanted = (b: Pick<Burn, 'room' | 'by'>, now: number): number =>
  Math.ceil(
    b.room / SPENDS / Math.max(0.25, (Date.parse(b.by) - now) / 3_600_000),
  )

/**
 * What an account is about to lose, in words.
 *
 * ```ts
 * import { losing } from './fill.ts'
 * import { equal } from '@yaks/testing'
 *
 * let burn = { account: 'a', name: '.claude', unused: 80, ends: '2026-11-14T05:00:00Z', reset: false, open: true, room: 50, by: '2026-11-14T02:00:00Z' }
 * let now = Date.parse('2026-11-14T00:00:00Z')
 * equal(losing(burn, now), '.claude: 80% of the week unused, 5h to reset')
 * equal(losing({ ...burn, reset: true }, now),
 *   '.claude: 80% of the week unused, 5h until its held reset expires')
 * ```
 */
export let losing = (b: Burn, now: number): string =>
  `${b.name}: ${b.unused}% of the week unused, ${hoursTo(b.ends, now)}h ${
    b.reset ? 'until its held reset expires' : 'to reset'
  }`

const BRIEF = 'This was started from the ready queue, with nobody watching, ' +
  'on plan use that would otherwise be lost. Read the newest comments first. ' +
  'If it is already done or no longer wanted, close it and say why. If only a ' +
  'person can decide something it needs, ask with a decision and stop.'

const PLAN = 'The ready queue is nearly empty while an account has plan use ' +
  'to spend before it is lost. Read the goals (goal_list) with their measures ' +
  'and the work that recently satisfied them, find the ones that are flat or ' +
  'falling, and file the work that would move them most: task_new with ' +
  '`steps`, each step complete on its own, naming its files and how to check ' +
  'it, small enough for a small model, with a priority and a satisfies link ' +
  'to its goal. Look for existing tasks first. File only work worth doing.'

// The one planning task a burn gets.
let planning = async (g: Graph, burn: Burn, project?: unknown) => {
  let eid = derivedEid(
    `spawn plan ${burn.account} ${burn.ends.slice(0, 13)}`,
  )
  if ((await g.get([eid], ['task']))[0]?.task) return
  await g.apply([{
    entity: { eid },
    task: {},
    doc: { title: 'Plan more work from the goals that lag', body: PLAN },
    filed: { priority: 1, ...project ? { project: String(project) } : {} },
    $was: { doc: { title: token(null) } },
    ...project ? { $actor: { by: String(project) } } : {},
  }], { trusted: true })
  return eid
}

/** The accounts queued work may start on now, or why there are none. */
export let gate = async (
  g: Graph,
  o: Fill = {},
): Promise<{ open: Burn[]; why?: string }> => {
  let now = (o.now ?? Date.now)()
  let none = (why: string) => ({ open: [], why })
  let losers = await burns(g, now, o.usage ?? cached, login)
  if (!losers.length) return none('no account is about to lose plan use')
  let open = losers.filter((b) => b.open)
  if (!open.length) {
    return none(
      `the five hours of ${
        losers.map((b) => b.name).join(', ')
      } are nearly used, until they reset`,
    )
  }
  let running = await assigned(g, now)
  let most = (b: Burn) => Math.min(o.atOnce ?? 20, wanted(b, now))
  let at = (b: Burn) => running.get(b.account) ?? 0
  let free = open.filter((b) => at(b) < most(b))
  if (!free.length) {
    return none(
      open.map((b) =>
        `${b.name} has ${at(b)} sessions at work and wants ${most(b)}`
      ).join('; '),
    )
  }
  let lack = lacks(await (o.room ?? managedRoom)())
  return lack ? none(lack) : { open: free }
}

/** One pass: start the next ready task, or a planning run where the queue is
 * thin, on an account about to lose use. Answers the task started. `calling`
 * calls a tool as the actor it is given. */
export let fill = async (
  g: Graph,
  calling: (by?: Eid) => Call,
  o: Fill = {},
): Promise<Eid | undefined> => {
  let usage = o.usage ?? cached
  let now = (o.now ?? Date.now)()
  if (!g.vocab.comp('board')) return
  let [board] = await g.get([READY], ['board', 'filed'])
  if (!board?.board) return
  let { open } = await gate(g, { ...o, now: () => now })
  if (!open.length) return
  let offer = await queued(g)
  if (!offer) return
  // The router chooses the account. Where it would not choose one of these,
  // starting work would spend some other plan.
  let routed = async (using: Comp) => {
    let to = await subscriptionUsing(
      g,
      using,
      NATIVE_SUBSCRIPTIONS,
      now,
      usage,
      login,
    )
    return open.find((b) => b.account == to.using?.account)
  }
  let project = comp(board, 'filed').project as Eid | undefined
  let start = async (task: Eid, args: Comp) => {
    try {
      await calling(project)('session_spawn', { task, ...args })
      return task
    } catch (error) {
      // Room taken since it was read: a later pass asks again.
      if (!(error instanceof Fault && error.code == 'account')) throw error
    }
  }
  return await handOver(g, offer, async (queue) => {
    if (queue.length < (o.thin ?? 10)) {
      let burn = await routed({ grade: 'frontier', work: 'design' })
      let plan = burn && await planning(g, burn, project)
      if (plan) return await start(plan, { work: 'design' })
    }
    let [next] = queue
    if (!next) return
    let tier = next.low_risk ? 'small' : 'strong'
    let burn = await routed({ grade: tier })
    if (!burn) return
    return await start(next.entity.eid, {
      tier,
      instruction: `${BRIEF}\n\n${losing(burn, now)}.`,
    })
  })
}
