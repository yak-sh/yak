// Explicitly owed work uses the same durable rows as declared graph triggers.
import {
  type Access,
  type Bundle,
  type Eid,
  type Entity,
  mint,
  type Tx,
} from '@yaks/graph'
import type { HookContext } from '@yaks/graph/plugin'
import { Refused } from '@yaks/graph/errors'
import { effectsIn } from '@yaks/vocab'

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
 * due at `next` (an ISO time) or at once. */
export let effectInvocation = (
  handler: string,
  target: Eid,
  next?: string,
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
  },
})

// The transactions a hook owed a run in (`owe`), whose commit wakes the pool
// as a run written in the batch itself does (./registry.ts).
export let owing: WeakSet<object> = new WeakSet()

/** Owe one fresh invocation from a hook inside a write's own transaction (a
 * `commit` hook's `tx`), so the run commits or rolls back with the write that
 * owes it, due at `next` or at once. */
export let owe = (
  tx: Tx,
  context: HookContext | undefined,
  handler: string,
  target: Eid,
  next?: string,
): Entity[] | Promise<Entity[]> => {
  if (context?.transaction) owing.add(context.transaction)
  return tx.patch([effectInvocation(handler, target, next)])
}
