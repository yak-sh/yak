// The other half of the owner's Bcc. Every letter the graph sends somebody
// else leaves Bcc'd to the addresses in the `bcc` option (./send.ts `blind`),
// so the owner holds each conversation his agents start. Mail with the
// graph's own side (the `internal` domains) is nobody's but the graph's: a
// test account's letters to the platform it checks are never Bcc'd, and their
// answers never copied. The answer comes back
// here, not to him, so `mail_copy` sends him a copy of it: a letter from the
// address it arrived at, threaded on the letter it answers, whose Message-ID
// his Bcc'd copy carries, so his mail client files it in the same thread.
//
// The copy names the letter it answers in `reply_to` and never the arrival.
// A letter naming the arrival would read as its answer (./answers.ts), and
// close the task the arrival filed (./work.ts) before anyone answered it.
//
// The copy's eid derives from the arrival, so a run tried again finds the copy
// it already wrote rather than sending a second.

import type { Bundle, Comp, Eid, ReadTx } from '@yaks/graph'
import type { Handlers } from '@yaks/effects'
import { identityEid } from '@yaks/graph/identity'
import { and, eq, limit } from '@yaks/query'
import { BODY, DOC, TITLE } from '@yaks/doc'
import { canon, within } from './addr.ts'
import { DELIVER, EMAIL, MAIL } from './comp.ts'
import type { Options } from './options.ts'

/** The copy an arrival sends the owner: derived from it, so it is found. */
export let copyEid = (letter: Eid): Eid => identityEid('mail_copy', [letter])

let comp = (b: Bundle | undefined, name: string): Comp =>
  (b?.[name] ?? {}) as Comp
let str = (v: unknown): string => typeof v == 'string' ? v : ''
let one = async (tx: ReadTx, eid: string): Promise<Bundle | undefined> =>
  eid ? (await tx.get([eid]))[0] : undefined

/** The copy of `arrival`, a reply to `answered`, for the entity `to`. */
export let copyOf = (arrival: Bundle, answered: Bundle, to: Eid): Bundle => {
  let mail = comp(arrival, MAIL)
  let doc = comp(arrival, DOC)
  let from = str(mail.reply_address) || str(mail.from)
  return {
    entity: { eid: copyEid(arrival.entity.eid) },
    [DOC]: {
      [TITLE]: str(doc[TITLE]),
      [BODY]: `${from} replied (${arrival.entity.eid}):\n\n${str(doc[BODY])}`,
    },
    [MAIL]: { from: str(mail.to), reply_to: answered.entity.eid },
    [DELIVER]: { to },
  }
}

/** `mail_copy`: an arrival answering a letter this graph sent somebody other
 * than the `bcc` addresses, outside the `internal` domains, is copied to the
 * first of them. */
export let copying = (options: Options = {}): Handlers => ({
  mail_copy: async (event, tx, write) => {
    let [owner] = options.bcc ?? []
    if (!owner) return
    let fix = options.domain ? canon(options.domain) : (a: string) => a
    let owners = new Set((options.bcc ?? []).map((a) => fix(a).toLowerCase()))
    let inside = within(options.internal ?? [])
    // The owner's own, or the graph's own side: no conversation to copy.
    let ours = (a: unknown) =>
      owners.has(fix(str(a)).toLowerCase()) || inside(str(a))
    let arrival = await one(tx, event.entity.eid)
    let mail = comp(arrival, MAIL)
    if (!arrival?.[MAIL] || arrival[DELIVER] || mail.public || !str(mail.to)) {
      return
    }
    if (ours(mail.from) || ours(mail.reply_address)) return
    let answered = await one(tx, str(mail.reply_to))
    let sent = comp(answered, MAIL)
    if (!answered?.[DELIVER] || sent.public || ours(sent.to)) return
    if (await one(tx, copyEid(arrival.entity.eid))) return
    let [known] = await tx.read(
      and(eq(`${EMAIL}.address`, fix(owner)), limit(1)),
    )
    let to = known?.entity.eid ?? '$owner'
    await write([
      ...known ? [] : [{ entity: { eid: to }, [EMAIL]: { address: owner } }],
      copyOf(arrival, answered, to),
    ])
  },
})
