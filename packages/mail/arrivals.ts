/**
 * A letter a provider has read, filed in the mailbox its address named.
 *
 * A letter is a stranger's bytes. Its sender is data, never an actor: who
 * wrote it is `mail.from`, helped by `mail.verified`, the receiving server's
 * verdict. An unsigned letter is recorded as unverified, never dropped.
 *
 * An address that is nobody's is {@link Refused}, since silence is the one
 * answer that cannot be corrected later. Anything else thrown is the host's
 * failure, which the provider retries; a retried letter files once, its eid
 * being derived from its Message-ID and the address it was written to.
 *
 * @module
 */
import { Untaken } from '@yaks/blob/upload'
import { link } from '@yaks/edge'
import { type Bundle, type Comp, mint } from '@yaks/graph'
import { derivedEid } from '@yaks/graph/identity'
import type { Incoming, MailSource } from '@yaks/host/senders'
import { automated } from './answers.ts'
import type { Letter } from './directory-letter.ts'
import { author, inbound, messageId, own } from './inbound.ts'

/** A letter refused at the door: the sender is told why. */
export class Refused extends Error {}

/** An html-only letter, as words. Not a renderer and not a sanitizer: the
 * markup is cut, because a body is prose that a person and a search index
 * both read.
 *
 * ```ts
 * import { plain } from '@yaks/mail/arrivals'
 * import { equal } from '@yaks/testing'
 *
 * equal(plain('<p>Soup &amp; bread</p><p>At six</p>'), 'Soup & bread\nAt six')
 * ```
 */
export let plain = (html: string): string =>
  html
    .replace(/<(script|style)\b[^>]*>[\s\S]*?<\/\1>/gi, '')
    .replace(/<br\s*\/?>/gi, '\n')
    .replace(/<\/(p|div|li|tr|h[1-6])>/gi, '\n')
    .replace(/<[^>]+>/g, '')
    .replace(/&nbsp;/g, ' ')
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&quot;/g, '"')
    .replace(/&#39;/g, "'")
    .replace(/&amp;/g, '&')
    .replace(/\n{3,}/g, '\n\n')
    .trim()

/** The words the letter carried: its plain text, else its html as text. */
export let words = (mail: { text?: string; html?: string }): string =>
  mail.text?.trim() || (mail.html ? plain(mail.html) : '')

/** The letter's words that are its writer's, without the quote of a letter
 * somebody else wrote. */
export let spoken = (mail: Incoming): string => own(words(mail), author(mail))

/** Who wrote the letter, as an address to compare. */
export let writerOf = (mail: Incoming): string =>
  author(mail).trim().toLowerCase()

/** Whether a machine wrote the letter (an auto-responder, a bounce), which
 * nothing answers: answering it could answer forever. */
export let machine = (mail: Incoming): boolean =>
  automated(writerOf(mail)) ||
  !/^(no)?$/i.test((mail.headers.get('auto-submitted') ?? '').trim())

/** The Message-IDs a letter answers: its In-Reply-To, then its References,
 * newest first. */
export let threadOf = (mail: Pick<Incoming, 'headers'>): string[] =>
  [
    ...(mail.headers.get('in-reply-to') ?? '').split(/\s+/),
    ...(mail.headers.get('references') ?? '').split(/\s+/).reverse(),
  ].map((id) => id.replace(/[<>]/g, '').trim()).filter(Boolean)

/** How a letter is filed, where the delivery says more than the letter. */
export type Deposit = {
  /** the entity it lands as (default: derived from its Message-ID) */
  eid?: string
  /** its original is already kept */
  kept?: boolean
  /** the connection it came by */
  connection?: string
  /** count it, in place of the mailbox's own count */
  count?: () => Promise<unknown>
}

/** The mailbox a letter is filed in, as its host lends it. */
export type Mailbox = {
  /** keep the letter's original, privately */
  keep: (mail: Incoming) => Promise<unknown>
  /** whether the mailbox holds this entity, or once did */
  had: (eid: string) => Promise<boolean>
  apply: (rows: Bundle[]) => Promise<unknown>
  /** file an attachment as an upload; {@link Untaken} where the mailbox does
   * not take it, and its bytes then stay with the original alone */
  file: (attachment: MailSource) => Promise<{ bundles: Bundle[]; use: string }>
  /** count a letter received */
  count: () => Promise<unknown>
  /** the mailbox was used at the host's own address */
  used: () => Promise<unknown>
}

// The letter contains its attachments, and an edge's eid is derived from that
// sentence, so the same letter filed twice states each link once.
let carried = async (box: Mailbox, mail: Incoming, letter: string) => {
  let out: Bundle[] = []
  for (let one of mail.attachments) {
    if (!one.bytes.byteLength) continue
    let file = await box.file(one).catch((error) => {
      if (error instanceof Untaken) return null
      throw error
    })
    if (file) out.push(...file.bundles, link(letter, 'contains', file.use))
  }
  return out
}

/** File a letter in a mailbox. It answers the entity it landed as; the same
 * letter again answers the same entity and files nothing more, even one
 * since deleted. */
export let deposit = async (
  box: Mailbox,
  mail: Incoming,
  options: Deposit = {},
): Promise<string> => {
  let id = messageId(mail)
  let eid = options.eid ??
    (id ? derivedEid(`mail|${mail.to.trim().toLowerCase()}|${id}`) : mint())
  if (await box.had(eid)) return eid
  if (!options.kept) await box.keep(mail)
  let letter = inbound(mail, {
    eid,
    text: words(mail),
    // Where nobody checked, the property is left unwritten rather than
    // claiming a `false` nobody said.
    ...mail.verified == null ? {} : { verified: mail.verified },
  })
  if (options.connection) {
    letter[0].mail = {
      ...letter[0].mail as Comp,
      connection: options.connection,
    }
  }
  await box.apply([...letter, ...await carried(box, mail, eid)])
  // After the letter is filed and never before it: a count that ran ahead of
  // the graph would bill for words nobody can read.
  await (options.count ?? box.count)()
  if (!options.connection) await box.used()
  return eid
}

/**
 * The letters a provider has already accepted, one for each recipient, each
 * filed by `file`. It answers the entities they landed as.
 *
 * A refusal can no longer bounce, so where none of them landed, the sender is
 * written to, one line for each address and why nobody there took it. Only a
 * sender whose domain vouches for the letter is, and never a machine: anyone
 * else's From is unproven, and a letter to it would land on whoever was
 * forged. An address one of several recipients names that is nobody's here
 * goes unanswered, since it is most often somebody else's mailbox elsewhere.
 */
export let received = async (
  letters: Incoming[],
  { by, file, post }: {
    /** the host's name, as the sender knows it */
    by: string
    file: (mail: Incoming) => Promise<string>
    post: (letter: Letter) => Promise<unknown>
  },
): Promise<string[]> => {
  let filed: string[] = [], refused: string[] = []
  for (let mail of letters) {
    try {
      filed.push(await file(mail))
    } catch (error) {
      if (!(error instanceof Refused)) throw error
      console.log(`yak: mail refused for ${mail.to.split('@').pop()}`)
      refused.push(`${mail.to}: ${error.message}`)
    }
  }
  let [mail] = letters
  if (filed.length || !mail?.vouched || machine(mail)) return filed
  await post({
    to: writerOf(mail),
    subject: `Not delivered: ${mail.headers.get('subject') || '(no subject)'}`,
    body: `${by} received your letter, and nobody it was written to ` +
      `could take it.\n\n${refused.join('\n\n')}`,
  })
  return filed
}
