/**
 * yaks.app's letters to its members (T-7468): an occasional letter from the
 * platform itself, from its own address, to everyone with an account who has
 * not unsubscribed. A letter is a row in the directory, `member_letter{}` with
 * its subject and Markdown words in `doc{title, body}`, written by whoever
 * writes for yaks.app. Two marks send it:
 *
 * 1. `member_letter_proof{to, at}` sends it once to `to` alone, as the member
 *    holding that address reads it, to look at first.
 * 2. `member_letter_sent{at}` sends it to every member: one letter each, with
 *    an eid derived from the letter and the reader, so a retry sends nobody a
 *    second.
 *
 * Each copy is the reader's own: `{name}` in the body is their first name,
 * and a line holding only `{invite}` is their invite to yaks.app, drawn as a
 * card in the HTML, their QR code itself beside their link, and as two links
 * in the plain text. The QR code is a PNG yaks.app draws at
 * `/i/<code>/qr.png` ({@link inviteQrDoor}), since mail clients draw neither
 * SVG nor a data URI. Every copy carries a
 * one-click unsubscribe link, in its footer and as its `List-Unsubscribe`
 * header (@yaks/mail `mail.unsubscribe`), whose press marks the person
 * `unsubscribed{at}`; the audience leaves them out from then on.
 *
 * The copies are ordinary platform letters: the directory's pool sends them
 * after the write commits, with the Bcc the directory is configured with.
 * This module is the pure part: who reads, what each copy says and how it is
 * drawn, the effects over a graph and two capabilities, and the unsubscribe
 * door. The Worker lends the capabilities (workers/yak
 * directory-loans.ts) and routes the door (apex.ts).
 *
 * @module
 */
import { createElement as h, type ReactNode as Kids } from 'react'
import type { Handlers } from '@yaks/effects'
import type { Bundle, Graph } from '@yaks/graph'
import { derivedEid } from '@yaks/graph/identity'
import { escape, html as markup } from '@yaks/mail'
import { type Built, line } from '@yaks/query'
import { Button } from '@yaks/ui/Button'
import { isFleetAddress, testIs } from './bots.ts'
import { type Host, replyTo, url } from './host.ts'
import { INVITED } from './names.ts'
import { qrPng } from './qr.ts'
import { opened, seal } from './seal.ts'

/** Where a member's one-click unsubscribe link opens. */
export let UNSUBSCRIBE = '/unsubscribe'

/** Who the letters say they are from. */
export let NAME = 'yaks.app'

/** The postal address every letter ends with, as the law on commercial mail
 * asks, the one the terms give (apps/home/terms.html). */
export let POSTAL =
  'Yak Shaving LLC, 971 S Centerville Rd #2009, Sturgis, Michigan 49091'

/** A member letter's words: its subject, its Markdown body and the line a
 * mail client shows before it is opened. */
export type Letter = {
  eid: string
  title: string
  body: string
  preview?: string
}

/** One reader of a letter: their row, their address, what to call them,
 * their invite code, if they have one, and the link that unsubscribes
 * them. */
export type Reader = {
  person: string | null
  address: string
  name: string
  code: string | null
  unsubscribe: string | null
}

/** The rows a letter reads its members from: everyone with an address and
 * no test mark, who has not unsubscribed. {@link reading} sets the fleet's
 * own accounts aside. */
export let AUDIENCE: Built = line`.person .email !test !unsubscribed`

type Person = Bundle & {
  email?: { address?: string }
  doc?: { title?: string }
  person?: unknown
  test?: unknown
  newcomer?: { client?: string | null }
  phone?: { number?: string }
  unsubscribed?: unknown
}

/** Whether a person's row is one a member letter goes to: a person with an
 * address who has not unsubscribed, and nobody's test account or the
 * fleet's own.
 *
 * ```ts
 * import { reading } from '@yaks/platform/member-letters'
 * import { equal } from '@yaks/testing'
 * let ann = { entity: { eid: 'a' }, person: {}, email: { address: 'ann@example.com' } }
 * equal([
 *   ann,
 *   { ...ann, unsubscribed: { at: '2026-12-12T00:00:00Z' } },
 *   { ...ann, email: { address: 'admin@bot.yak.sh' } },
 *   { ...ann, test: {} },
 *   { ...ann, email: undefined },
 * ].map(reading), [true, false, false, false, false])
 * ```
 */
export let reading = (row: Person): boolean => {
  let address = row.email?.address ?? ''
  return !!row.person && !!address && !row.unsubscribed &&
    !testIs(row) && !isFleetAddress(address)
}

/// firstName('Jeffrey Peterson') -> 'Jeffrey'
/// firstName('  ') -> ''
/// firstName(undefined) -> ''
/** What a letter calls a person: the first word of their name. */
export let firstName = (title?: string | null): string =>
  title?.trim().split(/\s+/)[0] ?? ''

/// inviteLink({ APEX: 'yaks.app' }, 'k7q2m') -> 'https://yaks.app/i/k7q2m'
/** The link a friend opens to be invited by whoever holds `code`. */
export let inviteLink = (env: Host, code: string): string =>
  url(env, `${INVITED}${code}`)

/// inviteQr({ APEX: 'yaks.app' }, 'k7q2m') -> 'https://yaks.app/i/k7q2m/qr.png'
/** The invite's QR code as a PNG, which opens {@link inviteLink}. */
export let inviteQr = (env: Host, code: string): string =>
  url(env, `${INVITED}${code}/qr.png`)

let QR_AT = /^\/i\/([a-z0-9]{4,12})\/qr\.png$/i

/**
 * The door {@link inviteQr} names: the QR code for the invite link a path's
 * code makes, or null for any other path. It reads nothing, since the code is
 * in the link, so it is the same for everyone and is cached a long time.
 *
 * ```ts
 * import { inviteQrDoor } from '@yaks/platform/member-letters'
 * import { equal } from '@yaks/testing'
 * let res = await inviteQrDoor(new Request('https://yaks.app/i/k7q2m/qr.png'), { APEX: 'yaks.app' })
 * equal(res?.headers.get('content-type'), 'image/png')
 * equal(await inviteQrDoor(new Request('https://yaks.app/i/k7q2m'), { APEX: 'yaks.app' }), null)
 * ```
 */
export let inviteQrDoor = async (
  req: Request,
  env: Host,
): Promise<Response | null> => {
  let code = QR_AT.exec(new URL(req.url).pathname)?.[1]?.toLowerCase()
  if (!code || (req.method != 'GET' && req.method != 'HEAD')) return null
  let bytes = await qrPng(inviteLink(env, code))
  return new Response(req.method == 'HEAD' ? null : bytes, {
    headers: {
      'content-type': 'image/png',
      'cache-control': 'public, max-age=31536000, immutable',
    },
  })
}

let INVITE = /^\s*\{invite\}\s*$/

// The body's paragraphs, cut where `{invite}` stands on a line of its own.
let around = (body: string): string[] =>
  body.replace(/\r\n?/g, '\n').split('\n').reduce<string[][]>(
    (parts, l) => {
      if (INVITE.test(l)) parts.push([])
      else parts.at(-1)!.push(l)
      return parts
    },
    [[]],
  ).map((lines) => lines.join('\n'))

let named = (words: string, reader: Reader) =>
  words.replaceAll('{name}', reader.name || 'there')

/**
 * One reader's copy as Markdown, the letter's plain text part: their name in
 * it, their invite as two links where `{invite}` stands (left out for a
 * reader with no code), and the footer.
 *
 * ```ts
 * import { personal } from '@yaks/platform/member-letters'
 * import { assertStringIncludes } from '@std/assert'
 * let body = personal(
 *   { eid: 'l', title: 'Hi', body: 'Hi {name},\n\n{invite}\n\nBye' },
 *   { person: 'p', address: 'a@x.com', name: 'Ann', code: 'k7q2m', unsubscribe: 'https://yaks.app/unsubscribe?t=1' },
 *   { APEX: 'yaks.app' },
 * )
 * assertStringIncludes(body, 'Hi Ann,')
 * assertStringIncludes(body, 'Your invite link: https://yaks.app/i/k7q2m')
 * assertStringIncludes(body, 'Unsubscribe: https://yaks.app/unsubscribe?t=1')
 * ```
 */
export let personal = (letter: Letter, reader: Reader, env: Host): string =>
  [
    around(letter.body).map((words) => named(words, reader).trim())
      .filter(Boolean).join(
        reader.code
          ? `\n\nYour invite link: ${inviteLink(env, reader.code)}\n` +
            `Your QR code, to show a friend: ${inviteQr(env, reader.code)}\n\n`
          : '\n\n',
      ),
    '---',
    `You get this because you have an account on yaks.app. ${
      reader.unsubscribe ? `Unsubscribe: ${reader.unsubscribe}` : ''
    }`.trim(),
    POSTAL,
  ].join('\n\n')

// yaks.app's own look (the home page's theme): its paper, card and ink, the
// green it points with, and its rounded type.
let C = {
  paper: '#fdf7ee',
  card: '#fffbf5',
  edge: '#efe3d2',
  ink: '#523828',
  muted: '#785b47',
  green: '#4c773e',
  leaf: '#f1f5ea',
  vein: '#d6e2c8',
}
let FONT =
  `'Nunito',ui-rounded,-apple-system,BlinkMacSystemFont,'Segoe UI',Roboto,Helvetica,Arial,sans-serif`

// What each tag @yaks/mail's Markdown draws wears here. A mail client keeps
// an element's own style where it drops a sheet, so each wears it inline.
let LOOK: Record<string, string> = {
  p: `margin:0 0 18px;font-size:17px;line-height:1.6;color:${C.ink}`,
  h1:
    `margin:0 0 18px;font-size:28px;line-height:1.25;font-weight:800;color:${C.ink}`,
  h2:
    `margin:30px 0 12px;font-size:21px;line-height:1.3;font-weight:800;color:${C.ink}`,
  h3:
    `margin:24px 0 10px;font-size:18px;line-height:1.3;font-weight:800;color:${C.ink}`,
  ul: `margin:0 0 18px;padding:0 0 0 22px;color:${C.ink}`,
  li: `margin:0 0 8px;font-size:17px;line-height:1.55;color:${C.ink}`,
  a: `color:${C.green};font-weight:700;text-decoration:underline`,
  strong: 'font-weight:800',
  blockquote:
    `margin:0 0 18px;padding:2px 0 2px 16px;border-left:3px solid ${C.edge};color:${C.muted}`,
  code:
    `font-family:ui-monospace,Menlo,Consolas,monospace;font-size:15px;background:${C.paper};padding:1px 5px;border-radius:5px`,
}

// The Markdown's own tags, each with its look. A body's words are escaped
// before they get here, so every tag is one @yaks/mail drew.
let styled = (html: string): string =>
  html.replace(
    /<(p|h1|h2|h3|ul|li|a|strong|blockquote|code)(?=[\s>])/g,
    (_, tag: string) => `<${tag} style="${LOOK[tag]}"`,
  )

// The reader's invite: their QR code, which a friend scans, beside their
// link, which a friend opens. Two cells, which stack on a narrow screen as
// inline blocks do.
let card = (reader: Reader, env: Host) => {
  let link = inviteLink(env, reader.code!)
  let cell = 'display:inline-block;vertical-align:middle'
  return `<table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0" style="margin:6px 0 24px">` +
    `<tr><td style="background:${C.leaf};border:1px solid ${C.vein};border-radius:18px;padding:20px">` +
    `<p style="margin:0 0 4px;font-size:13px;font-weight:800;letter-spacing:.08em;text-transform:uppercase;color:${C.green}">Your invite</p>` +
    `<p style="margin:0 0 6px;font-size:20px;line-height:1.35;font-weight:800;color:${C.ink}">Give a friend yaks.app, get a free month of the Plus plan</p>` +
    `<p style="margin:0 0 16px;font-size:15px;line-height:1.55;color:${C.muted}">Show a friend your QR code, or send them your link. Each friend who signs up and builds their first app gives your space one more free month of the Plus plan, and the months stack.</p>` +
    `<div style="${cell};margin:0 18px 12px 0">` +
    `<a href="${escape(link)}" style="text-decoration:none">` +
    `<img src="${
      escape(inviteQr(env, reader.code!))
    }" width="160" height="160" alt="Your invite's QR code: a friend scans it to sign up for yaks.app" style="display:block;border:0;width:160px;height:160px;border-radius:10px;background:#ffffff">` +
    `</a></div>` +
    `<div style="${cell};margin:0 0 12px">` +
    `<p style="margin:0 0 8px;font-size:14px;line-height:1.5;color:${C.muted}">Or send your link:</p>` +
    `<p style="margin:0;font-size:17px;line-height:1.4">` +
    `<a href="${
      escape(link)
    }" style="color:${C.ink};font-weight:800;text-decoration:none;font-family:ui-monospace,Menlo,Consolas,monospace;background:${C.card};border:1px dashed ${C.vein};border-radius:10px;padding:6px 10px;display:inline-block">${
      escape(link.replace(/^https:\/\//, ''))
    }</a></p></div>` +
    `</td></tr></table>`
}

/**
 * One reader's copy as HTML, drawn in yaks.app's own look: its mark at the
 * top, the words on a card of paper, the reader's invite as a card of its own
 * where `{invite}` stands, and a quiet footer with the one-click unsubscribe
 * and the postal address. Tables and inline styles, so mail clients that
 * strip a sheet still draw it.
 *
 * ```ts
 * import { drawn } from '@yaks/platform/member-letters'
 * import { assertStringIncludes } from '@std/assert'
 * let page = drawn(
 *   { eid: 'l', title: 'News', body: 'Hi {name}, <b>\n\n{invite}' },
 *   { person: 'p', address: 'a@x.com', name: 'Ann', code: 'k7q2m', unsubscribe: 'https://yaks.app/unsubscribe?t=1' },
 *   { APEX: 'yaks.app' },
 * )
 * assertStringIncludes(page, 'Hi Ann, &lt;b&gt;')
 * assertStringIncludes(page, 'yaks.app/i/k7q2m')
 * assertStringIncludes(page, 'src="https://yaks.app/i/k7q2m/qr.png"')
 * assertStringIncludes(page, 'href="https://yaks.app/unsubscribe?t=1"')
 * ```
 */
export let drawn = (letter: Letter, reader: Reader, env: Host): string => {
  let words = around(letter.body).map((part) =>
    styled(markup(named(part, reader)))
  ).join(reader.code ? card(reader, env) : '')
  let home = url(env, '/')
  let small = `margin:0 0 6px;font-size:13px;line-height:1.55;color:${C.muted}`
  return `<!doctype html><html lang="en"><head><meta charset="utf-8">` +
    `<meta name="viewport" content="width=device-width,initial-scale=1">` +
    `<meta name="color-scheme" content="light only">` +
    `<meta name="supported-color-schemes" content="light">` +
    `<title>${escape(letter.title)}</title></head>` +
    `<body style="margin:0;padding:0;background:${C.paper};font-family:${FONT};-webkit-text-size-adjust:100%">` +
    (letter.preview
      ? `<div style="display:none;max-height:0;overflow:hidden;opacity:0">${
        escape(letter.preview)
      }</div>`
      : '') +
    `<table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0" style="background:${C.paper}">` +
    `<tr><td align="center" style="padding:28px 14px 36px">` +
    `<table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0" style="max-width:580px;font-family:${FONT}">` +
    `<tr><td style="padding:0 6px 18px">` +
    `<a href="${escape(home)}" style="text-decoration:none;color:${C.ink}">` +
    `<img src="${
      escape(url(env, '/icon-512.png'))
    }" width="48" height="48" alt="" style="vertical-align:middle;border:0;width:48px;height:48px">` +
    `<span style="vertical-align:middle;margin-left:8px;font-size:22px;font-weight:800;letter-spacing:-.01em;color:${C.ink}">yaks.app</span>` +
    `</a></td></tr>` +
    `<tr><td style="background:${C.card};border:1px solid ${C.edge};border-radius:22px;padding:30px 26px 14px">` +
    words +
    `</td></tr>` +
    `<tr><td style="padding:22px 12px 0;text-align:center">` +
    `<p style="${small}">You get this because you have an account on <a href="${
      escape(home)
    }" style="color:${C.muted}">yaks.app</a>.` +
    (reader.unsubscribe
      ? ` <a href="${
        escape(reader.unsubscribe)
      }" style="color:${C.muted};font-weight:700">Unsubscribe</a> from these letters.`
      : '') +
    `</p><p style="${small}">${escape(POSTAL)}</p>` +
    `</td></tr></table></td></tr></table></body></html>`
}

/** The reader's copy as a platform letter's rows: the doc, its envelope from
 * yaks.app's own address, drawn and with its unsubscribe link, about the
 * letter, delivered to the reader (`to`, a row with their address). */
export let copy = (
  eid: string,
  letter: Letter,
  reader: Reader,
  to: string,
  env: Host,
): Bundle => ({
  entity: { eid },
  doc: { title: letter.title, body: personal(letter, reader, env) },
  mail: {
    from: replyTo(env),
    name: NAME,
    target: letter.eid,
    html: drawn(letter, reader, env),
    ...reader.unsubscribe ? { unsubscribe: reader.unsubscribe } : {},
  },
  deliver: { to },
})

/** The link that unsubscribes `person` with one click, sealed with the
 * platform's `secret` so it names nobody else. */
export let unsubscribeLink = async (
  env: Host,
  secret: string,
  person: string,
): Promise<string> =>
  url(
    env,
    `${UNSUBSCRIBE}?t=${
      encodeURIComponent(await seal('letters', { person }, secret))
    }`,
  )

/** The person an unsubscribe link's ticket names, or null for one sealed
 * for anything else. */
export let ticketed = async (
  ticket: string,
  secret: string,
): Promise<string | null> => {
  let held = await opened<{ person?: unknown }>('letters', ticket, secret)
  return typeof held?.person == 'string' ? held.person : null
}

/** The copy of `letter` that `person` is sent: one each, however often the
 * send runs. */
/// sentTo('l', 'p') == sentTo('l', 'p') -> true
export let sentTo = (letter: string, person: string): string =>
  derivedEid(JSON.stringify(['member_letter', letter, person]))

/** The row a platform letter to an address nobody holds is delivered to: the
 * same one the platform's other letters to it are (workers/yak mail-config.ts
 * `toPlatform`). */
export let addressRow = (address: string): Bundle => ({
  entity: {
    eid: derivedEid(JSON.stringify(['platform-address', address])),
  },
  email: { address },
})

/** What the letters' effects need beside the directory's graph: the zone,
 * a member's invite code (minted the first time it is asked for), and the
 * sealed link that unsubscribes them. */
export type Mailroom = {
  graph: Pick<Graph, 'read' | 'get' | 'apply'>
  env: Host
  code: (person: string) => Promise<string>
  unsubscribe: (person: string) => Promise<string>
}

type Held = Bundle & {
  doc?: { title?: string; body?: string }
  member_letter?: { preview?: string }
  member_letter_proof?: { to?: string; at?: string }
}

// The letter a mark is on, or null for a row that is not one.
let letterOf = (row: Held | undefined): Letter | null =>
  row?.member_letter && row.doc?.title
    ? {
      eid: row.entity.eid,
      title: row.doc.title,
      body: row.doc.body ?? '',
      ...row.member_letter.preview
        ? { preview: row.member_letter.preview }
        : {},
    }
    : null

// A member as a letter's reader.
let readerOf = async (room: Mailroom, row: Person): Promise<Reader> => ({
  person: row.entity.eid,
  address: row.email!.address!,
  name: firstName(row.doc?.title),
  code: await room.code(row.entity.eid),
  unsubscribe: await room.unsubscribe(row.entity.eid),
})

// How many copies one write carries.
let BATCH = 25

/** The effects that send a member letter: a proof to one address, and the
 * letter to every member. */
export let letterEffects = (room: Mailroom): Handlers => ({
  member_letter_prove: async (event) => {
    let [row] = await room.graph.get([event.entity.eid]) as Held[]
    let letter = letterOf(row)
    let to = row?.member_letter_proof?.to?.trim().toLowerCase()
    if (!letter || !to) return
    let [member] = (await room.graph.read(
      line`.person .email.address=${to}`,
    ) as Person[]).filter((r) => r.email?.address?.toLowerCase() == to)
    let reader: Reader = member
      ? await readerOf(room, member)
      : { person: null, address: to, name: '', code: null, unsubscribe: null }
    let eid = derivedEid(
      JSON.stringify([
        'member_letter_proof',
        letter.eid,
        to,
        row.member_letter_proof?.at ?? '',
      ]),
    )
    if ((await room.graph.get([eid]))[0]?.mail) return
    let at = member ? member.entity.eid : addressRow(to).entity.eid
    await room.graph.apply([
      ...member ? [] : [addressRow(to)],
      copy(eid, letter, reader, at, room.env),
    ])
  },
  member_letter_send: async (event) => {
    let [row] = await room.graph.get([event.entity.eid]) as Held[]
    let letter = letterOf(row)
    if (!letter) return
    let members = (await room.graph.read(AUDIENCE) as Person[]).filter(reading)
    for (let i = 0; i < members.length; i += BATCH) {
      let some = members.slice(i, i + BATCH)
      let held = new Set(
        (await room.graph.get(
          some.map((m) => sentTo(letter.eid, m.entity.eid)),
        ))
          .filter((b) => b?.mail).map((b) => b.entity.eid),
      )
      let owed = some.filter((m) => !held.has(sentTo(letter.eid, m.entity.eid)))
      let rows: Bundle[] = []
      for (let m of owed) {
        rows.push(
          copy(
            sentTo(letter.eid, m.entity.eid),
            letter,
            await readerOf(room, m),
            m.entity.eid,
            room.env,
          ),
        )
      }
      if (rows.length) await room.graph.apply(rows)
    }
  },
})

/** What the unsubscribe door needs of the Worker: the person a ticket names,
 * marking them, and drawing a page. */
export type Unsubscribing = {
  /** the person the sealed ticket names, or null for one that names nobody */
  person: (ticket: string) => Promise<string | null>
  /** mark them `unsubscribed` */
  off: (person: string) => Promise<unknown>
  /** a page of the platform's with a title, a line under it and parts */
  page: (
    title: string,
    lead: string,
    status: number,
    ...parts: Kids[]
  ) => Response
}

/**
 * `/unsubscribe?t=<ticket>`: a GET shows the one button that unsubscribes,
 * since mail scanners open every link in a letter; a POST, the button's or a
 * mail client's one-click (RFC 8058), marks the person and says so. Nobody
 * signs in for either.
 */
export let unsubscribeDoor = async (
  req: Request,
  at: Unsubscribing,
): Promise<Response> => {
  let ticket = new URL(req.url).searchParams.get('t') ?? ''
  let person = ticket ? await at.person(ticket) : null
  if (!person) {
    return at.page(
      'This link does not unsubscribe anyone',
      'It may have been copied only in part. Open it again from the letter, or write to hello@yaks.app and we will take you off.',
      400,
    )
  }
  if (req.method == 'POST') {
    await at.off(person)
    return at.page(
      'You are unsubscribed',
      'yaks.app will send you no more of these letters. What concerns your own spaces, apps and sign-ins still comes.',
      200,
    )
  }
  if (req.method != 'GET' && req.method != 'HEAD') {
    return at.page('Use the button in the letter', '', 405)
  }
  return at.page(
    'Unsubscribe from yaks.app’s letters?',
    'These are the occasional letters yaks.app sends everyone with an account. What concerns your own spaces, apps and sign-ins still comes.',
    200,
    h(
      'form',
      {
        method: 'post',
        action: `${UNSUBSCRIBE}?t=${encodeURIComponent(ticket)}`,
      },
      h(Button, { type: 'submit' }, 'Unsubscribe'),
    ),
  )
}
