// Cloudflare Email Sending, as a {@link Sender}.
//
// It is one HTTP call, so this file is a payload shape and a `fetch`. It holds
// no credentials and reads no environment: the account and the token are
// arguments, which is what lets the same code run in a Worker (where secrets
// arrive on `env`), on a server (where they arrive from the process), and in a
// test (where they are made up and the `fetch` is a stub).
//
// The payload's two parts matter. `text` is the body as written; `html` is the
// same body rendered, because a mail client has no base document — a link that
// was relative in the graph reaches the reader as a broken address, which is
// why ./md.ts rejects one. The threading headers carry the bracketed
// Message-ID; the receipt returns the unbracketed one the next reply threads
// on.
//
// A failure says whether the letter left (@yaks/mail/posted). A connection
// that was never made, and a 429, the API declining to take it yet, reject as
// `Unsent`, so the letter is tried again. A 5xx, a dropped connection or a
// timeout may have left: Email Sending takes no idempotency key, so that is
// `Unsure`, never sent again.

import { AttemptFailure } from '@yaks/outside'
import { toBase64 } from '@yaks/fp'
import { mailHeaders, Unsent, Unsure } from '@yaks/host/senders'
import type { Message, Receipt, Sender } from '@yaks/host/senders'
import { posted } from '@yaks/mail/posted'
import type { Observe } from '@yaks/outside'
import { retryAfter } from '@yaks/outside/http'

/** A file as Email Sending takes it, over REST and through the binding. */
export type Enclosure = {
  filename: string
  /** its media type */
  type: string
  disposition: 'attachment'
  /** its bytes, as base64 */
  content: string
}

/** The files a message carries, as Email Sending takes them. */
export let enclosures = (m: Message): { attachments?: Enclosure[] } =>
  m.attachments?.length
    ? {
      attachments: m.attachments.map(({ name, type, bytes }) => ({
        filename: name,
        type,
        disposition: 'attachment',
        content: toBase64(bytes),
      })),
    }
    : {}

/** The Email Sending payload, as the API takes it. */
export type Payload = {
  /** the sender, with a display name taken from the local part */
  from: { address: string; name: string }
  /** the recipients */
  to: string[]
  /** the addresses copied */
  cc?: string[]
  /** the addresses sent a copy no other reader sees */
  bcc?: string[]
  /** where a reply should go — the sender, unless you say otherwise */
  reply_to: string
  /** the subject line */
  subject: string
  /** the body as plain text */
  text: string
  /** the body as HTML */
  html: string
  /** extra headers from the portable sender */
  headers?: Record<string, string>
  /** the files it carries */
  attachments?: Enclosure[]
}

/**
 * A message → the Email Sending payload. Pure, so a test asserts on it without
 * a network anywhere.
 */
export let payload = (m: Message): Payload => {
  let headers = mailHeaders(m)
  return {
    from: { address: m.from, name: m.name ?? m.from.split('@')[0] },
    to: [m.to].flat(),
    ...(m.cc ? { cc: [m.cc] } : {}),
    ...(m.bcc?.length ? { bcc: m.bcc } : {}),
    reply_to: m.replyAddress ?? m.from,
    subject: m.subject,
    text: m.text,
    // The builder requires nonempty text or HTML. A subject-only letter has
    // an empty visible body, not an invalid request (T-64121's real probe).
    html: m.html || (m.text ? '' : '<div></div>'),
    ...(headers ? { headers } : {}),
    ...enclosures(m),
  }
}

/** The part of `fetch` this file uses — satisfied by the web `fetch` and by a
 * Worker's. */
export type Fetch = (url: string, init: RequestInit) => Promise<Response>

/** What the sender needs to reach the account. */
export type Account = {
  /** the Cloudflare account id */
  account: string
  /** an API token that may send mail — never held by this package */
  token: string
  /** the API root, to point a test at a stub (default: the API itself) */
  base?: string
  /** the fetch to call through (default: the global one) */
  fetch?: Fetch
  /** hears how the API fares (@yaks/outside) */
  observe?: Observe
}

// What the API answers with, as far as this file reads it.
type Answer = { success?: boolean; result?: { message_id?: string } }

let parse = (raw: string): Answer => {
  try {
    return JSON.parse(raw) as Answer
  } catch {
    return {} // a non-JSON error body — the status line carries it
  }
}

/**
 * One Email Sending request: the API's one client here, for a caller that
 * builds its own {@link Payload} (several recipients, a display name, a
 * Reply-To of its own). It answers the receipt.
 *
 * A failure rejects with the status and the start of the response body, which
 * is what gets written to the letter as `bounced.reason` — so a bounce records
 * what the API reported, not just "send failed". A letter that never reached
 * the API, or that it declined with a 429, rejects as `Unsent` instead, and
 * one that may have left, as `Unsure`.
 */
export let deliver = (
  { account, token, base, fetch: go = fetch, observe }: Account,
): (body: Payload) => Promise<Receipt> => {
  let root = (base ?? 'https://api.cloudflare.com/client/v4').replace(
    /\/+$/,
    '',
  )
  return async (body: Payload): Promise<Receipt> => {
    let { status, raw } = await posted(
      {
        service: 'cloudflare',
        name: 'POST email/sending',
        attemptTimeout: 60_000,
      },
      async (signal) => {
        let res = await go(`${root}/accounts/${account}/email/sending/send`, {
          method: 'POST',
          headers: {
            authorization: `Bearer ${token}`,
            'content-type': 'application/json',
          },
          body: JSON.stringify(body),
          signal,
        })
        let { status } = res, raw = await res.text(), start = raw.slice(0, 200)
        if (status == 429) {
          throw new Unsent(
            `not sent (HTTP 429): ${start}`,
            retryAfter(res.headers) || 1000,
          )
        }
        if (status >= 500) {
          throw new AttemptFailure({
            error: new Unsure(`send failed (HTTP ${status}): ${start}`, 1000),
            response: res,
          })
        }
        return { status, raw }
      },
      { observe },
    )
    let answer = parse(raw)
    if (status >= 300 || !answer.success) {
      throw new Error(`send failed (HTTP ${status}): ${raw.slice(0, 200)}`)
    }
    let id = String(answer.result?.message_id ?? '').replace(/[<>]/g, '')
    return id ? { id } : {}
  }
}

/**
 * A {@link Sender} over Cloudflare Email Sending: {@link deliver} of the
 * message's {@link payload}.
 *
 * ```ts
 * import { cloudflare } from '@yaks/cloudflare-mail'
 * // in a Worker: cloudflare({ account: env.CF_ACCOUNT, token: env.CF_EMAIL_TOKEN })
 * ```
 */
export let cloudflare = (account: Account): Sender => {
  let post = deliver(account)
  return { send: (message: Message) => post(payload(message)) }
}

/** Build from host configuration, leaving missing credentials waiting. */
export let configured = (
  options: Partial<Account>,
): { sender?: Sender; waiting?: string } =>
  options.account && options.token
    ? {
      sender: cloudflare({
        ...options,
        account: options.account,
        token: options.token,
      }),
    }
    : {
      waiting:
        'waiting for credentials: a cloudflare sender needs `account` and `token`',
    }
