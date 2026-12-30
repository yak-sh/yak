// Resend at the same Sender boundary as the other transports. A sending-only
// key suffices: no account management or read credential leaves with a letter.
// The API's `id` is not the RFC Message-ID, so it never becomes a thread id.
import { AttemptFailure } from '@yaks/outside'
import { mailHeaders, Undeliverable, Unsent, Unsure } from '@yaks/host/senders'
import type { Message, Sender } from '@yaks/host/senders'
import { toBase64 } from '@yaks/fp'
import { posted } from '@yaks/mail/posted'
import type { Observe } from '@yaks/outside'
import { retryAfter } from '@yaks/outside/http'
import { type Fetch, root, said as error } from './api.ts'

/** Credentials and the HTTP boundary, supplied by the host. */
export type Resend = {
  token: string
  base?: string
  fetch?: Fetch
  tags?: Record<string, string>
  /** whether Resend's webhook reaches this host, so a letter it took counts as
   * delivered only once the other side takes it */
  confirms?: boolean
  /** hears how Resend fares (@yaks/outside) */
  observe?: Observe
}

let payload = (m: Message, tags: Record<string, string>) => ({
  tags: Object.entries({ ...tags, ...(m.id ? { yak_letter: m.id } : {}) }).map((
    [name, value],
  ) => ({ name, value })),
  from: m.name ? `${m.name} <${m.from}>` : m.from,
  to: [m.to].flat(),
  ...(m.cc ? { cc: [m.cc] } : {}),
  ...(m.bcc?.length ? { bcc: m.bcc } : {}),
  reply_to: m.replyAddress ?? m.from,
  subject: m.subject,
  text: m.text,
  html: m.html || (m.text ? '' : '<div></div>'),
  headers: mailHeaders(m),
  ...(m.attachments?.length
    ? {
      attachments: m.attachments.map(({ name, type, bytes }) => ({
        filename: name,
        content_type: type,
        content: toBase64(bytes),
      })),
    }
    : {}),
})

let coded = ({ status }: Response, { name }: { name: string }) =>
  `HTTP ${status}${name ? ` ${name}` : ''}`

// Whether Resend's message is about the letter's readers: it names the `to`
// `cc` or `bcc` field, or one of their addresses.
let naming = (message: string, m: Message) =>
  /`(to|cc|bcc)`/.test(message) ||
  [m.to, m.cc ?? [], m.bcc ?? []].flat().some((a) =>
    !!a && message.toLowerCase().includes(a.toLowerCase())
  )

let idOf = (raw: string): unknown => {
  try {
    return (JSON.parse(raw) as { id?: unknown } | null)?.id
  } catch {
    return undefined
  }
}

/** Resend's sending API. Each `send` is one request. A failure known to
 * precede acceptance (a connection never made, a 429, a refused key) is
 * {@link Unsent}, and a refusal of the letter's recipient
 * {@link Undeliverable}. An uncertain one (a dropped connection, a 5xx, no
 * confirmation) is {@link Unsure}: the delivery sends it again only under the
 * same `key`, and no other provider ever does.
 * Resend exposes the RFC Message-ID through webhooks and retrieval, rather
 * than its send response. An accepted letter therefore has an empty receipt.
 * A message's `key` goes as Resend's `Idempotency-Key`, which it keeps for 24
 * hours (https://resend.com/docs/dashboard/emails/idempotency-keys). */
export let resend = (
  { token, base, fetch: go = fetch, tags = {}, confirms, observe }: Resend,
): Sender => ({
  once: () => true,
  send: async (m) => {
    let { response, said, raw } = await posted(
      { service: 'resend', name: 'POST emails', attemptTimeout: 30_000 },
      async (signal) => {
        let response = await go(`${root(base)}/emails`, {
          method: 'POST',
          headers: {
            authorization: `Bearer ${token}`,
            'content-type': 'application/json',
            ...m.key ? { 'idempotency-key': m.key } : {},
          },
          body: JSON.stringify(payload(m, tags)),
          signal,
        })
        let said = await error(response)
        if (response.status == 429) {
          throw new Unsent(
            'Sending is paused for a moment. It goes shortly.',
            retryAfter(response.headers) || 1000,
          )
        }
        if (response.status >= 500) {
          throw new AttemptFailure({
            error: new Unsure(
              'The letter may have left: the mail service did not answer.',
              1000,
              { cause: coded(response, said) },
            ),
            response: response,
          })
        }
        return { response, said, raw: response.ok ? await response.text() : '' }
      },
      { observe },
    )
    if (said.name == 'concurrent_idempotent_requests') {
      throw new Unsure('The mail service is still taking this letter.', 5000)
    }
    if (said.name == 'invalid_idempotent_request') {
      throw new Error('The letter may have left: its words changed since.')
    }
    // A refused key (401, 403: unknown, revoked, or not allowed this from
    // domain) is refused before the letter is taken, and a repaired key
    // cures it, so the letter waits rather than bounces. Its answer speaks
    // of the key and the domain, never the letter.
    if (response.status == 401 || response.status == 403) {
      throw new Unsent(
        'Sending is paused for a moment while we fix the mail setup. Nothing is lost.',
        1000,
        `The mail service refused the key (HTTP ${response.status})` +
          (said.message ? `: ${said.message.slice(0, 200)}` : ''),
      )
    }
    // A validation refusal that names a reader, such as one at example.com,
    // which Resend never sends to, is the letter's own bounce. Its answer is
    // about an address the letter already carries.
    if (
      (response.status == 400 || response.status == 422) &&
      naming(said.message, m)
    ) {
      throw new Undeliverable(
        "The address didn't accept the letter.",
        `The mail service refused the recipient (HTTP ${response.status}): ` +
          said.message.slice(0, 200),
      )
    }
    if (!response.ok) {
      // Provider bodies can echo a private letter or credential. Keep neither
      // in the failure that callers record in the graph; the error's name,
      // Resend's code for it, is neither.
      throw new Error(
        'The letter did not leave: the mail service did not accept it.',
        { cause: coded(response, said) },
      )
    }
    let id = idOf(raw)
    if (typeof id != 'string' || !id) {
      throw new Unsure(
        'The letter may have left: no confirmation came back.',
        1000,
      )
    }
    return confirms ? { pending: true } : {}
  },
})

/** Build from host configuration, leaving missing credentials waiting. */
export let configured = (
  options: Partial<Resend>,
): { sender?: Sender; waiting?: string } =>
  options.token
    ? { sender: resend({ ...options, token: options.token }) }
    : { waiting: 'waiting for credentials: a resend sender needs `token`' }
