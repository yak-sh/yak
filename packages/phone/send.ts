// Sending a text kept in the graph: an entity wearing `text` and @yaks/mail's
// `deliver{to}` asks to be sent to the `phone{number}` of `deliver.to`. The
// effect runs after the write commits and writes the outcome back as
// `delivered` or `bounced`, the words a letter's outcome uses.
//
// Sending is at most once, as a letter's is: `deliver.tried` is claimed
// before the text reaches the sender, so a crash between the two leaves a
// text that is never handed over again. A sender's `Unsent` knows the text
// never left: the claim is given back and the run fails to be tried again.
// A sender's `Undeliverable` knows the text as written can never go, such as
// one its sender's budget cannot pay: it bounces with that reason, the
// writer's to read, and reports nothing, as a letter's does.
//
// A sender's `Unsure` does not know whether the text left, as when its
// provider's answer timed out. The text keeps its claim and is marked
// `deliver.unsure`; the run comes back every minute to ask the sender's
// `went` whether its provider lists it, and delivers it when it does. A text
// still unlisted after LOOK has its fault bounced and reported; it is never
// handed over again.

import type { Bundle, Comp, Entity, ReadTx } from '@yaks/graph'
import { Stale } from '@yaks/graph/errors'
import { token } from '@yaks/graph/sha256'
import { line } from '@yaks/query'
import type { Attempt, Handler } from '@yaks/effects'
import { Undeliverable, Unsent, Unsure } from '@yaks/host/senders'
import { OPTED_OUT } from './recipients.js'
import { returnPath } from './reply.ts'
import {
  Blocked,
  consented,
  Denied,
  type Receipt,
  type Sender,
  stoppedBy,
} from './text.ts'

/** How the effect is built. */
export type Texting = {
  /** what hands a text over */
  sender: Sender
  /** the clock, for a test to hold still */
  now?: () => string
}

let comp = (b: Bundle | undefined, name: string) =>
  b?.[name] as Comp | undefined

let get = async (tx: ReadTx, eid: string) => (await tx.get([eid]))[0]

let stopped = async (tx: ReadTx, number: string, from?: string) => {
  let replies = await tx.read(
    from
      ? line`.text.from=${number}&.text.to=${from}&.order=text.at&?doc`
      : line`.text.from=${number}&.order=text.at&?doc`,
  )
  return stoppedBy(replies.map((r) => String(comp(r, 'doc')?.body ?? '')))
}

/** Whether a text is still owed a send: it asks to go, was never handed to
 * a sender, and has no outcome. */
export let owed = (text: Bundle | undefined): boolean =>
  !!comp(text, 'text') && !!comp(text, 'deliver') &&
  comp(text, 'deliver')?.tried == null && !comp(text, 'delivered') &&
  !comp(text, 'bounced')

/** How long a text its sender was unsure of is looked for among what its
 * provider lists as sent, before it is called failed. */
export let LOOK = 60 * 60_000

// How often an unsure text is looked for again.
let AGAIN = 60_000

/** Whether a text was handed to a sender that could not say whether it took
 * it, and has no outcome yet: it is looked for, never handed over again. */
export let unsure = (text: Bundle | undefined): boolean =>
  !!comp(text, 'deliver')?.unsure && !comp(text, 'delivered') &&
  !comp(text, 'bounced')

// Come back to a run later without spending an attempt, where the pool
// lends a way; else fail it with a wait, which spends one.
let later = async (attempt: Attempt | undefined, why: string) => {
  if (attempt?.defer) return await attempt.defer(AGAIN, why)
  throw new Unsent(why, AGAIN)
}

/**
 * The `text_post` handler: hand an outbound text to the sender and write
 * back what became of it. A {@link Blocked} or `Undeliverable` text is
 * bounced with its reason and reports nothing; any other refusal is bounced
 * and thrown, so the host's reporter hears it.
 */
export let sending =
  ({ sender, now = () => new Date().toISOString() }: Texting): Handler =>
  async (event, tx, write, attempt) => {
    let entity: Entity = event.entity
    let text = await get(tx, entity.eid)
    let deliver: Comp = comp(text, 'deliver') ?? {}
    let said: Comp = comp(text, 'text') ?? {}
    let settle = (out: Record<string, Comp>) => write([{ entity, ...out }])
    let bounce = (reason: string) =>
      settle({ bounced: { at: now(), reason: reason.slice(0, 500) } })
    let fault = (why: string) =>
      bounce(
        `This text could not be sent because of a fault on our side, which has been reported. (${why})`,
      )
    let delivered = (to: string, receipt: Receipt) =>
      settle({
        text: {
          to,
          ...(receipt.via ? { via: receipt.via } : {}),
          ...(receipt.from ? { from: receipt.from } : {}),
          ...(receipt.id ? { message_id: receipt.id } : {}),
        },
        delivered: { at: now() },
      })
    let body = String(comp(text, 'doc')?.body ?? '')
    if (unsure(text)) {
      let to = String(said.to ?? '')
      let asked = {
        to,
        text: body,
        ...(said.from ? { from: String(said.from) } : {}),
      }
      let receipt = await sender.went?.(asked, String(deliver.tried))
        .catch((error) => {
          if (error instanceof Unsent) return null
          throw error
        }) ?? null
      if (receipt) return await delivered(to, receipt)
      let since = Date.parse(String(deliver.unsure))
      if (Date.parse(now()) - since < LOOK) {
        return await later(attempt, 'looking for it among the texts sent')
      }
      let why = `its provider never listed it as sent within ${
        LOOK / 60_000
      } minutes of not answering, and it was not sent again`
      await fault(why)
      throw new Error(`text ${entity.eid}: ${why}`)
    }
    if (!owed(text)) return
    let recipient = await get(tx, String(deliver.to ?? ''))
    let path = said.reply_to == deliver.to ? returnPath(recipient) : undefined
    if (
      said.reply_to && (!path || said.from != path.from || said.via != path.via)
    ) {
      return await bounce('The incoming text no longer matches its reply.')
    }
    let to = path?.to ?? String(comp(recipient, 'phone')?.number ?? '')
    if (said.to && said.to != to) {
      return await bounce('The recipient no longer has this number on file.')
    }
    if (!to) {
      await bounce(`no phone number on file for ${deliver.to}`)
      throw new Error(`text ${entity.eid}: no number for ${deliver.to}`)
    }
    // Sending requires consent. One direct answer can use the incoming text
    // itself, and a STOP on its line still leaves it bounced.
    if (said.to && await stopped(tx, to, path?.from)) {
      return await bounce(OPTED_OUT)
    }
    if (!path && !await consented(tx, String(deliver.to))) {
      return await bounce(
        said.to
          ? 'This number has not agreed to texts.'
          : `${deliver.to} has not agreed to texts: no sms_consent is kept for them`,
      )
    }
    let stamp = now()
    try {
      await write([{
        entity,
        deliver: { tried: stamp, waiting: null },
        $was: { deliver: { tried: token(deliver.tried) } },
      }])
    } catch (error) {
      // Another run claimed it first.
      if (error instanceof Stale && error.eid == entity.eid) return
      throw error
    }
    let receipt
    try {
      receipt = await sender.send({
        to,
        text: body,
        ...(said.from ? { from: String(said.from) } : {}),
      })
    } catch (error) {
      if (error instanceof Unsure && sender.went) {
        await write([{ entity, text: { to }, deliver: { unsure: now() } }])
        return await later(attempt, error.message)
      }
      if (error instanceof Unsent) {
        await write([{
          entity,
          deliver: { tried: null, waiting: error.message.slice(0, 240) },
          $was: { deliver: { tried: token(stamp) } },
        }])
        throw error
      }
      let why = error instanceof Error ? error.message : String(error)
      let expected = error instanceof Blocked ||
        error instanceof Undeliverable
      // Only a carrier's no, a text that can never go and a refused key are
      // said as they are; any other failure is ours, reported below, and
      // said so.
      await (expected || error instanceof Denied ? bounce(why) : fault(why))
      if (expected) return
      throw error
    }
    await delivered(to, receipt)
  }
