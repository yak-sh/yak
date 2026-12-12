import type { Bundle, Comp } from '@yaks/graph'
import { derivedEid } from '@yaks/graph/identity'

let number = (value: unknown): value is string =>
  typeof value == 'string' && /^\+[1-9]\d{7,14}$/.test(value)

/** The path back to the author of a received, one-to-one SMS. */
export let returnPath = (
  arrival: Bundle | undefined,
): { from: string; to: string; via: string } | undefined => {
  let text = arrival?.text as Comp | undefined
  if (
    arrival?.deliver || !text?.at || !text.message_id || text.rcs ||
    !number(text.from) || !number(text.to) || text.from == text.to ||
    typeof text.via != 'string' || !text.via
  ) return
  return { to: text.from, from: text.to, via: text.via }
}

export let replyEid = (arrival: Bundle): string =>
  derivedEid(`text reply ${arrival.entity.eid}`)

/** One answer to this arrival, bound to the inbound SMS and its return path. */
export let replyText = (arrival: Bundle, body: string): Bundle | undefined => {
  let path = returnPath(arrival)
  if (!path) return
  let id = arrival.entity.eid
  return {
    entity: { eid: replyEid(arrival) },
    doc: { body },
    text: { ...path, reply_to: id },
    deliver: { to: id },
    $was: { doc: { body: null } },
  }
}
