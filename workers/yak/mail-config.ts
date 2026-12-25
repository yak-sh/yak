// Who the platform writes as. FROM is the fleet's Email Sending domain
// (bot.yak.sh, DKIM signed, SPF/DMARC on cf-bounce.bot.yak.sh), which the
// platform's own post sends from: sign-in codes, and what it writes for its
// agents. A letter to a person they might answer comes from their space's
// Operator instead, at the space's own address (@yaks/mail/letters),
// which the apps' post sends from yaks.app (post.ts `platformPost`), signed
// and authorized for that domain the same way.
import type { Bundle } from '@yaks/graph'
import { derivedEid } from '@yaks/graph/identity'
import { replyTo } from '@yaks/platform/host'
export let FROM = 'hello@bot.yak.sh'

// REPLY_TO is the public address: what people write to the platform. The
// box's @yaks/mail pulls it into the yaks.app project, and its owner gets a
// copy of every letter (holdco services/inbox-worker `OWNER_COPY_DOMAINS`).
export let REPLY_TO = replyTo()

// INTERNAL is where the platform writes for its agents, with no person
// writing (the refusal report, the usage alert, the gallery's code review):
// the yaks.app project's own address, which only the box pulls (yak.sh's
// Email Routing catch-all hands it to holdco-inbox, which keeps no owner
// copy), so the letter is filed as a task on that project's board (@yaks/mail
// `mail_task`). Internal mail never goes to REPLY_TO.
export let INTERNAL = 'hello@bot.yak.sh'

// NOREPLY is the reply address of a letter that only tells: a report, an
// alert, the platform's answer relayed. The box hears it and files no task.
export let NOREPLY = 'noreply@bot.yak.sh'

// FEEDBACK is the address the platform uses to send its helper a person's
// support message, including messages from the owner and test accounts.
// The box pulls it as routine mail (@yaks/session). Alerts go to INTERNAL.
export let FEEDBACK = 'feedback@bot.yak.sh'

// OWNER is Shep's address on the box, the one he writes to himself: the
// completed platform support thread its owner opened is relayed there
// (support.ts `relayed`), so Shep hears how it was settled even when another
// session completes it. Answers that leave the thread open are not mailed.
export let OWNER = 'shep@bot.yak.sh'

/** A platform letter's words and envelope: who it reads as from (`name`,
 * else the platform's), where an answer goes (`reply`, else nowhere but the
 * sender), the address it leaves from (`from`, else FROM), when it was written
 * and the entity it concerns (`about`). */
export type Words = {
  subject: string
  body: string
  about?: string
  name?: string
  reply?: string
  from?: string
  at?: string
}

/**
 * A letter to `address` as the directory's rows: the address as an entity,
 * and the letter delivered to it, `about` the entity it concerns where it is
 * not that entity itself (a refusal report is its own letter). The
 * directory's pool sends it after the write commits, through the platform's
 * own sender (config.ts), and marks it delivered only once the sender took
 * it, so a mail outage leaves it waiting. `eid` is the letter's: one derived
 * from what it is about makes writing it again owe nothing new.
 *
 * ```ts
 * import { toPlatform } from './mail-config.ts'
 * import { assertEquals } from '@std/assert'
 * let [address, letter] = toPlatform('ann@example.com', 'l', {
 *   subject: 'Hi',
 *   body: 'Hello.',
 *   name: 'yaks.app',
 * })
 * assertEquals(address.email, { address: 'ann@example.com' })
 * assertEquals(letter.deliver, { to: address.entity.eid })
 * assertEquals(letter.mail, { from: 'hello@bot.yak.sh', name: 'yaks.app' })
 * ```
 */
export let toPlatform = (
  address: string,
  eid: string,
  { subject, body, about, name, reply, from = FROM, at }: Words,
): Bundle[] => {
  let to = derivedEid(JSON.stringify(['platform-address', address]))
  return [{ entity: { eid: to }, email: { address } }, {
    entity: { eid },
    doc: { title: subject, body },
    mail: {
      from,
      ...name ? { name } : {},
      ...reply ? { reply_address: reply } : {},
      ...at ? { at } : {},
      ...about ? { target: about } : {},
    },
    deliver: { to },
  }]
}
