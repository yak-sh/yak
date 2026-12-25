// Explicitly owed work uses the same durable rows as declared graph triggers.
import {
  type Access,
  type Bundle,
  type Comp,
  type Eid,
  type Entity,
  mint,
  type Tx,
} from '@yaks/graph'
import type { HookContext } from '@yaks/graph/plugin'
import { Refused } from '@yaks/graph/errors'
import { token } from '@yaks/graph/sha256'
import { effectsIn } from '@yaks/vocab'
import { after } from '@yaks/fp'
import { standing } from './invocation.ts'
import { line } from '@yaks/query'

/** Owe one fresh invocation independently of a component transition. */
export let enqueue = (
  g: Access,
  handler: string,
  target: Eid,
): Bundle[] | Promise<Bundle[]> => {
  if (!g.vocab.comp('effect')) throw new Refused('No durable effect pool')
  if (!effectsIn(g.vocab.docs).some((effect) => effect.name == handler)) {
    throw new Refused('No declared effect: ' + handler)
  }
  return g.apply([effectInvocation(handler, target)], { trusted: true })
}

/** The durable invocation patch, for a trusted writer already in a batch,
 * due at `next` (an ISO time) or at once. Its handler reads `args` as
 * `event.invocation.args`. */
export let effectInvocation = (
  handler: string,
  target: Eid,
  next?: string,
  args?: Record<string, unknown>,
): Bundle => ({
  entity: { eid: mint() },
  effect: {
    handler,
    target,
    kind: 'matched',
    state: 'pending',
    attempts: 0,
    generation: 0,
    at: new Date().toISOString(),
    ...next ? { next } : {},
    ...args ? { invocation: { args } } : {},
  },
})

// Pending with a full allowance, as a run no one has started: the pool claims
// it, counts attempts and backs off exactly as it does a new one. Due from
// now, so the time it lay failed is not counted as waiting (./times.ts).
let retried = (now: number) => ({
  state: 'pending',
  attempts: 0,
  next: new Date(now).toISOString(),
  error: null,
  waiting: null,
  lease_owner: null,
  lease_token: null,
  lease_expiry: null,
  resource: null,
})

/** The patch that puts a run back to pending with a fresh allowance, guarded
 * on the state it was read in (`was`, failed unless said), so a run a worker
 * has since touched is left alone. `now` is the time by the pool's clock. */
export let effectRetry = (
  run: Eid,
  was = 'failed',
  now: number = Date.now(),
): Bundle => ({
  entity: { eid: run },
  effect: retried(now),
  $was: { effect: { state: token(was) } },
})

// The transactions a hook owed a run in (`owe`), whose commit wakes the pool
// as a run written in the batch itself does (./registry.ts).
export let owing: WeakSet<object> = new WeakSet()

/** Owe one fresh invocation from a hook inside a write's own transaction (a
 * `commit` hook's `tx`), so the run commits or rolls back with the write that
 * owes it, due at `next` or at once. Its handler reads `args` as
 * `event.invocation.args`. */
export let owe = (
  tx: Tx,
  context: HookContext | undefined,
  handler: string,
  target: Eid,
  next?: string,
  args?: Record<string, unknown>,
): Entity[] | Promise<Entity[]> => {
  if (context?.transaction) owing.add(context.transaction)
  let run = effectInvocation(handler, target, next, args)
  // Dated as the write that owes it is.
  let at = context?.now?.()
  return tx.patch([
    at ? { ...run, effect: { ...run.effect as Comp, at } } : run,
  ])
}

/** The run `handler` is owed for work it reads from a queue of the store's
 * own, or undefined while one still to start will read what is owed now. One
 * under way may have read the queue already. The run stands on one lasting
 * entity, its own target, so owing it again adds no entity; while that run is
 * under way or failed, the next is a fresh one. */
export let onceOwed = (
  tx: Pick<Tx, 'read' | 'get'>,
  handler: string,
): Bundle | undefined | Promise<Bundle | undefined> => {
  let eid = standing(handler)
  return after(
    tx.read(line`.effect.handler=${handler}&.effect.state=pending`, {
      unordered: true,
    }, ['effect']),
    (runs) => {
      let waits = runs.some(({ effect }) => {
        let run = effect as Comp
        return !run.lease_owner && (!run.attempts || !!run.next)
      })
      if (waits) return
      return after(tx.get([eid], ['effect']), ([held]) => {
        let run = effectInvocation(handler, eid)
        if (!held?.effect) {
          return {
            ...run,
            entity: { eid },
            $was: { effect: { handler: token(null) } },
          }
        }
        return run
      })
    },
  )
}

/** Owe {@link onceOwed} from a hook inside a write's own transaction. */
export let oweOnce = (
  tx: Tx,
  context: HookContext | undefined,
  handler: string,
): Entity[] | Promise<Entity[]> =>
  after(onceOwed(tx, handler), (run) => {
    if (!run) return []
    if (context?.transaction) owing.add(context.transaction)
    let { $was: _, ...row } = run
    let at = context?.now?.()
    return tx.patch([
      at ? { ...row, effect: { ...row.effect as Comp, at } } : row,
    ])
  })
