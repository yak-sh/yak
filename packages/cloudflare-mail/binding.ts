// Cloudflare's Workers binding at the portable Sender boundary. The binding
// owns authorization; a rate-limit refusal knows no message was accepted.
import type { Sender } from '@yaks/host/senders'
import { mailHeaders, Unsent } from '@yaks/host/senders'
import { posted } from '@yaks/mail/posted'
import type { Observe } from '@yaks/outside'
import { type Enclosure, enclosures } from './sender.ts'

/** A sender or recipient, named or bare — the runtime's `EmailAddress`. */
export type Address = string | { name: string; email: string }

/** The builder overload of SendEmail.send: the runtime binding satisfies
 * this portable shape (conform.ts). Authorization belongs to the deploy. */
export type Binding = {
  send(letter: {
    from: Address
    to: string | string[]
    cc?: string
    bcc?: string | string[]
    replyTo?: string
    subject: string
    text?: string
    html?: string
    headers?: Record<string, string>
    attachments?: Enclosure[]
  }): Promise<{ messageId?: string }>
}

// Email Sending's Workers API names a refusal by its `code`. A rate limit took
// nothing; a failure of its own, or an error with no code, may have.
let code = (err: unknown) => (err as { code?: string } | null)?.code
let ambiguous = (err: unknown) =>
  !code(err) || code(err) == 'E_INTERNAL_SERVER_ERROR'

/** A Cloudflare Workers Email Sending binding as a portable sender. */
export let bound = (
  mail?: Binding,
  { observe }: { observe?: Observe } = {},
): Sender => ({
  send: async (m) => {
    if (!mail) throw new Error('this deploy has no mail binding')
    let headers = mailHeaders(m)
    let letter = {
      from: m.name ? { name: m.name, email: m.from } : m.from,
      to: m.to,
      ...(m.cc ? { cc: m.cc } : {}),
      ...(m.bcc?.length ? { bcc: m.bcc } : {}),
      ...(m.replyAddress ? { replyTo: m.replyAddress } : {}),
      subject: m.subject,
      text: m.text,
      html: m.html,
      ...(headers ? { headers } : {}),
      ...enclosures(m),
    }
    let answer = await posted(
      { service: 'cloudflare', name: 'email binding' },
      async () => {
        try {
          return { sent: await mail.send(letter) }
        } catch (refused) {
          if (code(refused) == 'E_RATE_LIMIT_EXCEEDED') {
            throw new Unsent(`not sent: ${(refused as Error).message}`)
          }
          if (ambiguous(refused)) throw refused
          return { refused }
        }
      },
      { observe },
    )
    if ('refused' in answer) throw answer.refused
    let { sent } = answer
    let id = String(sent?.messageId ?? '').replace(/[<>]/g, '')
    return id ? { id } : {}
  },
})
