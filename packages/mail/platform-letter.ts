// Who the platform writes as. FROM is the fleet's Email Sending domain
// (bot.yak.sh, DKIM signed, SPF/DMARC on cf-bounce.bot.yak.sh), which the
// platform's own post sends from: sign-in codes, and what it writes for its
// agents. A letter to a person they might answer comes from their space's
// Operator instead, at the space's own address (./letters.ts),
// which the apps' post sends from yaks.app (./sending.ts `platformPost`), signed
// and authorized for that domain the same way.
import { type Clock, system } from '@yaks/fp'
import { type Bundle, mint } from '@yaks/graph'
import { type Built, line } from '@yaks/query'
import type { Letter } from './directory-letter.ts'
import { addressRow } from './member-letters.ts'

export let FROM: string = 'hello@bot.yak.sh'

// INTERNAL is where the platform writes for its agents, with no person
// writing (the refusal report, the usage alert, the gallery's code review):
// the yaks.app project's own address, which only the box pulls (yak.sh's
// Email Routing catch-all hands it to holdco-inbox, which keeps no owner
// copy), so the letter is filed as a task on that project's board (@yaks/mail
// `mail_task`). Internal mail never goes to the platform's
// public address (@yaks/platform/host `replyTo`).
export let INTERNAL: string = 'hello@bot.yak.sh'

// NOREPLY is the reply address of a letter that only tells: a report, an
// alert, the platform's answer relayed. The box hears it and files no task.
export let NOREPLY: string = 'noreply@bot.yak.sh'

// FEEDBACK is the address the platform uses to send its helper a person's
// support message, including messages from the owner and test accounts.
// The box pulls it as routine mail (@yaks/session). Alerts go to INTERNAL.
export let FEEDBACK: string = 'feedback@bot.yak.sh'

// OWNER is Shep's address on the box, the one he writes to himself: a platform
// support thread its owner opened is relayed there (@yaks/feedback/support `relayed`) when
// somebody outside the fleet completes it. The fleet's own answers, and those
// that leave the thread open, are not mailed.
export let OWNER: string = 'shep@bot.yak.sh'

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
  signIn?: boolean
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
 * import { toPlatform } from '@yaks/mail/platform-letter'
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
  { subject, body, about, name, reply, from = FROM, signIn, at }: Words,
): Bundle[] => {
  let to = addressRow(address)
  return [to, {
    entity: { eid },
    doc: { title: subject, body },
    mail: {
      from,
      ...signIn ? { sign_in: true } : {},
      ...name ? { name } : {},
      ...reply ? { reply_address: reply } : {},
      ...at ? { at } : {},
      ...about ? { target: about } : {},
    },
    deliver: { to: to.entity.eid },
  }]
}

/** What a host lends its own letters: where an answer to one goes, and the
 * write that lands them in its directory. */
export type PlatformMail<E> = {
  reply: (env: E) => string
  apply: (env: E, rows: Bundle[]) => Promise<unknown>
}

/** The host's own letters, over an environment `E`. */
export type PlatformLetters<E, R = E> = {
  /** The rows a letter writes: an address and a letter for each reader, for a
   * caller that writes them beside rows of its own, in one transaction. */
  letterRows: (l: Letter, env: R, at?: string) => Bundle[]
  /** Write a letter, one for each address it is to; the letters' eids. */
  mail: (env: E) => (l: Letter) => Promise<string[]>
}

/** The host's own letters as rows, over what it lends. `R` is as much of the
 * environment as naming the reply address reads. */
export let platformLetters = <E extends R, R = E>(
  { reply, apply }: {
    reply: PlatformMail<R>['reply']
    apply: PlatformMail<E>['apply']
  },
): PlatformLetters<E, R> => {
  let letterRows = (l: Letter, env: R, at = new Date().toISOString()) =>
    [...new Set([l.to].flat())].flatMap((to) =>
      toPlatform(to, mint(), {
        subject: l.subject,
        body: l.body,
        about: l.about,
        signIn: l.signIn,
        name: l.name ?? 'yaks.app',
        reply: l.replyTo ?? (l.from ? undefined : reply(env)),
        from: l.from ?? FROM,
        at,
      })
    )
  return {
    letterRows,
    mail: (env) => async (l) => {
      let rows = letterRows(l, env)
      await apply(env, rows)
      return rows.filter((b) => b.deliver).map((b) => b.entity.eid)
    },
  }
}

/** Why a letter bounced, and whether the provider refused its address. */
export type Bounce = { reason: string; refused: boolean }

// How long each look back at a letter waits after the last: about six seconds
// in all, the first at once, since the pool sends as the write commits.
let LOOKS = [0, 25, 50, 100, 200, 400, 800, 1600, 3200]

/** What became of a letter, read back for a few seconds: its bounce, or null
 * once it left, or while it is still on its way. One nothing can say left, and
 * no longer looked for (`deliver.unsure` and `stopped`), reads as a bounce
 * that was not the address's own. */
export let bounce = async (
  store: { query: (query: Built) => Promise<Bundle[]> },
  eid: string,
  clock: Clock = system,
): Promise<Bounce | null> => {
  for (let wait of LOOKS) {
    await new Promise<void>((done) => clock.after(wait, done))
    let [row] = await store.query(
      line`.entity.eid=${eid}&.mail ?deliver ?delivered ?bounced`,
    ) as {
      deliver?: { unsure?: string; stopped?: string; accepted?: string }
      delivered?: object
      bounced?: Partial<Bounce>
    }[]
    if (row?.bounced) {
      return {
        reason: String(row.bounced.reason ?? ''),
        refused: !!row.bounced.refused,
      }
    }
    if (!row || row.delivered || row.deliver?.accepted) return null
    if (row.deliver?.unsure && row.deliver.stopped) {
      return { reason: '', refused: false }
    }
  }
  return null
}
