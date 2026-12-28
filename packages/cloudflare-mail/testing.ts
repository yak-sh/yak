// Email Routing's door and Email Sending in memory (not part of the published package).
import type { Inbound } from './receive.ts'

/**
 * The runtime's local email door (`/cdn-cgi/handler/email`), as `wrangler dev`
 * answers it: the envelope off the query string and the letter as the body,
 * handed to the Worker's `email()` as a message. 200 when it was taken, 400
 * carrying the reason when it was refused (`setReject`).
 */
export let emailed = async <E>(
  req: Request,
  email: (
    m: Inbound & { setReject(reason: string): void },
    env: E,
  ) => Promise<void>,
  env: E,
): Promise<Response> => {
  let url = new URL(req.url)
  let raw = await req.text()
  let head = new Map<string, string>()
  let lines = raw.split(/\r?\n\r?\n/, 1)[0].replace(/\r?\n[ \t]+/g, ' ')
  for (let line of lines.split(/\r?\n/)) {
    let at = line.indexOf(':')
    if (at > 0) {
      head.set(
        line.slice(0, at).trim().toLowerCase(),
        line.slice(at + 1).trim(),
      )
    }
  }
  let refused = ''
  await email({
    from: url.searchParams.get('from') ?? '',
    to: url.searchParams.get('to') ?? '',
    headers: { get: (name) => head.get(name.toLowerCase()) ?? null },
    raw: new Response(raw).body!,
    setReject: (why) => void (refused = why),
  }, env)
  return refused
    ? new Response(refused, { status: 400 })
    : new Response('Worker successfully processed email')
}

/** One letter Email Sending took. */
export type Letter = {
  from?: string
  name?: string
  to: string | string[]
  subject: string
  body: string
  replyTo?: string
}

// Every letter to an address at `refused.invalid` is refused, for a test of a
// letter that never leaves.
let REFUSED = 'the destination address is not allowed'
let refuses = (to: string | string[]) =>
  [to].flat().some((t) => t.endsWith('@refused.invalid'))

/** Email Sending, by its API (`fetch`) and its Worker binding, keeping each
 * letter in the inbox of every address it was sent to. */
export let sending = () => {
  let inboxes = new Map<string, Letter[]>()
  let delivered = new EventTarget()
  let wrote = (
    to: string | string[],
    subject: string,
    body = '',
    replyTo?: string,
    from?: { address: string; name: string },
  ) => {
    let letter = {
      to,
      subject,
      body,
      replyTo,
      from: from?.address,
      name: from?.name,
    }
    for (let reader of new Set([to].flat())) {
      let inbox = inboxes.get(reader)
      if (!inbox) inboxes.set(reader, inbox = [])
      inbox.push(letter)
      delivered.dispatchEvent(new Event(reader))
    }
  }
  let fetch = async (req: Request): Promise<Response> => {
    let { to, subject, text, reply_to, from } = await req.json()
    if (refuses(to)) {
      return Response.json({
        success: false,
        errors: [{ code: 10001, message: REFUSED }],
      }, { status: 400 })
    }
    wrote(to, subject, text, reply_to, from)
    return Response.json({ success: true, result: {} })
  }
  return {
    fetch,
    /** Hears an event named for each address a letter reaches. */
    delivered,
    /** Every letter sent to an address, oldest first. */
    inbox: (to: string): Letter[] => structuredClone(inboxes.get(to) ?? []),
    // The same product as a Worker binding (binding.ts), which is how
    // an app's own letters leave.
    binding: {
      send: (l: {
        to: string | string[]
        subject: string
        text?: string
        from?: string | { email: string; name: string }
      }) => {
        if (refuses(l.to)) return Promise.reject(new Error(REFUSED))
        let from = typeof l.from == 'string'
          ? { address: l.from, name: '' }
          : l.from && { address: l.from.email, name: l.from.name }
        wrote(l.to, l.subject, l.text, undefined, from)
        return Promise.resolve({ messageId: crypto.randomUUID() })
      },
    },
  }
}

/** What reads letters: Email Sending, and what waits for the deliveries a
 * request left running. */
export type Mailbox = {
  mail: Pick<ReturnType<typeof sending>, 'inbox' | 'delivered'>
  deliveries?: () => Promise<void>
}

/** Every letter sent to an address, oldest first. A letter addressed to
 * several readers appears in each reader's mailbox. */
export let letters = (k: Mailbox, to: string): Letter[] => k.mail.inbox(to)

// Wait for this delivery, not for every unrelated alarm in the shared kernel.
// A mover or an in-flight request elsewhere can remain active after this
// letter was delivered; its lifetime cannot gate reading the receipt.
let posted = async <T>(
  k: Mailbox,
  to: string,
  find: () => T,
  label: string,
): Promise<NonNullable<T>> => {
  let existing = find()
  if (existing) return existing
  let { promise, resolve, reject } = Promise.withResolvers<NonNullable<T>>()
  let found = () => {
    let value = find()
    if (value) resolve(value)
  }
  k.mail.delivered.addEventListener(to, found)
  let deadline = setTimeout(() => reject(new Error(`No ${label}`)), 20_000)
  try {
    // The observer can start delivery. The letter can arrive while it is
    // still waiting on other requests.
    if (k.deliveries) void Promise.resolve().then(k.deliveries).catch(reject)
    return await promise
  } finally {
    clearTimeout(deadline)
    k.mail.delivered.removeEventListener(to, found)
  }
}

// The latest letter to an address that says a thing, past the letters it had
// already received, waited for. The pool sends a letter after the write that
// asked for it commits, so a request that answered may not have sent its letter
// yet: when an earlier letter says the same thing, `after` (the count of
// `letters` taken before the request) is what makes this the request's own.
export let letter = (
  k: Mailbox,
  to: string,
  saying: string,
  after = 0,
) =>
  posted(
    k,
    to,
    () =>
      letters(k, to).slice(after).findLast((l) =>
        `${l.subject}\n${l.body}`.includes(saying)
      ),
    `a letter for ${to} saying ${saying}`,
  )

let DIGITS = /\b(\d{6})\b/

// The code in the latest letter to an address that carries one, past the
// letters already received before requesting another sign-in. Another letter
// to the address (an invitation the pool sends after its write commits) can
// land after the code's, so the newest letter is not always the code's.
export let mailed = (
  k: Mailbox,
  to: string,
  after = 0,
) =>
  posted(
    k,
    to,
    () =>
      letters(k, to).slice(after).map((l) => DIGITS.exec(l.subject)?.[1])
        .findLast(Boolean) ?? '',
    `a code letter for ${to}`,
  )

// Deliver an RFC 5322 letter through a kernel's email door (`emailed`).
export let arrives = (
  k: {
    host: string
    at: (host: string, path: string, init: RequestInit) => Promise<Response>
  },
  m: { from: string; to: string; raw: string },
) =>
  k.at(
    k.host,
    `/cdn-cgi/handler/email?from=${encodeURIComponent(m.from)}` +
      `&to=${encodeURIComponent(m.to)}`,
    { method: 'POST', body: m.raw },
  )

/**
 * One letter as it travels: headers, a blank line, the words. `Message-ID` and
 * `From` are defaulted because the runtime's local door refuses a message
 * missing either — it parses both to build the message it hands the handler —
 * and a letter in life always carries them.
 */
export let rfc822 = (head: Record<string, string>, body: string) =>
  Object.entries({
    'Message-ID': `<${crypto.randomUUID()}@probe.example>`,
    From: 'Someone <someone@probe.example>',
    ...head,
  }).map(([k, v]) => `${k}: ${v}`).join('\r\n') + `\r\n\r\n${body}`
