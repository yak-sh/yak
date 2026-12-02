import type { Bundle, Comp, Eid, Graph } from '@yaks/graph'
import { derivedEid } from '@yaks/graph/identity'
import { line } from '@yaks/query'
import { given } from './answer.ts'
import { overheard } from './child-notice.ts'
import { seqOf } from './state.ts'

let part = (b: Bundle | undefined, name: string) =>
  b?.[name] as Comp | undefined

/** The latest request inside a fork's frozen prefix. */
export let forkRequest = (parent: Eid, anchor: Bundle, entries: Bundle[]) => {
  let request = entries.findLast((b) =>
    seqOf(b) <= seqOf(anchor) && part(b, 'entry')?.session == parent &&
    given(b) && !b.prompt
  )
  return request?.system || request?.delivery ? undefined : request
}

/** Where a fork's answer goes: the parent session, the request it answers,
 * the child's last entry, and whether the parent has spoken since. */
export type ForkAnswer = {
  parent: Eid
  input: Bundle
  mark: Bundle
  earlier: boolean
}

/** A fork's answer is a passive receipt in the same conversation as its request. */
export let forkAnswer = async (
  g: Graph,
  child: Bundle,
  output?: Bundle,
): Promise<ForkAnswer | undefined> => {
  let request = part(child, 'fork')?.request
  if (typeof request != 'string') return
  let session = child.entity.eid
  let [[input], [mark]] = await Promise.all([
    g.get([request], ['content', 'entry', 'intake', 'channel']),
    output ? [output] : g.read(
      line`.entry.session=${session} .order=-entry.seq .limit=1 .fields=entity.eid,stop`,
    ),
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
