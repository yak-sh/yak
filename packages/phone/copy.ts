// The owner's copy of a text conversation. Letters the graph sends are Bcc'd
// to the owner and replies copied to them (@yaks/mail's `bcc`); texts are
// copied the same way, as letters, so everything their agents say to people and
// hear back reaches one inbox. Every text sent and every text that arrived is
// copied to the first `copy` address from `copyFrom`, unless the other party is the owner
// themself: a person wearing their `email{address}`.
//
// The copies of one conversation are one thread: each answers the copy of the
// conversation's text before it, so their mail client files them together. The
// copy's eid derives from the text, so a run tried again finds it.

import type { Bundle, Comp, Eid, ReadTx } from '@yaks/graph'
import type { Handlers } from '@yaks/effects'
import { identityEid } from '@yaks/graph/identity'
import { line } from '@yaks/query'
import type { Options } from './options.ts'

/** The copy a text sends the owner: derived from it, so it is found. */
export let copyEid = (text: Eid): Eid => identityEid('text_copy', [text])

let comp = (b: Bundle | undefined, name: string): Comp =>
  (b?.[name] ?? {}) as Comp
let str = (v: unknown): string => typeof v == 'string' ? v : ''
let one = async (tx: ReadTx, eid: string): Promise<Bundle | undefined> =>
  eid ? (await tx.get([eid]))[0] : undefined
// When a text was said: when it arrived, or when it was delivered.
let when = (t: Bundle) =>
  str(comp(t, 'text').at) || str(comp(t, 'delivered').at)
let named = (b: Bundle | undefined, number: string) => {
  let title = str(comp(b, 'doc').title)
  return title ? `${title} (${number})` : number
}

/** The copy of `text`, between `ours` and the person `them` at `theirs`,
 * answering the copy before it in the conversation, if any. */
export let copyOf = (
  text: Bundle,
  sent: boolean,
  ours: string,
  them: Bundle | undefined,
  theirs: string,
  copy: { to: Eid; from: string },
  before?: Eid,
): Bundle => {
  let who = named(them, theirs)
  let said = sent ? `${ours} texted ${who}` : `${who} texted ${ours}`
  return {
    entity: { eid: copyEid(text.entity.eid) },
    doc: {
      title: `Texts with ${who}`,
      body: `${said} (${text.entity.eid}):\n\n${str(comp(text, 'doc').body)}`,
    },
    mail: { from: copy.from, ...before ? { reply_to: before } : {} },
    deliver: { to: copy.to },
  }
}

/** `text_copy`: a text sent or arrived is copied to the owner as a letter. */
export let copying = (options: Options = {}): Handlers => ({
  text_copy: async (event, tx, write) => {
    let [owner] = options.copy ?? []
    let from = options.copyFrom
    if (!owner || !from) return
    let text = await one(tx, event.entity.eid)
    let said = comp(text, 'text')
    let deliver = text?.deliver as Comp | undefined
    // A text going out is copied once it is delivered.
    if (!text || deliver && !text.delivered) return
    let sent = !!deliver
    let ours = str(sent ? said.from : said.to)
    let theirs = str(sent ? said.to : said.from)
    if (!theirs || await one(tx, copyEid(text.entity.eid))) return
    let [known] = await tx.read(line`.email.address=${owner}&.limit=1`)
    let people = sent
      ? [await one(tx, str(deliver!.to))]
      : await tx.read(line`.phone.number=${theirs}&?doc`)
    if (known && people.some((p) => p?.entity.eid == known.entity.eid)) return
    // The conversation's text before this one that was copied, newest first.
    let at = when(text)
    let earlier = [
      ...await tx.read(line`.text.from=${ours}&.text.to=${theirs}&?delivered`),
      ...await tx.read(line`.text.from=${theirs}&.text.to=${ours}&?delivered`),
    ].filter((t) => t.entity.eid != text.entity.eid && when(t) < at)
      .sort((a, b) => when(b).localeCompare(when(a)))
    let copied = new Set(
      (await tx.get(earlier.map((t) => copyEid(t.entity.eid)), ['mail']))
        .filter((c) => c?.mail).map((c) => c.entity.eid),
    )
    let before = earlier.map((t) => copyEid(t.entity.eid))
      .find((eid) => copied.has(eid))
    let to = known?.entity.eid ?? identityEid('text_copy_owner', [owner])
    await write([
      ...known ? [] : [{ entity: { eid: to }, email: { address: owner } }],
      copyOf(text, sent, ours, people[0], theirs, { to, from }, before),
    ])
  },
})
