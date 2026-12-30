// Resend's signed events and receiving API. Provider ids remain in this file;
// callers receive a neutral letter, or a correlation id and RFC Message-ID.
import {
  type Delivery,
  type Incoming,
  type MailSource,
  type Notice,
  Unsigned,
} from '@yaks/host/senders'
import { type Answer, ask, type Door, root } from './api.ts'

export { Unsigned }

export type Event = {
  type: string
  created_at?: string
  data: {
    email_id?: string
    failed?: { reason?: string }
    message_id?: string
    to?: string[]
    cc?: string[]
    bcc?: string[]
    received_for?: string[]
    tags?: Record<string, string>
    headers?: { name: string; value: string }[]
  }
}
type ReceivedEmail = {
  from: string
  to: string[]
  cc?: string[]
  bcc?: string[]
  received_for?: string[]
  subject?: string
  message_id: string
  headers?: Record<string, string>
  text?: string
  html?: string
  authentication?: { spf?: string; dkim?: string; dmarc?: string } | null
  attachments?: unknown[]
  data?: { download_url: string; filename?: string; content_type?: string }[]
}
export type Receiving = Door & {
  /** a `full_access` key: a sending key cannot read received mail */
  token?: string
  /** Hand authenticated arrivals off to the host for later retrieval. */
  defer?: boolean
  base?: string
}

let bytes = (value: string) =>
  Uint8Array.from(atob(value), (c) => c.charCodeAt(0))
let text = new TextEncoder()

/** Verify the unparsed webhook body with its endpoint's signing key. */
export let event = async (
  request: Request,
  secret: string,
  now: number = Date.now(),
): Promise<Event> => {
  let id = request.headers.get('svix-id')
  let at = request.headers.get('svix-timestamp') ?? ''
  let signatures = request.headers.get('svix-signature') ?? ''
  if (!id || !/^\d+$/.test(at) || Math.abs(now / 1000 - Number(at)) > 300) {
    throw new Unsigned('Resend webhook needs a fresh signed timestamp')
  }
  let raw = await request.text()
  let key = await crypto.subtle.importKey(
    'raw',
    bytes(secret.replace(/^whsec_/, '')),
    { name: 'HMAC', hash: 'SHA-256' },
    false,
    ['verify'],
  )
  for (let signature of signatures.split(' ')) {
    let [version, digest] = signature.split(',')
    if (version != 'v1' || !digest) continue
    let decoded: Uint8Array<ArrayBuffer>
    try {
      decoded = bytes(digest)
    } catch {
      continue
    }
    if (
      await crypto.subtle.verify(
        'HMAC',
        key,
        decoded,
        text.encode(`${id}.${at}.${raw}`),
      )
    ) {
      let parsed: unknown = JSON.parse(raw)
      if (
        parsed && typeof parsed == 'object' && 'type' in parsed &&
        'data' in parsed
      ) {
        return parsed as Event
      }
    }
  }
  throw new Unsigned('Resend webhook signature does not match')
}

// What each event says became of the letter. The words are ours: a server's
// own can quote the letter.
let outcomes: Record<string, (data: Event['data']) => Partial<Delivery>> = {
  'email.sent': () => ({}),
  'email.delivered': () => ({ outcome: 'delivered' }),
  'email.delivery_delayed': () => ({
    outcome: 'delayed',
    reason: 'Their mail server is not taking it yet. We keep trying.',
  }),
  'email.bounced': () => ({
    outcome: 'bounced',
    reason: 'Their mail server refused the letter.',
    refused: true,
  }),
  'email.suppressed': () => ({
    outcome: 'bounced',
    reason:
      'The mail service blocks this address after an earlier bounce or complaint, so the letter was never sent.',
  }),
  'email.failed': ({ failed }) => ({
    outcome: 'bounced',
    reason: 'The mail service could not send the letter' +
      (/^[a-z_]+$/.test(failed?.reason ?? '') ? ` (${failed!.reason}).` : '.'),
  }),
  'email.complained': () => ({ outcome: 'complained' }),
}

/** What a signed event says of the caller's letter: its RFC Message-ID, and
 * what became of it. None for an event about anything else. */
export let receipt = (event: Event): Delivery | undefined => {
  let { tags, message_id, headers, to } = event.data
  let letter = tags?.yak_letter
  if (!letter || !Object.hasOwn(outcomes, event.type)) return
  let id = message_id ??
    headers?.find((h) => h.name.toLowerCase() == 'message-id')?.value
  return {
    letter,
    ...id ? { id: id.replace(/[<>]/g, '') } : {},
    ...to ? { to } : {},
    ...event.created_at ? { at: event.created_at } : {},
    ...outcomes[event.type](event.data),
  }
}

// One address out of either shape, `Ann <ann@example.com>` or bare.
let address = (said: string) => (/<([^>]+)>/.exec(said)?.[1] ?? said).trim()

// The body of an answer, or a failure that says its status.
let held = <T>({ body, status, counted }: Answer<T>, failed: string): T => {
  if (body !== undefined) return body
  throw Object.assign(
    new Error(`${failed} (HTTP ${status})`),
    counted ? { counted } : {},
  )
}

/** Receive full content and attachments, one letter for each recipient it
 * names: its To, Cc and Bcc, and those Resend received it for. This
 * explicitly needs a receiving credential: a sending-only key cannot retrieve
 * bodies or attachments. */
export let received = async (
  options: Receiving,
  email: string,
): Promise<Incoming[]> => decoded(await retrieved(options, email), options)

/** The provider responses needed to relay a received letter. Attachment
 * bytes travel separately from the provider's expiring download URLs. */
export type Retrieved = { mail: string; attachments?: string }

export let retrieved = async (
  options: Receiving,
  email: string,
): Promise<Retrieved> => {
  if (!options.token) throw new Error('Resend receiving key is not configured')
  let get = async (path: string) => {
    let answer = await ask(
      { name: 'GET emails/receiving', replay: { kind: 'read' } },
      `${root(options.base)}${path}`,
      { headers: { authorization: `Bearer ${options.token}` } },
      (r) => r.text(),
      options,
    )
    return held(answer, 'Resend receive failed')
  }
  let path = `/emails/receiving/${encodeURIComponent(email)}`
  let mail = await get(path)
  let found = JSON.parse(mail) as ReceivedEmail
  return {
    mail,
    ...found.attachments?.length
      ? { attachments: await get(`${path}/attachments`) }
      : {},
  }
}

export let decoded = async (
  raw: Retrieved,
  door: Door = {},
): Promise<Incoming[]> => {
  let mail = JSON.parse(raw.mail) as ReceivedEmail
  let attached = raw.attachments
    ? JSON.parse(raw.attachments) as ReceivedEmail
    : { data: [] }
  let sources: MailSource[] = [
    {
      name: 'message.json',
      type: 'application/json',
      bytes: text.encode(raw.mail),
    },
    ...raw.attachments
      ? [{
        name: 'attachments.json',
        type: 'application/json',
        bytes: text.encode(raw.attachments),
      }]
      : [],
  ]
  let attachments: Incoming['attachments'] = []
  for (let a of attached.data ?? []) {
    // The signed download URL authorizes these bytes; never send the API key.
    let url = new URL(a.download_url)
    if (url.protocol != 'https:') {
      throw new Error('Resend attachment needs HTTPS')
    }
    let answer = await ask(
      { name: 'GET attachment', replay: { kind: 'read' }, timeout: 60_000 },
      url.href,
      {},
      async (r) => new Uint8Array(await r.arrayBuffer()),
      door,
    )
    attachments.push({
      name: a.filename ?? '',
      type: a.content_type ?? 'application/octet-stream',
      bytes: held(answer, 'Resend attachment failed'),
    })
  }
  let headers = new Headers(mail.headers ?? {})
  let author = headers.get('from') || mail.from
  headers.set('from', address(author))
  headers.set('subject', mail.subject ?? '')
  headers.set('message-id', mail.message_id)
  let name = /^\s*"?([^"<]*?)"?\s*</.exec(author)?.[1]
  let recipients = new Map(
    [mail.to, mail.cc, mail.bcc, mail.received_for].flat()
      .filter((to): to is string => !!to)
      .map((to) => [address(to).toLowerCase(), address(to)]),
  )
  // Only the receiving server's verdict vouches for the author. Supplied
  // Authentication-Results headers do not. Resend's DKIM passes only for a
  // signature by the From domain, and its DMARC only aligned with it.
  let checked = mail.authentication
  return [...recipients.values()].map((to) => ({
    ...name ? { name } : {},
    from: address(headers.get('return-path') || mail.from),
    to,
    headers,
    text: mail.text ?? '',
    html: mail.html ?? '',
    ...checked ? { verified: checked.dkim == 'pass' } : {},
    vouched: checked?.dmarc == 'pass',
    attachments,
    sources,
  }))
}

/** A signed provider event at the neutral receipt boundary, verified with
 * the endpoint's signing secret. Where the host takes mail in (`receiving`),
 * a received letter is read in full with its key. */
export let notification = async (
  request: Request,
  secret: string | undefined,
  receiving?: Receiving,
): Promise<Notice> => {
  if (!secret) throw new Error('Resend webhook secret is not configured')
  let original = request.clone()
  let arrived = await event(request, secret)
  if (arrived.type == 'email.received') {
    let email = arrived.data.email_id
    if (!receiving) return {}
    if (!email) throw new Error('Resend arrival has no email id')
    if (!receiving.token && receiving.defer) return { pending: email }
    let letters = await received(receiving, email)
    let bytes = new Uint8Array(await original.arrayBuffer())
    for (let mail of letters) {
      mail.sources = [...mail.sources ?? [], {
        name: 'event.json',
        type: 'application/json',
        bytes,
      }, {
        name: 'event-envelope.json',
        type: 'application/json',
        bytes: text.encode(JSON.stringify({
          url: original.url,
          method: original.method,
          headers: [...original.headers],
        })),
      }]
    }
    return { letters }
  }
  let found = receipt(arrived)
  if (
    found && !found.id &&
    ['email.sent', 'email.delivered'].includes(arrived.type)
  ) throw new Error('Resend receipt has no RFC Message-ID')
  return { tags: arrived.data.tags, receipt: found }
}
