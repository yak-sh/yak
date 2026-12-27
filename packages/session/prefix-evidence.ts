import { once } from '@yaks/fp'
import type { Bundle, Comp, Graph } from '@yaks/graph'
import { comparePrefix, type Prefix, type PrefixAttempt } from '@yaks/model'

// Named at the first ask: a Worker refuses randomness while a module loads.
let worker = once(() => crypto.randomUUID())
let namespace = (row: Bundle | undefined) => {
  let using = row?.using as Comp | undefined
  return [using?.provider, using?.account]
}

export let prefixEvidence = async (
  g: Pick<Graph, 'get'>,
  ask: Bundle,
  before: Bundle | undefined,
  observed: PrefixAttempt[],
): Promise<Comp> => {
  let prior: Prefix | undefined
  if (before && observed.length) {
    let [row] = await Promise.resolve().then(() =>
      g.get([before.entity.eid], ['prefix_evidence'])
    ).catch(() => [])
    let attempts = (row?.prefix_evidence as Comp | undefined)?.attempts as
      | PrefixAttempt[]
      | undefined
    // The next ask follows the last request, not a matching-looking one
    // earlier in the preceding step. No bytes for that request means unknown.
    prior = attempts?.at(-1)?.prefix
  }
  let moved = before &&
    namespace(before).some((v, i) => v !== namespace(ask)[i])
  let attempts = observed.map((attempt, i) => {
    let comparison = comparePrefix(prior, attempt.prefix)
    prior = attempt.prefix
    return {
      ...attempt,
      comparison: i == 0 && moved
        ? { ...comparison, relation: 'namespace' }
        : comparison,
    }
  })
  return { before: before?.entity.eid, worker: worker(), attempts }
}
