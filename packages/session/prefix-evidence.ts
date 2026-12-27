import { once } from '@yaks/fp'
import type { Bundle, Comp, Eid, Graph } from '@yaks/graph'
import {
  comparable,
  comparePrefix,
  type KeptPrefix,
  keptPrefix,
  type Prefix,
  type PrefixAttempt,
  type PrefixComparison,
  sharedBlocks,
  type Usage,
} from '@yaks/model'

/** An attempt as an ask keeps it. */
export type KeptAttempt = Omit<PrefixAttempt, 'prefix'> & {
  prefix?: KeptPrefix
  comparison: PrefixComparison
}
type Sent = { ask: Eid; prefix: KeptPrefix }

// Named at the first ask: a Worker refuses randomness while a module loads.
let worker = once(() => crypto.randomUUID())

// How many earlier requests a difference is looked for in. Only a request
// that changed something it had already sent reads past the first.
const REACH = 256

// The whole requests sent before one, newest first: an ask's own, then those
// of the ask it was compared with. One kept before `tail` was is no evidence.
let earlier = async function* (
  g: Pick<Graph, 'get'>,
  ask: Eid | undefined,
): AsyncGenerator<Sent> {
  for (let i = 0; ask && i < REACH; i++) {
    let [row] = await g.get([ask], ['prefix_evidence'])
    let evidence = row?.prefix_evidence as Comp | undefined
    let attempts = (evidence?.attempts ?? []) as KeptAttempt[]
    for (let { prefix } of attempts.toReversed()) {
      if (prefix?.tail && !prefix.continued) yield { ask, prefix }
    }
    ask = evidence?.before as Eid | undefined
  }
}

let counts = (usage: Usage | undefined) =>
  usage && {
    input_tokens: usage.input_tokens,
    cached_tokens: usage.cached_tokens,
    cache_write_tokens: usage.cache_write_tokens,
  }

/** What an ask keeps of the requests it made (`prefix_evidence`): each one's
 * difference from the whole request sent before it, which for a fork's first
 * is its parent's. Several requests keep a count each; a lone one's is the
 * ask's `usage`. */
export let prefixEvidence = async (
  g: Pick<Graph, 'get'>,
  preceding: Bundle | undefined,
  observed: PrefixAttempt[],
): Promise<Comp> => {
  let before = preceding?.entity.eid
  let sent: Sent[] = []
  let older = earlier(g, before)
  let reach = async (i: number): Promise<Sent | undefined> => {
    if (i < sent.length) return sent[i]
    let { value } = await older.next()
    if (value) sent.push(value)
    return value
  }
  let compared = async (prefix: Prefix | undefined) => {
    let last = await reach(0)
    if (!last || !prefix || !comparable(last.prefix, prefix)) {
      return { kept: 0, comparison: comparePrefix(last?.prefix, prefix) }
    }
    let shared: number | undefined, under: number | undefined
    for (let i = 0, at: Sent | undefined = last; at; at = await reach(++i)) {
      shared = sharedBlocks(prefix, at.prefix)
      if (shared != null) break
      under = at.prefix.kept
    }
    return {
      kept: shared ?? 0,
      comparison: comparePrefix(last.prefix, prefix, shared, under),
    }
  }
  before = (await reach(0))?.ask ?? before
  let attempts: KeptAttempt[] = []
  for (let { prefix, usage, ...attempt } of observed) {
    let { kept, comparison } = await compared(prefix)
    let keeping = prefix && keptPrefix(prefix, kept)
    attempts.push({
      ...attempt,
      ...observed.length > 1 && usage ? { usage: counts(usage) } : {},
      ...keeping ? { prefix: keeping } : {},
      comparison,
    } as KeptAttempt)
    if (keeping && !keeping.continued) {
      sent.unshift({ ask: '' as Eid, prefix: keeping })
    }
  }
  return { ...before ? { before } : {}, worker: worker(), attempts }
}
