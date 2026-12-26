import PostalMime from 'postal-mime'
import { fromBase64url, toBase64, toBase64url } from '@yaks/fp'
import {
  AwaitingSender,
  type Incoming,
  mailHeaders,
  type Message,
  type Sender,
  Undeliverable,
  Unsent,
  Unsure,
} from '@yaks/host/senders'
import { unconnected } from '@yaks/outside/http'
import { CallError } from '@yaks/tools/errors'

/** The integration a Gmail account connects through. */
export let GMAIL = 'gmail'

let API = 'https://gmail.googleapis.com/gmail/v1/users/me'
let utf8 = (text: string) => new TextEncoder().encode(text)
let encoded = (text: string) => toBase64(utf8(text))
let body = (text: string) => encoded(text).replace(/.{76}/g, '$&\r\n')
let line = (text: string) => text.replace(/[\r\n]+/g, ' ').trim()
let word = (text: string) =>
  /^[\x20-\x7e]*$/.test(text) ? text : `=?UTF-8?B?${encoded(text)}?=`
let address = (text: string) => text.trim().toLowerCase()

/** The plain text message a Gmail account sends as itself, or saves as a draft. */
export let plainLetter = (a: {
  to: string[]
  cc?: string[]
  subject: string
  text: string
}): string =>
  toBase64url(utf8([
    `To: ${a.to.map(line).join(', ')}`,
    ...a.cc?.length ? [`Cc: ${a.cc.map(line).join(', ')}`] : [],
    `Subject: ${word(line(a.subject))}`,
    'MIME-Version: 1.0',
    'Content-Type: text/plain; charset=UTF-8',
    'Content-Transfer-Encoding: base64',
    '',
    body(a.text),
  ].join('\r\n')))

/** The raw MIME Gmail sends, including the headers used to thread replies. */
export let gmailLetter = (m: Message, id?: string): string => {
  let boundary = 'yak-' + crypto.randomUUID()
  let who = m.name ? `${word(line(m.name))} <${line(m.from)}>` : line(m.from)
  if (m.name && /^[\x20-\x7e]*$/.test(line(m.name))) {
    who = `"${line(m.name).replace(/["\\]/g, '\\$&')}" <${line(m.from)}>`
  }
  let headers = [
    `From: ${who}`,
    `To: ${[m.to].flat().map(line).join(', ')}`,
    ...(m.cc ? [`Cc: ${line(m.cc)}`] : []),
    ...(m.bcc?.length ? [`Bcc: ${m.bcc.map(line).join(', ')}`] : []),
    `Subject: ${word(line(m.subject))}`,
    ...(id ? [`Message-ID: <${id}>`] : []),
    ...(m.replyAddress ? [`Reply-To: ${line(m.replyAddress)}`] : []),
    ...Object.entries(mailHeaders(m) ?? {}).map(([key, value]) =>
      `${key}: ${value}`
    ),
    'MIME-Version: 1.0',
  ]
  let part = (type: string, text: string) => [
    `--${boundary}`,
    `Content-Type: text/${type}; charset=UTF-8`,
    'Content-Transfer-Encoding: base64',
    '',
    body(text),
  ]
  let words = [
    `Content-Type: multipart/alternative; boundary="${boundary}"`,
    '',
    ...part('plain', m.text),
    ...part('html', m.html),
    `--${boundary}--`,
    '',
  ]
  // Files go beside the words, in a multipart/mixed around them both.
  let mixed = 'yak-' + crypto.randomUUID()
  let content = m.attachments?.length
    ? [
      `Content-Type: multipart/mixed; boundary="${mixed}"`,
      '',
      `--${mixed}`,
      ...words,
      ...m.attachments.flatMap((file) => [
        `--${mixed}`,
        `Content-Type: ${line(file.type)}`,
        'Content-Transfer-Encoding: base64',
        `Content-Disposition: attachment; filename*=UTF-8''${
          encodeURIComponent(line(file.name)).replace(
            /['()*]/g,
            (c) => '%' + c.charCodeAt(0).toString(16).toUpperCase(),
          )
        }`,
        '',
        toBase64(file.bytes).replace(/.{76}/g, '$&\r\n'),
      ]),
      `--${mixed}--`,
      '',
    ]
    : words
  return toBase64url(utf8([...headers, ...content].join('\r\n')))
}

type Call = (req: Request) => Promise<Response>

// What a person reads when Gmail stops a letter. Gmail's own words go to the log.
let LIMITED = 'Sending is paused for a moment. It goes shortly.'
let REFUSED = "The address didn't accept the letter."
let NOT_SENT = 'The letter did not leave: the mail service did not accept it.'

class GmailError extends Error {
  constructor(readonly operation: string, readonly status: number) {
    super(`Gmail ${operation} returned ${status}`)
  }
}

let ask = async <T>(
  call: Call,
  path: string,
  query: Record<string, string> = {},
  data?: object,
): Promise<T> => {
  let at = new URL(API + path)
  at.search = new URLSearchParams(query).toString()
  let res = await call(
    new Request(
      at,
      data
        ? {
          method: 'POST',
          headers: { 'content-type': 'application/json' },
          body: JSON.stringify(data),
        }
        : undefined,
    ),
  )
  if (!res.ok) {
    await res.body?.cancel()
    throw new GmailError(
      path.replace(/\/messages\/[^/]+$/, '/messages/:id'),
      res.status,
    )
  }
  return await res.json() as T
}

// What a send with no answer from Gmail means for the letter: unless the
// connection was never made, it may have left. A refusal to send it at all is
// thrown as it is.
let unanswered = (error: unknown) =>
  error instanceof CallError || error instanceof Unsent ||
    error instanceof Undeliverable
    ? error
    : unconnected(error)
    ? new Unsent('Waiting for Gmail.', 60_000, undefined, { cause: error })
    : new Unsure('Gmail did not say whether it took the letter', 60_000, {
      cause: error,
    })

let gone = (error: unknown) =>
  error instanceof GmailError && error.status == 404

/** The mailbox identity and the Gmail history position from which new mail starts. */
export let gmailProfile = async (
  call: Call,
  expected: string,
): Promise<string> => {
  let { emailAddress, historyId } = await ask<{
    emailAddress?: string
    historyId?: string
  }>(call, '/profile')
  if (address(emailAddress ?? '') != address(expected) || !historyId) {
    throw new Error('Gmail returned a different mailbox or no history position')
  }
  return historyId
}

type SendAs = {
  sendAsEmail: string
  isPrimary?: boolean
  verificationStatus?: string
}

/** Gmail's accepted addresses, after checking that this is the selected account. */
export let gmailAddresses = async (
  call: Call,
  expected: string,
): Promise<Set<string>> => {
  let { sendAs = [] } = await ask<{ sendAs?: SendAs[] }>(
    call,
    '/settings/sendAs',
  )
  let primary = sendAs.find((one) => one.isPrimary)
  if (address(primary?.sendAsEmail ?? '') != address(expected)) {
    throw new Error('Gmail returned a different sending account')
  }
  return new Set(
    sendAs
      .filter((one) => one.isPrimary || one.verificationStatus == 'accepted')
      .map((one) => address(one.sendAsEmail)),
  )
}

/** A connection granted only gmail.send cannot list aliases. Send as the
 * signed-in account and preserve Gmail's message id for follow-up reads. */
export let gmailSend = async (
  call: Call,
  mail: Message,
): Promise<{ id: string }> => {
  let raw = plainLetter({
    to: [mail.to].flat(),
    cc: mail.cc ? [mail.cc] : [],
    subject: mail.subject,
    text: mail.text,
  })
  try {
    let sent = await ask<{ id?: string }>(call, '/messages/send', {}, { raw })
    if (!sent.id) throw new Error('Gmail did not confirm the message id')
    return { id: sent.id }
  } catch (e) {
    if (e instanceof GmailError) {
      if (e.status == 429) throw new Unsent(LIMITED, 60_000, e.message)
      if (e.status == 401) {
        throw new AwaitingSender('Reconnect Gmail to send.', 60_000, e.message)
      }
      if (e.status == 400) throw new Undeliverable(REFUSED, e.message)
      // The letter did not leave. Gmail's own words stay on the cause.
      if (e.status < 500) throw new Error(NOT_SENT, { cause: e })
    }
    throw unanswered(e)
  }
}

export let gmailSender = (call: Call, expected: string): Sender => ({
  send: async (message) => {
    let from = address(message.from)
    let allowed = await gmailAddresses(call, expected).catch((error) => {
      throw new Unsent(
        'Mail is waiting for the Gmail mailbox to answer.',
        60_000,
        error instanceof Error
          ? error.message
          : 'Could not check Gmail aliases',
      )
    })
    if (!allowed.has(from)) {
      throw new Undeliverable(
        'This mailbox can’t send as that address.',
        `${from} is not a verified Gmail Send mail as address`,
      )
    }
    let id = `${message.id ?? crypto.randomUUID()}@${expected.split('@')[1]}`
    try {
      await ask(call, '/messages/send', {}, { raw: gmailLetter(message, id) })
    } catch (error) {
      if (error instanceof GmailError && error.status == 429) {
        throw new Unsent(LIMITED, 60_000, error.message)
      }
      if (error instanceof GmailError && error.status == 400) {
        throw new Undeliverable(REFUSED, error.message)
      }
      if (error instanceof GmailError && error.status < 500) {
        // The letter did not leave. Gmail's own words stay on the cause.
        throw new Error(NOT_SENT, { cause: error })
      }
      throw unanswered(error)
    }
    return { id }
  },
})

type MessageKey = { id: string }
type History = {
  historyId: string
  history?: { messagesAdded?: { message: MessageKey }[] }[]
  nextPageToken?: string
}
type Listing = { messages?: MessageKey[]; nextPageToken?: string }
type Unread = { internalDate?: string; labelIds?: string[]; raw?: string }
let excluded = new Set(['SENT', 'DRAFT', 'SPAM', 'TRASH', 'CHAT'])

let incoming = async (
  encoded: string,
  addresses: Set<string>,
  primary: string,
): Promise<Incoming | undefined> => {
  let raw = fromBase64url(encoded)
  let mail = await PostalMime.parse(raw)
  if (!mail.from?.address) return
  let headers = new Map(mail.headers.map(({ key, value }) => [key, value]))
  let recipients = [...mail.to ?? [], ...mail.cc ?? []].flatMap((one) =>
    'group' in one ? one.group ?? [] : [one]
  )
  let to = [
    ...recipients.map((one) => one.address ?? ''),
    headers.get('x-original-to') ?? '',
    headers.get('delivered-to') ?? '',
  ].map(address).find((one) => one != primary && addresses.has(one)) ?? primary
  if (mail.subject != null) headers.set('subject', mail.subject)
  if (mail.messageId) headers.set('message-id', mail.messageId)
  return {
    from: mail.from.address,
    name: mail.from.name,
    to,
    headers: {
      get: (name) => headers.get(name.toLowerCase()) ?? null,
      entries: () => headers.entries(),
    },
    text: mail.text ?? '',
    html: mail.html,
    attachments: mail.attachments.map((file) => ({
      name: file.filename ?? '',
      type: file.mimeType || 'application/octet-stream',
      bytes: typeof file.content == 'string'
        ? utf8(file.content)
        : new Uint8Array(file.content),
    })),
    sources: [{
      name: 'message.eml',
      type: 'message/rfc822',
      bytes: new Uint8Array(raw),
    }],
  }
}

/** The activation time is the lower bound even if Gmail expires a history ID. */
export type GmailCursor = { history: string; since: string; through: string }
export let gmailStart = async (
  call: Call,
  primary: string,
  started: string,
): Promise<GmailCursor> => ({
  history: await gmailProfile(call, primary),
  since: started,
  through: started,
})

/** A poll reads message content only after Gmail's delivery time and labels
 * have been checked. Advance the cursor only once every arrival is filed. */
export let gmailPoll = async (
  call: Call,
  primary: string,
  cursor: GmailCursor,
  started: string,
  file: (id: string, mail: Incoming) => Promise<unknown>,
): Promise<GmailCursor> => {
  let seen = new Set<string>()
  let since = Date.parse(cursor.since)
  let addresses: Promise<Set<string>> | undefined
  let receive = async ({ id }: MessageKey) => {
    if (seen.has(id)) return
    seen.add(id)
    let path = '/messages/' + encodeURIComponent(id)
    let get = (query: Record<string, string>) =>
      ask<Unread>(call, path, query)
        .catch((error) => gone(error) ? undefined : Promise.reject(error))
    let meta = await get({ format: 'full', fields: 'internalDate,labelIds' })
    if (!meta || meta.labelIds?.some((label) => excluded.has(label))) return
    let at = Number(meta.internalDate)
    if (!meta.internalDate || !Number.isFinite(at)) {
      throw new Error('Gmail returned no message delivery time')
    }
    if (at < since) return
    addresses ??= gmailAddresses(call, primary)
    let verified = await addresses
    let full = await get({ format: 'raw', fields: 'raw' })
    if (full && !full.raw) throw new Error('Gmail returned no message content')
    let mail = full?.raw && await incoming(full.raw, verified, primary)
    if (mail) await file(id, mail)
  }
  let page = ''
  try {
    do {
      let history = await ask<History>(call, '/history', {
        startHistoryId: cursor.history,
        historyTypes: 'messageAdded',
        maxResults: '100',
        ...(page ? { pageToken: page } : {}),
      })
      for (let event of history.history ?? []) {
        for (let { message } of event.messagesAdded ?? []) {
          await receive(message)
        }
      }
      page = history.nextPageToken ?? ''
      if (!page) {
        if (!history.historyId) {
          throw new Error('Gmail returned no history position')
        }
        return { ...cursor, history: history.historyId, through: started }
      }
    } while (page)
  } catch (error) {
    if (!(gone(error) && (error as GmailError).operation == '/history')) {
      throw error
    }
  }
  // Capture the replacement position before the search, so a delivery during
  // the search is considered by the next history poll.
  let history = await gmailProfile(call, primary)
  let after = Math.floor(Date.parse(cursor.through) / 1000) - 1
  page = ''
  do {
    let listing = await ask<Listing>(call, '/messages', {
      q: `after:${after}`,
      maxResults: '100',
      ...(page ? { pageToken: page } : {}),
    })
    for (let message of listing.messages ?? []) await receive(message)
    page = listing.nextPageToken ?? ''
  } while (page)
  return { ...cursor, history, through: started }
}
