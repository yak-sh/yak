// Explicitly owed work uses the same durable rows as declared graph triggers.
import { type Access, type Bundle, type Eid, mint } from '@yaks/graph'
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

/** The durable invocation patch, for a trusted writer already in a batch. */
export let effectInvocation = (
  handler: string,
  target: Eid,
  at = new Date().toISOString(),
): Bundle => ({
  entity: { eid: mint() },
  effect: {
    handler,
    target,
    kind: 'matched',
    state: 'pending',
    attempts: 0,
    generation: 0,
    at,
  },
})
