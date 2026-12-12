import { test } from '@yaks/testing'
import { assert, assertEquals } from '@std/assert'
import { type Bundle, type Comp, type Eid, Refused } from '@yaks/graph'
import { arrived, type Book, known, named, routed, wearer } from './arrive.ts'
import type { Received } from './inbound.ts'
import { publicReply, publicReplyEid, publicSender } from './public.ts'
import { clubhouse, type Rig } from './testing.ts'

let secretary = '00000000-0000-4000-8000-000000000001'
let sender = '00000000-0000-4000-8000-000000000002'

let ana = 'p-ana'
let pile = 'p-triage'
let domain = 'books.example'

// The club, with one member in the address book and one letter already filed.
let seeded = async (rig: Rig = {}) => {
  let club = clubhouse(rig)
  await club.g.apply([
    {
      entity: { eid: ana },
      person: { name: 'Ana' },
      email: { address: 'ana@books.example' },
    },
    { entity: { eid: pile }, space: { name: 'Triage' } },
    {
      entity: { eid: 'e-first' },
      doc: { title: 'Is there soup?', body: 'asking' },
      mail: { from: 'ana@books.example', message_id: 'a1@x.example' },
    },
  ])
  return club
}

// A message as an edge hands one over: headers by name, everything else read
// out of them.
let got = (
  headers: Record<string, string>,
  to = 'club@books.example',
  from = 'bounces@relay.example',
): Received => ({
  from,
  to,
  headers: { get: (n: string) => headers[n.toLowerCase()] ?? null },
})

let comp = (b: Bundle | undefined, name: string) => b?.[name] as Comp

// One seeded club for the cases that only read it.
let club = await seeded()

// The graph with an id door that answers — what @yaks/id contributes to a host
// that composes it, said here so this package's tests need no dependency on it:
// an id it knows is its entity, and one written its way that it does not know
// is refused.
let knowing = (graph: Book, ids: Record<string, Eid>): Book => ({
  ...graph,
  address: (asked: string[]) => {
    let nobody = asked.find((id) => /^[A-Z]-\d+$/.test(id) && !ids[id])
    if (nobody) throw new Refused(`${nobody} names nothing`)
    return new Map(
      asked.flatMap((id) => ids[id] ? [[id, ids[id]] as const] : []),
    )
  },
})

test('wearer: the address book, read backwards', async () => {
  let { g } = club
  assertEquals(await wearer(g, 'ana@books.example'), ana)
  // Canonical at your own domain, so a spelling Cloudflare would bounce still
  // finds its owner; a stranger is nobody at all.
  assertEquals(await wearer(g, 'A_na@Books.Example', domain), ana)
  assertEquals(await wearer(g, 'bo@elsewhere.com', domain), null)
})

test('known: the letter a Message-ID names', async () => {
  let { g } = club
  assertEquals(await known(g, 'a1@x.example'), 'e-first')
  assertEquals(await known(g, 'nobody@x.example'), null)
  // No id is not an id nobody has: it must never match the letters carrying none.
  assertEquals(await known(g, ''), null)
})

test('named: the id grammar is the address grammar', async () => {
  let { g } = club
  let book = knowing(g, { 'S-31': sender })
  assertEquals(await named(book, 'S-31@books.example', domain), sender)
  // Somebody else's domain is somebody else's namespace.
  assertEquals(await named(book, 'S-31@elsewhere.com', domain), null)
  assertEquals(await named(book, 'S-99@books.example', domain), null)
})

test('routed: the book wins, the id grammar catches the rest', async () => {
  let { g } = club
  let book = knowing(g, { 'S-31': sender })
  assertEquals(await routed(book, 'ana@books.example', domain), ana)
  assertEquals(await routed(book, 'S-31@books.example', domain), sender)
  assertEquals(await routed(book, 'S-31+notes@books.example', domain), sender)
  assertEquals(await routed(book, 'club@books.example', domain), null)
})

test('arrived routes by mailbox and keeps the tag in the envelope', async () => {
  let { g } = club
  let receive = arrived({
    graph: g,
    domain,
    publicAddresses: ['ana+review@books.example'],
  })
  let general = 'ana+anything@books.example'
  let review = 'ana+review@books.example'
  let from = { from: 'reviewer@elsewhere.example' }
  let read = async (to: string) =>
    comp((await receive(got(from, to)))[0], 'mail')
  let ordinary = await read(general)
  assertEquals(ordinary.to, general)
  assertEquals(ordinary.target, ana)
  let dedicated = await read(review)
  assertEquals(dedicated.to, review)
  assertEquals(dedicated.public, true)
  assertEquals(dedicated.target, undefined)
  assertEquals(await routed(g, 'ana+anything@elsewhere.example', domain), null)
})

test('routed keeps an exact tagged address already in the address book', async () => {
  let { g } = await seeded()
  let to = 'ana+discussion@books.example'
  await g.apply([{ entity: { eid: 'discussion' }, email: { address: to } }])
  assertEquals(await routed(g, to, domain), 'discussion')
})

test('arrived: a letter, with both lookups answered', async () => {
  let { g } = club
  let receive = arrived({ graph: g, domain, triage: pile })
  let bundles = await receive(
    got({
      from: 'Ana <ana@books.example>',
      subject: 'Re: Is there soup?',
      'message-id': '<a2@x.example>',
      'in-reply-to': '<a1@x.example>',
      date: '2026-09-05T12:00:00.000Z',
      'authentication-results': 'mx.example; dkim=pass',
    }, 'ana@books.example'),
    { text: 'there is soup', vouched: true },
  )
  assertEquals(bundles.length, 1)
  let mail = comp(bundles[0], 'mail')
  assertEquals(mail.target, ana)
  assertEquals(mail.reply_to, 'e-first')
  assertEquals(mail.verified, true)
  assertEquals(mail.from, 'ana@books.example')
  assertEquals(comp(bundles[0], 'doc').body, 'there is soup')
  // Signed by the author the book knows, never by whoever runs the box.
  assertEquals(bundles[0].$actor, { by: ana })
})

test('arrived: a stranger writes to the triage pile', async () => {
  let { g } = club
  let receive = arrived({ graph: g, domain, triage: pile })
  let bundles = await receive(
    got({ from: 'bo@elsewhere.com', subject: 'hello' }),
  )
  assertEquals(comp(bundles[0], 'mail').target, pile)
  // Nobody checked is not a check that failed.
  assertEquals(comp(bundles[0], 'mail').verified, undefined)
})

test('public mail stays outside ordinary session routing and answers its authenticated author', async () => {
  let { g } = club
  let to = 'review@books.example'
  let author = 'bo@elsewhere.com'
  let receive = arrived({
    graph: g,
    domain,
    triage: pile,
    publicAddresses: [to],
  })
  let message = (extra: Record<string, string> = {}, from?: string) =>
    got(
      {
        from: author,
        'reply-to': 'different@elsewhere.com',
        'in-reply-to': '<a1@x.example>',
        ...extra,
      },
      'Review@Books.Example',
      from,
    )
  let [letter] = await receive(message(), { vouched: true, target: ana })
  assertEquals(comp(letter, 'mail').to, to)
  assertEquals(comp(letter, 'mail').target, undefined)
  assertEquals(comp(letter, 'mail').reply_to, undefined)
  assertEquals(letter.$actor, {})
  assertEquals(publicSender(letter), author)
  let [recipient, reply] = await publicReply(g, letter, 'The short answer')
  assertEquals(comp(recipient, 'email').address, author)
  assertEquals(comp(reply, 'mail').from, to)
  assertEquals(comp(reply, 'mail').reply_to, letter.entity.eid)
  assertEquals(comp(reply, 'mail').automatic, true)
  assertEquals(reply.entity.eid, publicReplyEid(letter))
  assertEquals(comp(reply, 'deliver').to, recipient.entity.eid)

  for (
    let [got, vouched] of [
      [message(), false],
      [message({ 'auto-submitted': 'auto-generated' }), true],
      [message({}, '<>'), true],
      [message({ subject: 'Automatic reply: away' }), true],
      [message({ from: 'mailer-daemon@elsewhere.com' }), true],
    ] as const
  ) {
    let [letter] = await receive(got, { vouched })
    assertEquals(await publicReply(g, letter, 'Do not send'), [])
  }
})

// One owner-backed address book; each case writes a fresh arrival.
let owned = (await seeded({ owner: { by: secretary } })).g
let receiveOwned = arrived({
  graph: knowing(owned, { 'S-31': sender }),
  domain,
  triage: pile,
})
for (
  let [from, vouched, by, name] of [
    [
      'Ana <ana@books.example>',
      true,
      ana,
      'arrived: a letter is written by its sender, never by the graph owner',
    ],
    [
      'S-31@books.example',
      true,
      sender,
      'arrived: an id-addressed sender owns its letter',
    ],
    [
      'bo@elsewhere.com',
      true,
      undefined,
      'arrived: a stranger’s letter has no writer, despite the graph owner',
    ],
    [
      'Ana <ana@books.example>',
      false,
      undefined,
      'arrived: a letter its edge did not vouch for has no writer, whatever its From says',
    ],
  ] as const
) {
  let received = await receiveOwned(got({ from, subject: from }), { vouched })
  test(name!, async () => {
    let landed = await owned.apply(received.map((b) => ({
      ...b,
      entity: { eid: crypto.randomUUID() },
    })))
    assertEquals(comp(landed.find((b) => b.mail), 'created').by, by)
  })
}

test('arrived: the same Message-ID lands once', async () => {
  let { g } = club
  let receive = arrived({ graph: g, domain })
  let m = got({ subject: 'Is there soup?', 'message-id': '<a1@x.example>' })
  assertEquals(await receive(m), [])
  // And a letter with no Message-ID at all is still a letter.
  assert((await receive(got({ subject: 'no id' }))).length == 1)
})

let recording = await seeded()
test('arrived: what it records is what an arrival is — no ask to send', async () => {
  let { g } = recording
  let bundles = await arrived({ graph: g, domain })(
    got({ from: 'ana@books.example', subject: 'hi' }, 'ana@books.example'),
  )
  await g.apply(bundles)
  let letter = ((await g.read('!mail.message_id')) as Bundle[])
    .find((b) => comp(b, 'doc')?.title == 'hi')
  assert(letter)
  assertEquals(letter.deliver, undefined)
  assertEquals(letter.delivered, undefined)
  assertEquals(letter.bounced, undefined)
})
