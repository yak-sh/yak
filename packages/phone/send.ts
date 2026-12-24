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
import { claim, early, record, release, unclaimed } from '@yaks/mail/delivery'
import { line } from '@yaks/query'
import type { Attempt, Handler } from '@yaks/effects'
import { Undeliverable, Unsent, Unsure } from '@yaks/host/senders'
import { OPTED_OUT } from './recipients.js'
import { confirmed } from './received.ts'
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
  /** A host that keeps consent in a separate directory resolves the number
   * the person still agrees to be texted at on each attempt. */
  agreed?: (person: string) => Promise<string | undefined>
  /** the clock, for a test to hold still */
  now?: () => string
  /** where a provider's own words about a refused text go, for the log; the
   * text's outcome, which a person reads, never carries them */
  report?: (error: unknown) => unknown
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
  !!comp(text, 'text') && unclaimed(text)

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

// What a text reads when its provider refused the settings it was sent with.
// The provider's own words are thrown, which the host's reporter hears.
let REFUSED_SETTINGS =
  'The text did not leave: the text service refused its settings.'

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
export let sending = (
  { sender, agreed, now = () => new Date().toISOString(), report }: Texting,
): Handler =>
async (event, tx, write, attempt) => {
  let entity: Entity = event.entity
  let text = await get(tx, entity.eid)
  let deliver: Comp = comp(text, 'deliver') ?? {}
  let said: Comp = comp(text, 'text') ?? {}
  let settle = (out: Record<string, Comp>) =>
    record(write, { entity, ...out }, attempt)
  let bounce = (reason: string) =>
    settle({ bounced: { at: now(), reason: reason.slice(0, 500) } })
  let fault = () =>
    bounce(
      'A fault on our side was reported. We couldn’t confirm delivery. Check with the recipient before sending again.',
    )
  // The provider's words go to the log. A log that fails is thrown after the
  // outcome is written, where the host's reporter hears it.
  let told = async (error: unknown): Promise<unknown> => {
    try {
      await report?.(error)
      return undefined
    } catch (why) {
      return why
    }
  }
  let delivered = (to: string, receipt: Receipt) =>
    settle({
      text: {
        to,
        ...(receipt.via ? { via: receipt.via } : {}),
        ...(receipt.from ? { from: receipt.from } : {}),
        ...(receipt.id ? { message_id: receipt.id } : {}),
        ...(receipt.sent != null ? { cut: true } : {}),
      },
      delivered: { at: now() },
    })
  let body = String(comp(text, 'doc')?.body ?? '')
  let control = confirmed(entity.eid, said, body)
  let envelope = {
    text: body,
    ...(said.from ? { from: String(said.from) } : {}),
    ...control
      ? { confirmation: { ...said.via ? { via: String(said.via) } : {} } }
      : {},
  }
  if (unsure(text)) {
    let to = String(said.to ?? '')
    let asked = { to, ...envelope }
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
    await fault()
    throw new Error(`text ${entity.eid}: ${why}`)
  }
  if (!owed(text)) return
  if (await early(text, attempt, Date.parse(now()))) return
  let person = String(deliver.to ?? '')
  let recipient = agreed || control ? undefined : await get(tx, person)
  let path = said.reply_to == deliver.to ? returnPath(recipient) : undefined
  if (
    said.reply_to && (!path || said.from != path.from || said.via != path.via)
  ) {
    return await bounce('The incoming text no longer matches its reply.')
  }
  let to = control
    ? String(said.to)
    : agreed
    ? await agreed(person)
    : path?.to ?? String(comp(recipient, 'phone')?.number ?? '')
  if (agreed && !to) {
    return await bounce('This number has not agreed to texts.')
  }
  if (said.to && said.to != to) {
    return await bounce('The recipient no longer has this number on file.')
  }
  if (!to) {
    await bounce('The recipient has no phone number on file.')
    throw new Error(`text ${entity.eid}: no number for ${deliver.to}`)
  }
  // Sending requires consent. One direct answer can use the incoming text
  // itself, and a STOP on its line still leaves it bounced.
  if (!control && !agreed && said.to && await stopped(tx, to, path?.from)) {
    return await bounce(OPTED_OUT)
  }
  if (!control && !agreed && !path && !await consented(tx, person)) {
    return await bounce('This number has not agreed to texts.')
  }
  let stamp = now()
  if (
    !await claim(write, deliver, {
      entity,
      deliver: { tried: stamp, waiting: null, stopped: null },
    })
  ) return
  let receipt
  try {
    receipt = await sender.send({ to, ...envelope })
  } catch (error) {
    if (error instanceof Unsure && sender.went) {
      await settle({ text: { to }, deliver: { unsure: now() } })
      return await later(attempt, error.message)
    }
    if (error instanceof Unsent) {
      return await release(write, text!, stamp, error, attempt)
    }
    let why = error instanceof Error ? error.message : String(error)
    let expected = error instanceof Blocked ||
      error instanceof Undeliverable
    let lost = error instanceof Undeliverable && error.detail
      ? await told(new Error(error.detail, { cause: error }))
      : undefined
    // Only a carrier's no, a text that can never go and a refused key are
    // said as they are; any other failure is ours, reported below, and
    // said so.
    await (expected || error instanceof Denied
      ? bounce(error instanceof Denied ? REFUSED_SETTINGS : why)
      : fault())
    if (lost) throw lost
    if (expected) return
    throw error
  }
  await delivered(to, receipt)
}
