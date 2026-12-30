// A provider's signed delivery receipt updates the same neutral letter the
// sender wrote. A missing letter is an error to retry: an Operator may still be
// committing it when the provider calls back. The provider's plugin owns the
// route that verifies a receipt (@yaks/resend `./routes`). A deleted letter
// has nothing left to update: a late receipt acknowledges its tombstone.
import type { Bundle, Comp, Graph } from '@yaks/graph'
import { dead } from '@yaks/graph/bundle'
import { token } from '@yaks/graph/sha256'
import type { Delivery } from '@yaks/host/senders'
import { sendable } from './addr.ts'

/** Whether a letter reached its transport, whatever became of it since. */
export let handed = (row: Bundle): boolean =>
  !!row.delivered || !!(row.deliver as Comp | undefined)?.accepted

/** The validated envelope values the transport files after handing off
 * an outbound letter. Other fields can carry words from outside. */
export let deliveryField = (
  row: Bundle,
  [comp, prop, ...rest]: string[],
): boolean => {
  if (!handed(row) || comp != 'mail' || rest.length) return false
  let mail = row.mail as Comp | undefined
  return prop == 'to' && typeof mail?.to == 'string' && sendable(mail.to) ||
    prop == 'message_id' && typeof mail?.message_id == 'string' &&
      /^[\w.-]+@[\w.-]+$/.test(mail.message_id)
}

let same = (a: unknown, b: string) =>
  String(a).trim().toLowerCase() == b.trim().toLowerCase()

/** The failure to report where a provider took a letter and never sent it: the
 * address is blocked there, or the provider failed. A mail server's refusal of
 * an address is none of ours. */
export let unsent = (found: Delivery): Error | undefined =>
  found.outcome == 'bounced' && !found.refused
    ? new Error(`A letter was taken and never sent: ${found.reason}`)
    : undefined

// Whether the letter's own reader is among `said`. The send writes the address
// it used once the provider answers, and a receipt can come sooner.
let reads = async (
  graph: Pick<Graph, 'get'>,
  letter: Bundle,
  said: string[],
): Promise<boolean> => {
  let to = (letter.mail as Comp).to
  if (!to) {
    let recipient = (letter.deliver as Comp | undefined)?.to
    let [row] = recipient ? await graph.get([String(recipient)]) : []
    to = (row?.email as Comp | undefined)?.address
  }
  return !to || said.some((one) => same(one, String(to)))
}

/** Apply what a provider said of a letter to the row the sender wrote.
 *
 * A bounce is the last word: it takes `delivered` off, and nothing said after
 * it, or out of order, puts it back. A letter's copies (`cc`, `bcc`) are told
 * of under the same letter, and say nothing of whether its reader has it.
 * Answers whether this changed what became of the letter. */
export let receipted = async (
  graph: Pick<Graph, 'get' | 'apply'>,
  found: Delivery,
): Promise<boolean> => {
  let [letter] = await graph.get([found.letter])
  if (letter && dead(letter)) return false
  if (!letter?.mail) {
    throw new Error('The delivery receipt awaits its recorded letter')
  }
  let mail = letter.mail as Comp
  if (mail.message_id && found.id && mail.message_id != found.id) {
    throw new Error('The receipt disagrees with the recorded Message-ID')
  }
  let theirs = !found.outcome || !found.to ||
    await reads(graph, letter, found.to)
  let said = theirs ? outcome(letter, found) : undefined
  let named = !mail.message_id && found.id
    ? { mail: { message_id: found.id } }
    : undefined
  if (!said && !named) return false
  await graph.apply([{
    entity: letter.entity,
    ...named,
    ...said,
    $was: {
      entity: { eid: token(letter.entity.eid) },
      ...said ? { bounced: { at: token(null) } } : {},
    },
  }], { trusted: true })
  return !!said
}

// What an outcome writes, or nothing where the letter already says it or
// something later.
let outcome = (
  letter: Bundle,
  found: Delivery,
): Partial<Bundle> | undefined => {
  let at = found.at
    ? new Date(found.at).toISOString()
    : new Date().toISOString()
  let waiting = (letter.deliver as Comp | undefined)?.waiting
  let settled = letter.delivered || letter.bounced
  if (letter.bounced) return
  if (found.outcome == 'bounced') {
    return {
      delivered: null,
      bounced: {
        at,
        reason: found.reason ?? 'The letter did not arrive.',
        ...found.refused ? { refused: true } : {},
      },
      ...waiting ? { deliver: { waiting: null } } : {},
    }
  }
  if (found.outcome == 'complained') {
    return letter.complained ? undefined : { complained: { at } }
  }
  if (settled) return
  if (found.outcome == 'delivered') {
    return {
      delivered: { at },
      ...waiting ? { deliver: { waiting: null } } : {},
    }
  }
  if (found.outcome == 'delayed' && letter.deliver && waiting != found.reason) {
    return { deliver: { waiting: found.reason } }
  }
}
