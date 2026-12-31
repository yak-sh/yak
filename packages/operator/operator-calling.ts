/**
 * A tool called in a space's Operator (operator_chat, session_spawn, the
 * conversation tools, the work tools), written through its store's `/apply`
 * (yaks.app's operator-api.ts) as `call{to, args}` with the files kept for its
 * words, and answered with its `result`, whose `content` is the value as JSON.
 * Only the kernel writes one: it says who calls, and has kept the bytes the
 * files name.
 *
 * @module
 */
import { type Attached, attachmentRows } from '@yaks/blob/attachment'
import type { Outside } from '@yaks/connector/person-said'
import type { Bundle } from '@yaks/graph'
import { derivedEid } from '@yaks/graph/identity'
import { filesIn } from './operator-send.ts'

/** A call: its eid, the tool, its arguments, the files sent with it, and the
 * conversation outside yaks.app it came from. */
export type Calling = {
  id: string
  to: string
  args: Record<string, unknown>
  files?: Attached[]
  talk?: Outside
}

/** The tools a call can be sent to again under its one id: they read, or take
 * in the person's words, which the id names (./operator-called.ts), so words
 * already taken in are not said twice. */
export let REPEATABLE: ReadonlySet<string> = new Set([
  'operator_chat',
  'conversation_start',
  'conversation_send',
  'conversation_read',
  'conversation_recent',
])

/** The write that makes it.
 *
 * ```ts
 * import { equal } from '@yaks/testing'
 * let calling = { id: 'c1', to: 'operator_chat', args: { say: 'Hello' } }
 * equal(callingAsked(operatorCalling(calling)), calling)
 * equal(callingAsked([{ entity: { eid: 'c1' }, doc: {} }]), undefined)
 * ```
 */
export let operatorCalling = (
  { id, to, args, files = [], talk }: Calling,
): Bundle[] => [
  { entity: { eid: id }, call: { to, args, ...talk ? { talk } : {} } },
  ...attachmentRows(id, files),
]

/** What `bundles` call, when their first row is a call and nothing else. */
export let callingAsked = (bundles: Bundle[]): Calling | undefined => {
  let [b, ...rest] = bundles
  let { to, args, talk } = (b?.call ?? {}) as Partial<Calling>
  let id = b?.entity?.eid
  if (
    !id || typeof to != 'string' || !to ||
    !Object.keys(b).every((k) => k == 'entity' || k == 'call')
  ) return undefined
  let files = filesIn(id, rest)
  return {
    id,
    to,
    args: args ?? {},
    ...files.length ? { files } : {},
    ...talk ? { talk } : {},
  }
}

/** The row it is answered with.
 *
 * ```ts
 * import { equal } from '@yaks/testing'
 * equal(calledOf([calledRow('c1', { text: 'Done' })]), { text: 'Done' })
 * ```
 */
export let calledRow = (id: string, value: unknown): Bundle => ({
  entity: { eid: derivedEid(`operator-called|${id}`) },
  result: { call: id },
  content: { body: JSON.stringify(value) },
})

/** What it answered, off that row. */
export let calledOf = ([row]: Bundle[]): unknown =>
  JSON.parse(String((row.content as { body: string }).body))
