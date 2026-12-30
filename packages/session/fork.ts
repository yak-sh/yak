import type { Bundle, Comp, Eid, Graph } from '@yaks/graph'
import { derivedEid } from '@yaks/graph/identity'
import { line, sub } from '@yaks/query'
import { given, said } from './answer.ts'
import { overheard } from './child-notice.ts'
import { context, lines } from './compact.ts'
import { elide, elidedBefore } from './pruning.ts'
import { openOf } from './reach.ts'
import type { Step } from './react.ts'
import { pastCache, seqOf, textOf } from './state.ts'

let part = (b: Bundle | undefined, name: string) =>
  b?.[name] as Comp | undefined

/** Prose a model gave while its fork still has work. A tool step can carry
 * an output with prose alongside its result, so only a model step speaks.
 *
 * ```ts
 * import { equal } from '@yaks/testing'
 * import { forkProgress } from './fork.ts'
 * let words = { entity: { eid: 'draft' }, output: {}, content: { body: 'On it.' } }
 * equal(forkProgress({ did: 'asked', status: 'running', added: [words] }), words)
 * equal(forkProgress({ did: 'ran', status: 'running', added: [words] }), undefined)
 * ```
 */
export let forkProgress = (step: Step): Bundle | undefined =>
  step.did == 'asked' && step.status == 'running'
    ? step.added.findLast((b) => said(b) && !!textOf(b).trim())
    : undefined

/** Whose the history a fork inherits is, said in the words that open it: they
 * follow the prefix its parent cached, where a label on each inherited line
 * would change that prefix and have the whole of it written again. */
export let INHERITED =
  'The replies and tool calls above this message were made by your parent session, not by you.'

// Words as a quote of them is matched: case and spacing aside.
let plain = (text: string) => text.toLowerCase().replace(/\s+/g, ' ').trim()

/** The request a fork takes inside its frozen prefix: the latest, or where
 * the person's `ask` is quoted, the latest of their messages that holds it.
 * Two asks given before the parent answered either are both in the prefix,
 * so a fork for the earlier one names its words. The platform's own words
 * (`system`) are no one's request, unless the host owes them an answer
 * (`owed`).
 *
 * ```ts
 * import { equal } from '@yaks/testing'
 * import { forkRequest } from './fork.ts'
 * let said = (eid: string, seq: number, body: string) =>
 *   ({ entity: { eid }, entry: { session: 'c', seq }, content: { body } })
 * let rename = said('rename', 1, 'Rename Card Box to Flash Cards.')
 * let piper = said('piper', 2, 'Add John Piper to Church History.')
 * let entries = [rename, piper]
 * equal(forkRequest('c', piper, entries), piper)
 * equal(forkRequest('c', piper, entries, 'rename card box'), rename)
 * equal(forkRequest('c', piper, entries, 'words nobody said'), piper)
 * let handed = { ...said('handed', 3, 'Add a page.'), system: {} }
 * equal(forkRequest('c', handed, [handed]), undefined)
 * equal(forkRequest('c', handed, [handed], undefined, () => true), handed)
 * ```
 */
export let forkRequest = (
  parent: Eid,
  anchor: Bundle,
  entries: Bundle[],
  ask?: string,
  owed: (input: Bundle) => boolean = () => false,
) => {
  let asks = (b: Bundle) => !b.delivery && (!b.system || owed(b))
  let requests = entries.filter((b) =>
    seqOf(b) <= seqOf(anchor) && part(b, 'entry')?.session == parent &&
    given(b) && !b.prompt
  )
  let quoted = ask && plain(ask)
  let request = (quoted &&
    requests.findLast((b) => asks(b) && plain(textOf(b)).includes(quoted))) ||
    requests.at(-1)
  return request && asks(request) ? request : undefined
}

/** The inherited prompt for a fork that began on a confirmed cold turn.
 * Judge expiry at the first ask for the input, before that ask warms it. */
export let coldFork = (
  entries: Bundle[],
  parent: Eid,
  request: Bundle,
  anchor: Bundle,
) => {
  let seqs = new Map(entries.map((b) => [b.entity.eid, seqOf(b)]))
  let first = entries.find((b) =>
    b.ask && part(b, 'entry')?.session == parent &&
    (seqs.get(String(part(b, 'ask')?.through)) ?? 0) >= seqOf(request)
  )
  let at = Date.parse(String(part(first, 'created')?.at ?? ''))
  if (
    !first || !Number.isFinite(at) || !pastCache(
      entries.filter((b) => seqOf(b) < seqOf(first)),
      parent,
      at,
    )
  ) return
  let inherited = entries.filter((b) => seqOf(b) <= seqOf(anchor))
  let before = Number(
    part(first, 'ask')?.elided_before ??
      elidedBefore(inherited, parent),
  )
  return {
    before,
    visible: new Set(
      lines(elide(context(inherited), before)).map((b) => b.entity.eid),
    ),
  }
}

/** Where a fork's answer goes: the parent session, the request it answers,
 * the child's last entry, and whether the parent has spoken since. */
export type ForkAnswer = {
  parent: Eid
  input: Bundle
  mark: Bundle
  earlier: boolean
}

/** The entry that ended the work, not a context checkpoint kept after it. */
export let forkMark = async (g: Graph, session: Eid) =>
  (await g.read(
    line`.entry.session=${session}&!checkpoint&.order=-entry.seq&.limit=1&*`,
  ))[0]

/** A fork's answer is a passive receipt in the same conversation as its request. */
export let forkAnswer = async (
  g: Graph,
  child: Bundle,
  output?: Bundle,
): Promise<ForkAnswer | undefined> => {
  let request = part(child, 'fork')?.request
  if (typeof request != 'string') return
  let session = child.entity.eid
  let [[input], mark] = await Promise.all([
    g.get([request], ['content', 'entry', 'intake', 'channel']),
    output ?? forkMark(g, session),
  ])
  let parent = part(input, 'entry')?.session
  if (!input || typeof parent != 'string' || !mark) return
  let [later] = await g.read(
    line`.entry.session=${parent} .entry.seq>${
      seqOf(input)
    } .intake !system !notice .limit=1 .fields=entity.eid`,
  )
  return { parent, input, mark, earlier: !!later }
}

/** Record the answer as the child's delivery. The parent can read it without waking. */
export let forkReceipt = async (
  g: Graph,
  child: Eid,
  { parent, mark }: ForkAnswer,
  text: string,
  by: Eid,
  outcome?: 'settled' | 'failed' | 'stopped',
): Promise<Bundle> => ({
  entity: { eid: derivedEid(`delivery:${child}:${mark.entity.eid}`) },
  entry: { session: parent },
  notice: { child },
  delivery: { child, through: mark.entity.eid, ...outcome ? { outcome } : {} },
  output: {},
  content: { body: text },
  ...await overheard(g, child) ? { heard: {} } : {},
  $actor: { by, via: child },
})

/** The last entry of `session` before a response still being written or a
 * call not yet answered: a fork from it inherits a prefix nothing changes.
 * Nothing where the session has no such entry. */
export let settledEntry = async (
  g: Graph,
  session: Eid,
): Promise<Bundle | undefined> => {
  let [active] = await g.read(
    line`.entry.session=${session}&.attempt.by&.order=entry.seq&.limit=1&.fields=entry.seq`,
  )
  let calls = await openOf(g, session)
  let sources = [...new Set(calls.map((b) => String(part(b, 'call')?.source)))]
  let asks = await g.get(sources, ['entry'])
  let floor = Math.min(...[...asks, ...active ? [active] : []].map(seqOf))
  let before = Number.isFinite(floor) ? line`&.entry.seq<${floor}` : line``
  let [entry] = await g.read(
    line`.entry.session=${session}${
      sub(before)
    }&.order=-entry.seq&.limit=1&.fields=entity.eid`,
  )
  return entry
}
