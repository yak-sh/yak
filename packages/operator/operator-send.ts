/**
 * Words sent to the Operator from a screen of yaks.app, as the rows its
 * store's `/apply` takes them in (yaks.app's operator-api.ts): the item with
 * how it came and the screen it was written on (./operator-arrival.ts), its
 * files as attachments, and the drafts the words spend.
 *
 * Only the platform writes these, for the person: it has just kept the bytes
 * the attachments name, where a browser could name anybody's by their hash.
 *
 * @module
 */
import {
  type Attached,
  attachmentOf,
  attachmentRows,
} from '@yaks/blob/attachment'
import type { Bundle, Comp } from '@yaks/graph'
import type { ReplyReference } from './entry-actions.ts'
import { arrivalOf, SCREENS } from './operator-arrival.ts'
import { replyMark } from './operator-source.ts'

/** What is sent: the item's eid, the words, how they came and from where. */
export type Sending = {
  id: string
  say: string
  request: { channel: string } & Record<string, unknown>
  files?: Attached[]
  replyTo?: ReplyReference
  draft?: Bundle[]
}

/** The write that sends it, as `person`'s.
 *
 * ```ts
 * import { equal } from '@yaks/testing'
 * let sending = {
 *   id: 'i1',
 *   say: 'Hello',
 *   request: { channel: 'chat', app: 'recipes' },
 *   files: [{ name: 'a.pdf', media_type: 'application/pdf', address: 'f', size: 3 }],
 *   replyTo: { id: 'e1', text: 'Which one?' },
 *   draft: [{ entity: { eid: 'd1' }, draft: { place: 'operator', text: '' } }],
 * }
 * equal(sendAsked(operatorSend('ada', sending)), sending)
 * equal(sendAsked([{ entity: { eid: 'i1' }, doc: { body: 'Hello' } }]), undefined)
 * let failed = { id: 'i2', say: 'Fix it', request: { channel: 'error', app: 'a1', about: 'b1' } }
 * equal(sendAsked(operatorSend('ada', failed)), failed)
 * let texted = { ...sending, request: { channel: 'text', address: '+12695550142' } }
 * equal(sendAsked(operatorSend('ada', texted)), undefined)
 * ```
 */
export let operatorSend = (
  person: string,
  { id, say, request, files = [], replyTo, draft = [] }: Sending,
): Bundle[] => [
  {
    entity: { eid: id },
    ...arrivalOf({ ...request, person }),
    ...replyMark(replyTo),
    doc: { body: say },
  },
  ...attachmentRows(id, files),
  ...draft,
]

let replied = (row: Bundle): ReplyReference | undefined => {
  let mark = row.operator_reply as Comp | undefined
  return mark && {
    id: String(mark.about ?? mark.to),
    text: String(mark.quote),
    ...mark.about ? { entity: true as const } : {},
  }
}

/** The files `rows` attach to the entity `id`, in order. */
export let filesIn = (id: string, attached: Bundle[]): Attached[] => {
  let rows = new Map(
    attached.flatMap((b) => b.entity ? [[b.entity.eid, b]] : []),
  )
  let files: Attached[] = []
  for (let use; (use = rows.get(attachmentOf(id, files.length))?.attachment);) {
    let { artifact, message: _, ...file } = use as Comp
    let size = (rows.get(String(artifact))?.artifact as Comp | undefined)?.size
    files.push(
      {
        ...file,
        address: String(artifact),
        ...size == null ? {} : { size },
      } as Attached,
    )
  }
  return files
}

/** What `bundles` send, when their first row is words from a screen, or an
 * app's failure for the Operator to repair (@yaks/platform/app-recovery). A text or
 * a call comes by its own door, which knows the number it came from. */
export let sendAsked = (bundles: Bundle[]): Sending | undefined => {
  let [item, ...rest] = bundles
  let came = item?.operator_arrival as Comp | undefined
  let id = item?.entity?.eid
  let channel = String(came?.channel)
  if (!id || !SCREENS.has(channel) && channel != 'error') return
  let files = filesIn(id, rest)
  let replyTo = replied(item)
  let draft = rest.filter((b) => b.draft)
  return {
    id,
    say: String((item.doc as Comp | undefined)?.body ?? ''),
    request: {
      ...item.operator_screen as Comp | undefined,
      ...came,
    } as Sending['request'],
    ...files.length ? { files } : {},
    ...replyTo ? { replyTo } : {},
    ...draft.length ? { draft } : {},
  }
}
