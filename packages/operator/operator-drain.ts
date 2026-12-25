/**
 * The Operator's store's work, a slice at a time, as its object's alarm runs
 * it: its wake-ups, its sessions' steps, what a helper reports and the day's
 * retention pass.
 *
 * @module
 */
import type { Graph } from '@yaks/graph'
import { deliverChild } from '@yaks/session'
import { expireDaily } from '@yaks/effects'
import { due, lapsed, soonest, tick, type Watching } from '@yaks/wake'
import { caught } from '@yaks/workerd/defects'
import {
  BACKSTOP,
  RETRY,
  SLICE,
  tick as pause,
} from '@yaks/durable-object/alarm'
import { phoneTexts } from './phone-move.ts'
import { channeled } from './channel-move.ts'
import { wakesJudged } from './operator-heard-wakes.ts'
import { watchRecords } from './operator-watches.ts'
import type { OperatorStore } from './operator-store.ts'

/**
 * Work the store's pool until nothing is due or `until` passes, as the
 * object's alarm does: first each wake-up due fires (@yaks/wake `tick`), a
 * subscription only when its query's rows changed (read through `watching`);
 * then each session step is a run, and its commit owes the next; the steps
 * going at `until` finish, or go on beside it where `hold` takes them.
 * Answers when the next pending run it handles or the next wake-up is due (ms
 * since the epoch), now when the slice ended with one due, or null when
 * neither is.
 */
export let drain = async (
  { g, fx, marks, upkeep }: Pick<
    OperatorStore,
    'g' | 'fx' | 'marks' | 'upkeep'
  >,
  // An alarm is one invocation, whose CPU the runtime caps (wrangler.toml
  // `[limits]`, five minutes): a store whose sessions keep owing steps
  // (forks forking) is worked a slice an alarm.
  until: number = Date.now() + SLICE,
  // How a subscription's query is read as its person (@yaks/operator/operator-runtime
  // `watching`); over this store where none is given.
  watching?: Watching,
  // Each phase run inside what measures it: a pass of the jeff Builder's
  // read 758k rows before its isolate was reset, and named no phase (bug
  // 39d70e26).
  measured: <T>(phase: string, run: () => Promise<T>) => Promise<T> = (
    _,
    run,
  ) => run(),
  // Given each step started, which the drain then leaves going: waited for, a
  // long tool call in one conversation held a line in another 71 s (T-10783).
  hold?: (run: Promise<unknown>) => void,
): Promise<number | null> => {
  // Each phase starts on a timer tick of its own. The phases run over the
  // object's own SQLite, which does no I/O, so back to back they held a
  // person's tool call on the same object seconds (bug c02ee7b4); the pause
  // between the alarm's works only came after the whole drain.
  let around = async <T>(phase: string, run: () => Promise<T>) => {
    await pause()
    return await measured(phase, run)
  }
  // The schema's upkeep is a phase too: it runs synchronously over the
  // object's SQLite, and a drain whose own rows were 394k named no phase
  // that read them (bug 39d70e26).
  let upkeepWait = upkeep
    ? await around('upkeep', () => Promise.resolve(upkeep()))
    : null
  let upkeepAt = upkeepWait == null
    ? null
    : Date.now() + Math.max(1000, upkeepWait)
  await around('phone texts', () => phoneTexts(g))
  await around('channels', () => channeled(g, marks))
  // A firing is the store's own write, as every other write the Operator
  // keeps of itself is. None fires until each set before steered turns marked
  // theirs is judged (operator-heard-wake-move.ts), so none a stranger set runs
  // unasked.
  let { refused } = wakesJudged(marks)
    ? await around('wakes', () =>
      tick(
        {
          read: (q, o) => g.read(q, o),
          apply: (b, o) => g.apply(b, { ...o, trusted: true }),
        },
        Date.now(),
        { watching, records: watchRecords },
      ))
    : { refused: [] }
  for (let { wake, error } of refused) {
    caught(error, { request: 'operator wake', wake: wake.entity.eid })
  }
  let run = await around('steps', () => working({ g, fx }, until, hold))
  let chats = await around(
    'children',
    async () =>
      await g.read('.spawned.notice=true&!completed&.fields=entity.eid'),
  )
  for (let chat of chats) {
    let next = await around('children', () => deliverChild(g, chat.entity.eid))
    if (next != null) run = run == null ? next : Math.min(run, next)
  }
  await around('expiry', () => expiring(g, until))
  // One that came due while the pool worked fires on the next alarm; one a
  // tick refused waits RETRY, rather than ringing the alarm at once again.
  // The reads of when to come back are a phase too: a drain's own rows
  // summed far past its phases' (bug 39d70e26).
  let now = Date.now()
  let wake = await around(
    'next wake',
    async () =>
      (await due(g, now)).length || (await lapsed(g, now)).length
        ? now + (refused.length || !wakesJudged(marks) ? RETRY : 1000)
        : await soonest(g, now),
  )
  let next = run == null ? wake : wake == null ? run : Math.min(run, wake)
  return upkeepAt == null
    ? next
    : next == null
    ? upkeepAt
    : Math.min(upkeepAt, next)
}

/** This process, as the retention pass's lease names its holder: minted at
 * the first pass, since a Worker may not make random values at load. */
let holder: string | undefined

/**
 * The store's daily retention pass (@yaks/effects `expireDaily`) in what the
 * slice leaves: only regenerable cache declarations expire. Session records,
 * tool results, hook pairings and trash remain until explicitly removed.
 * A pass the slice cuts off goes on at the next wake, which holds it as the
 * same process.
 */
let expiring = async (g: Graph, until: number) => {
  let left = until - Date.now()
  if (left <= 0) return
  try {
    await expireDaily(g, {
      owner: holder ??= crypto.randomUUID(),
      signal: AbortSignal.timeout(left),
    })
  } catch (e) {
    caught(e, { request: 'operator expire' })
  }
}

let working = async (
  { g, fx }: Pick<OperatorStore, 'g' | 'fx'>,
  until: number,
  hold?: (run: Promise<unknown>) => void,
): Promise<number | null> => {
  if (hold) {
    let moved = await fx.work(g, undefined, { until, hold })
    let now = Date.now()
    let next = await fx.next(g, now)
    // One due that would not start waits, rather than ringing at once again.
    if (next != null && next <= now && now < until && !moved) next = now + 1000
    // An object cut off while a step runs is rung again to take it up.
    return fx.running().length
      ? Math.min(next ?? Infinity, now + BACKSTOP)
      : next
  }
  for (let first = true;; first = false) {
    // A pass after the first hands the object back first (`drain`).
    if (!first) await pause()
    let moved = await fx.work(g, undefined, { until })
    await fx.idle()
    let now = Date.now()
    let next = await fx.next(g, now)
    if (next == null || next > now || now >= until) return next
    if (!moved) return now + 1000
  }
}
