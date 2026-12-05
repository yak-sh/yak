// A transcript's entries, read: what a page or a door showing a session reads,
// apart from the loop that runs one (./react.ts).
import { line, sub } from '@yaks/query'
import type { Bundle, Comp, Eid, Graph } from '@yaks/graph'
import { ENTRY, FORK } from './native.ts'
import { ordered, seqOf } from './state.ts'
import { UnknownSession } from './unknown.ts'

let comp = (b: Bundle, name: string) => b[name] as Comp | undefined

/** A transcript's entries: a fork's prefix from its parent up to the anchor,
 * then its own, in order. With `since`, read entries created at or after that
 * instant. */
export let transcript = async (
  g: Graph,
  session: Eid,
  since?: string,
): Promise<Bundle[]> => {
  let [self] = await g.read(
    line`.entity.eid=${session}&.session&.fields=${[
      'entity.eid',
      ...g.vocab.comp(FORK) ? [`${FORK}.from`] : [],
    ]}`,
  )
  if (!self) throw new UnknownSession(session)
  let own = await g.read(
    line`.${ENTRY}.session=${session}${
      sub(since == null ? line`` : line`&.created.at>=${since}`)
    }&*`,
  )
  let from = comp(self, FORK)?.from
  if (!from) return ordered(own)
  let [anchor] = await g.get([String(from)], [ENTRY])
  let parent = anchor && comp(anchor, ENTRY)
  if (!parent) return ordered(own)
  let inherited = await transcript(g, String(parent.session), since)
  return [
    ...inherited.filter((b) => seqOf(b) <= seqOf(anchor)),
    ...ordered(own),
  ]
}
