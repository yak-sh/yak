import type { Bundle, Comp, ReadTx } from '@yaks/graph'
import { derivedEid } from '@yaks/graph/identity'
import { DOC } from '@yaks/doc'
import { parts, sendable } from './addr.ts'
import { automated } from './answers.ts'
import { DELIVER, MAIL } from './comp.ts'
import { recipientOf } from './recipient.ts'

/** Whom the public mailbox can send an automatic reply to. The arrival
 * records whether its edge authenticated From, independently of Reply-To. */
export let publicSender = (letter: Bundle): string | undefined => {
  let mail = letter[MAIL] as Comp | undefined
  if (
    !mail?.public || mail.verified !== true || mail.automatic || letter[DELIVER]
  ) {
    return
  }
  let from = String(mail.from ?? '')
  let to = String(mail.to ?? '')
  let subject = String((letter[DOC] as Comp | undefined)?.title ?? '')
  if (
    sendable(from) && sendable(to) && !automated(from) &&
    !/^\s*(?:automatic reply|auto(?:matic)?[- ]?response|out of (?:the )?office|undeliverable|delivery status notification|mail delivery fail(?:ed|ure))\b/i
      .test(subject) &&
    parts(from)![1].toLowerCase() != parts(to)![1].toLowerCase()
  ) return from
}

/** One automatic reply per incoming letter, even if its effect is retried. */
export let publicReplyEid = (letter: Bundle): string =>
  derivedEid(`public mail reply|${letter.entity.eid}`)

/** Send a reply back through the letter's own public address. */
export let publicReply = async (
  graph: Pick<ReadTx, 'read'>,
  letter: Bundle,
  body: string,
): Promise<Bundle[]> => {
  let sender = publicSender(letter)
  if (!sender || !body.trim()) return []
  let far = await recipientOf(graph, sender)
  let mail = letter[MAIL] as Comp
  return [...far.made, {
    entity: { eid: publicReplyEid(letter) },
    [DOC]: { title: 'Reply to your PR question', body },
    [MAIL]: {
      from: mail.to,
      reply_to: letter.entity.eid,
      public: true,
      automatic: true,
    },
    [DELIVER]: { to: far.to },
    $was: { [DOC]: { body: null } },
  }]
}
