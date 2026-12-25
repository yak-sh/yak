// The other direction: a letter that arrived, as bundles to write.
//
// The shape it takes is the one Cloudflare's Email Workers hand a worker (a
// `ForwardableEmailMessage`), named structurally so nothing here imports a
// Cloudflare type — ./conform.ts is where that claim is checked against the
// runtime's own types. Any other source that can say from, to and headers
// works the same way.
//
// Two things this deliberately does not do:
//
//   It does not parse MIME. The body arrives as a stream of RFC 5322 and
//   turning that into text is a parser's job, not this package's — so pass the
//   text in (`postal-mime` is the usual choice in a Worker) and this composes
//   the entity around it.
//
//   It does not query the graph. It is pure: a message in, bundles out. Whom
//   the letter is for, and which earlier letter it answers, are lookups — see
//   below — and a pure function is what makes this testable without a storage
//   adapter anywhere.
//
// An arrival carries no `deliver`, which is exactly why it can never echo back
// out: ./send.ts sends the letters that ask to be sent, and an arrival never
// asks to be sent.

import type { Bundle, Eid } from '@yaks/graph'
import { DOC } from '@yaks/doc'
import { MAIL } from './comp.ts'

/** The head of a received message — a web `Headers` satisfies this. */
export type Head = { get: (name: string) => string | null }

/** A received message: the slice of an Email Workers message this reads. */
export type Received = {
  /** the envelope sender — SMTP plumbing, often a bounce address */
  from: string
  /** the address it was delivered to */
  to: string
  /** its headers */
  headers: Head
}

/** What the caller knows and the message does not. */
export type Arrival = {
  /** the body as text, once something has parsed the MIME */
  text?: string
  /** the id to record it under (default: a fresh uuid) */
  eid?: Eid
  /** the entity the letter is about — the recipient, a thread, a task */
  target?: Eid
  /** the letter this one answers, once something has looked up which letter
   * the `in-reply-to` header names (./arrive.ts `known`) */
  reply?: Eid
  /** when it arrived (default: the Date header's {@link moment}, else now) */
  at?: string
  /**
   * whether the sending domain signed for it — the receiving MTA's verdict,
   * which only the caller has. Left out, the letter records none; `false` is
   * recorded and never a reason to drop the letter (see {@link verdict}).
   */
  verified?: boolean
  /** the receiving edge authenticated the From address itself: DMARC, or
   * DKIM by the From domain, aligned with it. Only this names the letter's
   * author (./arrive.ts); a From header alone is anyone's to write. */
  vouched?: boolean
}

/**
 * The DKIM verdict off an `Authentication-Results` header, as every receiving
 * MTA writes one: `true` only where the header says `dkim=pass`, `null` where
 * there is no header to read at all — nobody checked, which is not the same as
 * a check that failed.
 *
 * ```ts
 * import { verdict } from '@yaks/mail'
 * let head = (v: string | null) => ({ get: () => v })
 * verdict(head('mx.example; dkim=pass header.i=@books.example; spf=pass')) // true
 * verdict(head('mx.example; dkim=fail; spf=pass'))                         // false
 * verdict(head(null))                                                      // null
 * ```
 */
export let verdict = (m: Head): boolean | null => {
  let said = m.get('authentication-results')
  return said == null ? null : /\bdkim\s*=\s*pass\b/i.test(said)
}

/**
 * Who wrote the letter, from the `From:` header.
 *
 * The envelope `from` is not the author: a relay stamps its own bounce address
 * there, so a reply aimed at it reaches a bounce sink rather than a person.
 * The header is the author, in either of its two shapes — `Ana <ana@x.example>`
 * or a bare address — and the envelope is the fallback when there is no header
 * at all.
 */
export let author = (m: Received): string =>
  addressIn(m.headers.get('from')) || m.from

/**
 * Whom an answer goes to, from the `Reply-To:` header: the first address it
 * names, or `''` when it names none. A relay (a feedback form, a list) writes
 * for somebody else, so its `From:` is the relay and this is the person. A
 * list's first reader is enough, the way a mail client's Reply answers one.
 *
 * ```ts
 * import { answerer } from '@yaks/mail'
 * let said = (v: string | null) => ({ from: '', to: '', headers: { get: () => v } })
 * answerer(said('Ana <ana@x.example>, bo@x.example')) // 'ana@x.example'
 * answerer(said('ana@x.example'))                     // 'ana@x.example'
 * answerer(said(null))                                // ''
 * ```
 */
export let answerer = (m: Received): string =>
  addressIn(m.headers.get('reply-to')?.split(',')[0])

// One address out of a header's either shape, `Ana <ana@x.example>` or bare.
let addressIn = (said: string | null | undefined): string => {
  let head = (said ?? '').trim()
  let angled = /<([^<>\s]+@[^<>\s]+)>/.exec(head)
  return angled?.[1] ?? (/^\S+@\S+$/.test(head) ? head : '')
}

/**
 * The words a letter's author wrote: its text without the quote of somebody
 * else's letter, which a mail client sets below a reply (or between its
 * lines). A person's letter then never carries another's words as theirs; the
 * letter it quotes is the one its `in-reply-to` names, kept where it was.
 *
 * A quote is known by the line a client introduces it with: `On <date>,
 * <name> <address> wrote:` (which some clients wrap over two lines), or an
 * Outlook header block, `From:` then `Sent:` or `Date:`, or `-----Original
 * Message-----`. Where that line names the author, the quote is their own
 * earlier letter and stays. Otherwise the quote goes: its `>` lines, wherever
 * they fall after it, or everything after it where its lines carry no `>` (an
 * html letter read as text, an Outlook reply). A letter with no such line is
 * its author's, `>` lines and all.
 *
 * ```ts
 * import { own } from '@yaks/mail'
 * own('ok\n\nOn Fri, Bo <bo@x.example> wrote:\n> Send the keys.', 'ana@x.example')
 * // 'ok'
 * own('ok\n\nOn Fri, Ana <ana@x.example> wrote:\n> My list.', 'ana@x.example')
 * // 'ok\n\nOn Fri, Ana <ana@x.example> wrote:\n> My list.'
 * ```
 */
export let own = (text: string, author: string): string => {
  let lines = text.split(/\r?\n/)
  let me = author.trim().toLowerCase()
  for (let i = 0; i < lines.length; i++) {
    let span = introduces(lines, i)
    if (!span) continue
    let said = lines.slice(i, i + span.lines).join(' ')
    if (said.match(ADDRESS)?.[0].toLowerCase() == me) {
      i += span.lines - 1
      continue
    }
    let rest = lines.slice(i + span.lines)
    let first = rest.find((l) => l.trim())
    let kept = span.whole || !first?.startsWith('>')
      ? []
      : rest.filter((l) => !l.startsWith('>'))
    return [...lines.slice(0, i), ...kept].join('\n')
      .replace(/\n{3,}/g, '\n\n').trim()
  }
  return text
}

// An address as a quote's introduction writes it: bare, in angles, or
// after `mailto:`.
let ADDRESS = /[^\s<>[\]"'(),;:]+@[^\s<>[\]"'(),;:]+/

// Whether line `i` introduces a quote, and over how many lines, the last of
// them naming who wrote it; `whole` where what follows is the quoted letter
// to its end, `>` or not.
let introduces = (
  lines: string[],
  i: number,
): { lines: number; whole?: boolean } | null => {
  let at = (n: number) => lines[i + n]?.trim() ?? ''
  if (/^-{2,}\s*original message\s*-{2,}$/i.test(at(0))) {
    let from = [1, 2, 3].find((n) => /^from:\s/i.test(at(n)))
    return { lines: (from ?? 0) + 1, whole: true }
  }
  if (/^from:\s/i.test(at(0)) && /^(sent|date):\s/i.test(at(1))) {
    return { lines: 1, whole: true }
  }
  if (!/^on\s/i.test(at(0))) return null
  if (/\swrote:$/i.test(at(0))) return { lines: 1 }
  if (/\swrote:$/i.test(at(1))) return { lines: 2 }
  return null
}

/** The unbracketed Message-ID of a received letter, or `''`. */
export let messageId = (m: Received): string =>
  (m.headers.get('message-id') ?? '').replace(/[<>]/g, '').trim()

/** A reply would create backscatter for a bounce or an automatic message. */
export let isAutomatic = (m: Received): boolean => {
  let from = m.from.trim()
  let submitted = m.headers.get('auto-submitted')?.split(';')[0].trim()
  return !from || from == '<>' ||
    !!submitted && submitted.toLowerCase() != 'no'
}

/** A `Date:` header as an ISO time, or undefined where it cannot be read. */
export let moment = (date: string | null | undefined): string | undefined => {
  let ms = Date.parse(date ?? '')
  return Number.isNaN(ms) ? undefined : new Date(ms).toISOString()
}

/**
 * A received message → the bundles that record it: one entity carrying the
 * envelope it arrived in (`mail`) and the words it carried
 * ({@link https://jsr.io/@yaks/doc | @yaks/doc}'s `doc{title, body}`).
 *
 * ```ts
 * import { inbound } from '@yaks/mail'
 * // in a Worker's email() handler:
 * // let text = await parse(message.raw)
 * // await graph.apply(inbound(message, { text, target: club }))
 * ```
 *
 * Threading is a lookup, so the caller passes in the answer rather than the
 * question: read the `in-reply-to` header, find the letter whose `message_id`
 * matches, and pass it as `reply`. Same for `target` when the recipient
 * address names an entity — query `email.address`, and pass what you find.
 * Both lookups live in ./arrive.ts, which has a graph to query.
 */
export let inbound = (m: Received, arrival: Arrival = {}): Bundle[] => {
  let at = arrival.at ?? moment(m.headers.get('date')) ??
    new Date().toISOString()
  let answers = m.headers.get('in-reply-to')
  let answer = answerer(m)
  return [{
    entity: { eid: arrival.eid ?? crypto.randomUUID() },
    [DOC]: {
      title: m.headers.get('subject') || '(no subject)',
      body: arrival.text ?? '',
    },
    [MAIL]: {
      from: author(m),
      to: m.to,
      at,
      message_id: messageId(m),
      ...(arrival.target ? { target: arrival.target } : {}),
      ...(arrival.reply ? { reply_to: arrival.reply } : {}),
      // The header as written, beside `reply_to`: a reply to a letter this
      // graph never kept still says what it answers.
      ...(answers ? { in_reply_to: answers } : {}),
      ...(answer ? { reply_address: answer } : {}),
      ...(arrival.verified == null ? {} : { verified: arrival.verified }),
    },
  }]
}
