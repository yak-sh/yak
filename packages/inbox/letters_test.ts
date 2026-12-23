import { equal, test } from '@yaks/testing'
import { assertEquals, assertMatch, assertStringIncludes } from '@std/assert'
import { type Bundle, type Comp, detached, graph } from '@yaks/graph'
import { ram } from '@yaks/ram'
import { loadVocab } from '@yaks/vocab'
import { kernel, kernelDoc, kernelKeywords } from '@yaks/kernel'
import { provenanceDoc } from '@yaks/provenance'
import { docDoc } from '@yaks/doc'
import { edgeDoc, edgeKeywords, edges, link } from '@yaks/edge'
import { projectDoc } from '@yaks/project'
import { taskDoc, tasks } from '@yaks/task'
import { sessionDoc } from '@yaks/session/vocab'
import {
  arrived,
  type Edge,
  mailDoc,
  message,
  pull,
  sending,
  stash,
} from '@yaks/mail'
import { routes } from '@yaks/mail/routes'
import { type Row, threads } from './mod.ts'
import { inboxDoc } from './vocab.ts'
import { inboxAt, planned, queue, queueing } from './letters.ts'
import { reading } from './mail.ts'
import { service } from './service.ts'

let agent = '00000000-0000-4000-8000-000000000001'

let at = (n: number) => `2026-10-02T12:00:${String(n).padStart(2, '0')}.000Z`
let inbox = {
  person: 'person',
  from: 'inbox@books.example',
  base: 'https://box.example',
}
// The inbox's door, as both receiving doors of @yaks/mail find it: by the
// config naming @yaks/inbox with these options.
let domain = 'books.example'
let readings = [reading(inbox)!]
let config = { plugins: [{ use: '@yaks/inbox', with: inbox }] }
let load = <M>() => Promise.resolve({ reading } as M)
let options = {
  domain,
  sender: { via: 'stash' as const },
  door: { secret: 'edge' },
}
// How the mail edge posts to the door.
let EDGE = { authorization: 'Bearer edge' }
let decision = {
  question: 'Which route?',
  choices: [
    { label: 'Train', description: 'Arrive earlier' },
    { label: 'Bus', description: 'Spend less' },
  ],
  recommended: 'Train',
}
let row = (eid: string, comps: Row['comps'], n = 1): Row => ({
  eid,
  comps: { created: { at: at(n), by: agent }, ...comps },
})
let reader = {
  actor: 'person',
  operator: true,
  addrs: new Set(['ana@books.example']),
}
let needed = (blocking: boolean) =>
  threads([
    row('ask', {
      task: {},
      decision,
      doc: { title: 'Which route?' },
      filed: { assignee: 'person' },
    }),
    row('eventual', { task: {}, filed: { assignee: 'person' } }),
    row('bug', { bug: { last: at(2) } }),
    row('work', { task: {}, completed: { at: at(3) } }),
    ...(blocking
      ? [
        row('dep', { task: {} }),
        row('edge', { requires: {}, edge: { from: 'dep', to: 'ask' } }),
      ]
      : []),
  ], { ...reader, watching: new Set(['work']) })
let fixtures = new Map(
  [true, false].map((blocking) => [blocking, needed(blocking)]),
)
let needs = (blocking = true) => structuredClone(fixtures.get(blocking)!)
let comp = (b: Bundle, name: string) => b[name] as Comp

let vocab = loadVocab([
  kernelDoc,
  provenanceDoc,
  docDoc,
  edgeDoc,
  taskDoc,
  projectDoc,
  mailDoc,
  inboxDoc,
  sessionDoc,
], [kernelKeywords, edgeKeywords])

let world = async () => {
  let g = graph({
    vocab,
    actor: { by: agent },
    storage: ram(vocab),
    plugins: [kernel(), tasks(), edges(vocab)],
  })
  await g.apply([
    {
      entity: { eid: 'person' },
      doc: { title: 'Ana' },
      email: { address: 'ana@books.example' },
    },
    {
      entity: { eid: 'ask' },
      task: {},
      decision,
      filed: { assignee: 'person' },
    },
    { entity: { eid: 'dep' }, task: {} },
    link('dep', 'requires', 'ask'),
    {
      entity: { eid: 'comment' },
      doc: { body: 'Can you choose?' },
      comment: { target: 'ask' },
    },
  ])
  return g
}

test('mail loads complete root/latest words and choices without digest history', async () => {
  let g = await world()
  let body = 'root words '.repeat(1024) + 'root ending'
  let latest = 'latest words '.repeat(1024) + 'latest ending'
  await g.apply([
    { entity: { eid: 'ask' }, doc: { body } },
    {
      entity: { eid: 'older' },
      comment: { target: 'ask' },
      doc: { body: 'older history' },
      created: { at: at(1) },
    },
    {
      entity: { eid: 'comment' },
      doc: { body: latest },
      created: { at: at(2) },
    },
  ], { trusted: true })
  let got: string[] = []
  let list = await inboxAt(
    {
      read: (query, opts) => g.read(query, opts),
      get: (ids, comps, opts) => {
        if (comps?.includes('doc') || comps?.includes('content')) {
          got.push(...ids)
        }
        return g.get(ids, comps, opts)
      },
    },
    g.vocab,
    'person',
  )
  assertEquals(got.sort(), ['ask', 'comment'])
  assertEquals(list[0].row.comps.doc?.body, body)
  assertEquals(list[0].latest.comps.doc?.body, latest)
  assertEquals(list[0].row.comps.decision?.choices, decision.choices)
  let [letter] = planned(list, [], inbox, at(10))
  assertStringIncludes(String(comp(letter, 'doc').body), latest)
  assertStringIncludes(
    String(comp(letter, 'doc').body),
    '1. Train: Arrive earlier',
  )
  assertStringIncludes(String(comp(letter, 'doc').body), '2. Bus: Spend less')
  let rootOnly = { ...list[0], latest: list[0].row }
  assertStringIncludes(
    String(comp(planned([rootOnly], [], inbox, at(10))[0], 'doc').body),
    body,
  )
})

test('a letter draws what each choice shows under it: prose quoted, an image by its bytes, a page by its link', async () => {
  let g = await world()
  await g.apply([
    {
      entity: { eid: 'sketch' },
      doc: { title: 'Sketch', body: 'By *rail*\nat dawn' },
    },
    {
      entity: { eid: '$shows' },
      edge: { from: 'ask', to: 'sketch', ord: 0 },
      shows: { choice: 'Train' },
    },
  ])
  let [thread] = await inboxAt(g, g.vocab, 'person')
  let body = (t: typeof thread) =>
    String(comp(planned([t], [], inbox, at(10))[0], 'doc').body)
  assertStringIncludes(
    body(thread),
    '1. Train: Arrive earlier (recommended)\n\n   > By *rail*\n   > at dawn\n2. Bus',
  )
  let shows = new Map([
    ['Train', [{
      entity: { eid: 'photo' },
      artifact: { address: 'abc', media_type: 'image/png', size: 3 },
    }]],
    ['Bus', [{
      entity: { eid: 'page' },
      web: { url: 'https://draft.example/' },
    }]],
  ])
  let drawn = body({ ...thread, shows })
  assertStringIncludes(drawn, '   ![Train](https://box.example/blob/abc)')
  assertStringIncludes(
    drawn,
    '2. Bus: Spend less\n\n   <https://draft.example/>',
  )
})

test('a pass after each commit queues what a whole pass would, reading only what the commit touched', async () => {
  let g = await world()
  let reads = 0, wrote: Bundle[][] = []
  let pass = queueing(
    {
      read: (q, o) => (reads++, g.read(q, o)),
      get: (eids, comps, o) => (reads++, g.get(eids, comps, o)),
    },
    g.vocab,
    inbox,
    (b) => (wrote.push(b), g.apply(b)),
  )
  let commit = async (bundles: Bundle[]) => {
    await g.apply(bundles)
    let whole: Bundle[][] = []
    await queue(g, g.vocab, inbox, (b) => whole.push(b), at(9))
    let before = reads
    wrote = []
    await pass(bundles.map((b) => b.entity.eid), at(9))
    equal(wrote, whole)
    return reads - before
  }
  equal(await commit([]) > 10, true)
  // A row the inbox never reads, the decision's words, a reply to it, and
  // the work that held it up done: each reads what it touched, and the new
  // letter's replies and predecessor, never the inbox again.
  equal(
    [
      await commit([{ entity: { eid: 'note' }, doc: { title: 'Elsewhere' } }]),
      await commit([{ entity: { eid: 'ask' }, doc: { title: 'Route?' } }]),
      await commit([{
        entity: { eid: 'reply' },
        doc: { body: 'Still deciding' },
        comment: { target: 'ask' },
      }]),
      await commit([{ entity: { eid: 'dep' }, completed: {} }]),
    ].filter((n) => n > 3),
    [],
  )
  equal((await g.read('.mail_notice&*')).length, 2)
})

test('the service queues a blocking decision before the digest hour, once', async () => {
  let g = await world()
  let early = { ...inbox, hour: 24 }
  await service({ graph: g }, early)
  let [letter, ...more] = await g.read('.mail_notice&.mail&*')
  assertEquals(more, [])
  assertEquals(comp(letter, 'mail').target, 'ask')
  assertStringIncludes(String(comp(letter, 'doc').body), 'Can you choose?')
  await service({ graph: g }, early)
  assertEquals((await g.read('.mail_notice&.mail&*')).length, 1)
})

test('email queues blocking decisions once and digests the rest once daily, without alerts or updates', () => {
  let list = needs()
  let immediate = planned(list, [], inbox, at(4))
  assertEquals(immediate.length, 1)
  assertEquals(comp(immediate[0], 'mail').target, 'ask')
  assertMatch(String(comp(immediate[0], 'doc').body), /2\. Bus: Spend less/)
  assertEquals(planned(list, immediate, inbox, at(5)), [])
  let digest = planned(list, immediate, inbox, at(5), true)
  assertEquals(digest.filter((b) => b.mail).length, 1)
  assertEquals(comp(digest[0], 'mail').target, undefined)
  assertEquals(String(comp(digest[0], 'doc').body).includes('bug@'), false)
  assertEquals(String(comp(digest[0], 'doc').body).includes('work@'), false)
  assertEquals(
    planned(list, [...immediate, ...digest], inbox, at(6), true),
    [],
  )
  let later = needs(false)
  later.find((t) => t.eid == 'ask')!.at = '2026-10-03T12:00:00.000Z'
  assertEquals(
    planned(
      later,
      [...immediate, ...digest],
      inbox,
      '2026-10-03T12:00:01.000Z',
      true,
    ).filter((b) => b.mail).length,
    1,
  )
})

// The predecessor has already been sent when the next rendering is planned.
let [predecessor] = planned(needs(), [], inbox, at(4))
predecessor.mail = { ...comp(predecessor, 'mail'), message_id: 'out@box' }
let nextRendering = needs()
nextRendering[0].at = at(7)
let renderedOriginal = needs()[0].row
let predecessorRow = row(predecessor.entity.eid, {
  doc: comp(predecessor, 'doc'),
  mail: comp(predecessor, 'mail'),
  deliver: comp(predecessor, 'deliver'),
  mail_notice: comp(predecessor, 'mail_notice'),
}, 9)
test('sending an inbox rendering threads it by its predecessor and never creates more inbox activity', () => {
  let first = predecessor, next = nextRendering
  let [second] = planned(next, [first], inbox, at(8))
  assertEquals(comp(second, 'mail').reply_to, first.entity.eid)
  let sent = message(second, 'ana@books.example', 'out@box')
  assertEquals(sent.replyTo, 'out@box')
})

test('a sent inbox rendering never creates more inbox activity', () => {
  assertEquals(
    threads([renderedOriginal, predecessorRow], reader)[0].at,
    at(1),
  )
})

test('archived or read decisions and muted threads never queue email; requested alerts do', () => {
  let original = needs()
  original[0].unread = false
  assertEquals(planned(original, [], inbox, at(4)).length, 0)
  let root = original[0].row
  let seen = {
    ...reader,
    attention: new Map([[
      'ask',
      row('attention', { archived: { at: at(5) } }),
    ]]),
  }
  assertEquals(planned(threads([root], seen), [], inbox, at(6), true), [])
  assertEquals(
    planned(
      threads([root], { ...reader, muting: new Set(['ask']) }),
      [],
      inbox,
      at(6),
      true,
    ),
    [],
  )
  let [digest] = planned(
    needs(),
    [],
    { ...inbox, alerts: true, updates: true },
    at(4),
    true,
  ).filter((b) => b.mail).slice(-1)
  assertMatch(String(comp(digest, 'doc').body), /bug@books.example/)
  assertMatch(String(comp(digest, 'doc').body), /work@books.example/)
})

test('the inbox reader queues a letter, transports via stash, and accepts a verified threaded numbered reply once', async () => {
  let g = await world()
  let list = await inboxAt(g, g.vocab, 'person')
  assertEquals(list[0].blocking, true)
  await queue(g, g.vocab, inbox, (b) => g.apply(b), at(10))
  let [letter] = await g.read('.mail_notice&.mail&*')
  let post = stash()
  let sender = sending({ sender: post })
  await sender(
    { kind: 'created', name: 'mail', entity: letter.entity, touched: ['mail'] },
    detached(g.storage),
    (b) => g.apply(b, { trusted: true }),
  )
  let [sent] = await g.get([letter.entity.eid])
  assertEquals(comp(sent, 'mail').message_id, 'stash-1')
  let request = () =>
    new Request('http://box/mail/inbound', {
      method: 'POST',
      headers: EDGE,
      body: JSON.stringify({
        from: 'ana@books.example',
        to: inbox.from,
        verified: true,
        vouched: true,
        headers: {
          From: 'Ana <ana@books.example>',
          'Message-ID': '<reply@box>',
          'In-Reply-To': '<stash-1>',
        },
        text: '2\n\nOn Friday Agent wrote:\n> Which route?',
      }),
    })
  let door = routes({ graph: g, config, load }, options)[0]
  assertEquals((await door.handle(request())).status, 200)
  let [answered] = await g.get(['ask'])
  assertEquals(comp(answered, 'decided').choice, 'Bus')
  assertEquals(comp(answered, 'decided').by, 'person')
  assertEquals(comp(answered, 'completed').by, 'person')
  let replies = await g.read('.mail.message_id=reply@box&*')
  assertEquals(comp(replies[0], 'comment'), {
    target: 'ask',
    reply_to: 'comment',
  })
  assertEquals((await door.handle(request())).status, 200)
  assertEquals((await g.read('.mail.message_id=reply@box&*')).length, 1)
  await queue(g, g.vocab, inbox, (b) => g.apply(b), at(11), true)
  assertEquals((await g.read('.mail_notice&.mail&*')).length, 1)
})

for (
  let [from, verified] of [['ana@books.example', false], [
    'stranger@books.example',
    true,
  ]] as const
) {
  test(`untrusted reply ${from}, verified=${verified} keeps mail but cannot choose or comment`, async () => {
    let g = await world()
    await queue(g, g.vocab, inbox, (b) => g.apply(b), at(10))
    let [letter] = await g.read('.mail_notice&.mail&*')
    await g.apply([{
      entity: letter.entity,
      mail: { message_id: 'sent@box' },
    }])
    let bundles = await arrived({ graph: g, domain, readings })({
      from,
      to: inbox.from,
      headers: new Headers({
        'Message-ID': 'reply@box',
        'In-Reply-To': '<sent@box>',
      }),
    }, { text: '2', verified })
    await g.apply(bundles)
    assertEquals(bundles.length, 1)
    assertEquals(bundles[0].comment, undefined)
    assertEquals((await g.get(['ask']))[0].decided, undefined)
  })
}

test('digest thread addresses route comments and custom answers; the digest itself is not an arbitrary decision', async () => {
  let g = await world()
  let receive = arrived({ graph: g, domain, readings })
  await g.apply(
    await receive({
      from: 'ana@books.example',
      to: 'comment@books.example',
      headers: new Headers({ 'Message-ID': 'custom@box' }),
    }, {
      target: 'comment',
      text: 'Walk together',
      verified: true,
      vouched: true,
    }),
  )
  let [answered] = await g.get(['ask'])
  assertEquals(comp(answered, 'decided').choice, 'Walk together')
  let [comment] = await g.read('.mail.message_id=custom@box&*')
  assertEquals(comp(comment, 'comment').reply_to, 'comment')
  let again = await receive({
    from: 'ana@books.example',
    to: inbox.from,
    headers: new Headers({ 'Message-ID': 'again@box' }),
  }, { target: 'ask', text: '1', verified: true, vouched: true })
  await g.apply(again)
  assertEquals(
    comp((await g.get(['ask']))[0], 'decided').choice,
    'Walk together',
  )
})

test('the service can queue a digest without pulling an edge or sending any real mail', async () => {
  let g = await world()
  await g.apply([{ entity: { eid: 'dep' }, completed: {} }])
  await service({ graph: g }, { ...inbox, hour: 0 })
  let [letter] = await g.read('.mail_notice&.mail&*')
  assertEquals(comp(letter, 'mail').target, undefined)
  await service({ graph: g }, { ...inbox, hour: 0 })
  assertEquals((await g.read('.mail_notice&.mail&*')).length, 1)
})

test('a daily digest does not suppress unseen thread activity or a decision becoming blocking', () => {
  let list = needs(false)
  let digest = planned(list, [], inbox, at(10), true)
  // Only activity actually rendered was notified, not everything before now.
  list.find((t) => t.eid == 'eventual')!.at = at(8)
  assertEquals(
    planned(list, digest, inbox, '2026-10-03T12:00:00.000Z', true)
      .filter((b) => b.mail).length,
    1,
  )
  let blocking = needs()
  assertEquals(
    planned(blocking, digest, inbox, at(11)).filter((b) => b.mail).length,
    1,
  )
})

test('replying to a digest keeps the words without choosing its first decision', async () => {
  let g = await world()
  await g.apply([{ entity: { eid: 'dep' }, completed: {} }])
  await queue(g, g.vocab, inbox, (b) => g.apply(b), at(10), true)
  let [digest] = await g.read('.mail_notice&.mail&*')
  await g.apply([{
    entity: digest.entity,
    mail: { message_id: 'digest@box' },
  }])
  let bundles = await arrived({ graph: g, domain, readings })({
    from: 'ana@books.example',
    to: inbox.from,
    headers: new Headers({
      'Message-ID': 'digest-reply@box',
      'In-Reply-To': 'digest@box',
    }),
  }, { text: '2', verified: true, vouched: true })
  await g.apply(bundles)
  assertEquals(bundles[0].comment, undefined)
  assertEquals((await g.get(['ask']))[0].decided, undefined)
  assertEquals(comp(bundles[0], 'doc').body, '2')
})

test('invalid choice numbers keep a comment without completing the decision', async () => {
  let g = await world()
  let bundles = await arrived({ graph: g, domain, readings })({
    from: 'ana@books.example',
    to: 'ask@books.example',
    headers: new Headers({ 'Message-ID': 'invalid@box' }),
  }, { target: 'ask', text: '9', verified: true, vouched: true })
  await g.apply(bundles)
  assertEquals(comp(bundles[0], 'comment').target, 'ask')
  assertEquals((await g.get(['ask']))[0].decided, undefined)
})

// Both receiving doors share arrived(); no harness or transport can spend money
// in this fixture. A default graph writer makes sender attribution observable.
let freshLetter = (extra: Record<string, unknown> = {}) => ({
  from: 'bounces@relay.example',
  to: 'In_Box@Books.Example',
  headers: {
    From: 'Ana <ana@books.example>',
    Subject: 'Not the conversation title',
    'Message-ID': '<conversation@box>',
  },
  text: 'Can we plan dinner?\nMy own words, in full.',
  verified: true,
  vouched: true,
  ...extra,
})
let postFresh = (g: ReturnType<typeof graph>, extra = {}) =>
  routes({ graph: g, config, load }, options)[0].handle(
    new Request('http://box/mail/inbound', {
      method: 'POST',
      headers: EDGE,
      body: JSON.stringify(freshLetter(extra)),
    }),
  )

test('a verified new inbox letter is a caller-attributed conversation, once, and replies remain comments', async () => {
  let g = await world()
  let response = await postFresh(g)
  assertEquals(response.status, 200)
  let { eid } = await response.json()
  let [root] = await g.get([eid])
  assertEquals(root.conversation, {})
  assertEquals(comp(root, 'created').by, 'person')
  assertEquals(comp(root, 'created').via, undefined)
  assertEquals(comp(root, 'doc'), {
    title: 'Can we plan dinner?',
    body: freshLetter().text,
  })
  assertEquals(comp(root, 'mail').message_id, 'conversation@box')
  assertEquals(comp(root, 'mail').target, undefined)
  assertEquals(root.comment, undefined)
  assertEquals(root.deliver, undefined)
  assertEquals(await (await postFresh(g)).json(), { eid: null })
  let follow = await postFresh(g, {
    headers: {
      From: 'Ana <ana@books.example>',
      'Message-ID': '<follow@box>',
      'In-Reply-To': '<conversation@box>',
    },
    text: 'Tomorrow instead',
  })
  assertEquals(follow.status, 200)
  let [reply] = await g.get([(await follow.json()).eid])
  assertEquals(reply.conversation, undefined)
  assertEquals(comp(reply, 'comment').target, eid)
  assertEquals(comp(reply, 'created').by, 'person')
  assertEquals(comp(reply, 'doc').body, 'Tomorrow instead')
  let rows = await g.read('.conversation | .comment *')
  let list = threads(
    rows.map((b) => ({
      eid: b.entity.eid,
      comps: b as Row['comps'],
    })),
    reader,
  )
  assertEquals(list.find((t) => t.eid == eid)?.messages.map((r) => r.eid), [
    eid,
    reply.entity.eid,
  ])
  for (
    let [from, verified] of [['stranger@books.example', true], [
      'ana@books.example',
      false,
    ]] as const
  ) {
    let rejected = await arrived({ graph: g, domain, readings })({
      from,
      to: inbox.from,
      headers: new Headers({ 'In-Reply-To': '<conversation@box>' }),
    }, { verified, text: 'Not authorized' })
    assertEquals(rejected[0].conversation, undefined)
    assertEquals(rejected[0].comment, undefined)
  }
  let idReply = await arrived({ graph: g, domain, readings })({
    from: 'ana@books.example',
    to: `${eid}@books.example`,
    headers: new Headers({ 'Message-ID': 'direct@box' }),
  }, {
    target: eid,
    verified: true,
    vouched: true,
    text: 'Direct thread reply',
  })
  await g.apply(idReply)
  assertEquals(idReply[0].conversation, undefined)
  assertEquals(comp(idReply[0], 'comment').target, eid)
})

for (
  let [name, extra] of [
    ['unknown sender', { headers: { From: 'stranger@books.example' } }],
    ['failed verification', { verified: false }],
    ['missing verification', { verified: undefined }],
    ['different address', { to: 'other@books.example' }],
    ['unknown parent', {
      headers: { From: 'ana@books.example', 'In-Reply-To': '<lost@box>' },
    }],
    ['references without parent', {
      headers: { From: 'ana@books.example', References: '<lost@box>' },
    }],
    ['empty words', { text: '   ' }],
  ] as const
) {
  test(`new inbox letters fail closed: ${name}`, async () => {
    let g = await world()
    let res = await postFresh(g, extra)
    assertEquals(res.status, 200)
    let [kept] = await g.get([(await res.json()).eid])
    assertEquals(kept.conversation, undefined)
    assertEquals(kept.comment, undefined)
    assertEquals(comp(kept, 'doc').body, freshLetter(extra).text)
    if (name == 'unknown sender') {
      assertEquals(comp(kept, 'created').by, undefined)
    }
  })
}

// Prepare the address book once; only receipt and attribution belong to the case.
let otherSender = await world()
await otherSender.apply([{
  entity: { eid: 'other' },
  email: { address: 'other@books.example' },
}])
let otherReceipt = arrived({ graph: otherSender, domain, readings })
let inactiveDoor = routes({ graph: otherSender }, {
  domain,
  door: options.door,
})[0]
let inactiveLetter = new Request('http://box/mail/inbound', {
  method: 'POST',
  headers: EDGE,
  body: JSON.stringify(freshLetter()),
})
let inactiveResponse = await inactiveDoor.handle(inactiveLetter)
let [inactiveKept] = await otherSender.get([
  (await inactiveResponse.json()).eid,
])
test('a different known sender and an inactive inbox cannot start conversations', async () => {
  let g = otherSender
  let kept = await otherReceipt({
    from: 'other@books.example',
    to: inbox.from,
    headers: new Headers(),
  }, { verified: true, vouched: true, text: 'Hello' })
  await g.apply(kept)
  assertEquals(kept[0].conversation, undefined)
  assertEquals(
    comp((await g.get([kept[0].entity.eid]))[0], 'created').by,
    'other',
  )
  assertEquals(inactiveResponse.status, 200)
  assertEquals(inactiveKept.conversation, undefined)
})

test('pull records a verified inbox conversation before acknowledgement and redelivery adds nothing', async () => {
  let g = await world()
  let acked: string[] = []
  let edge: Edge = {
    messages: () =>
      Promise.resolve([{
        id: 'msg:123:<pulled@box>',
        from: 'bounces@relay.example',
        from_header: 'Ana <ana@books.example>',
        to: inbox.from,
        subject: 'Envelope subject',
        text: 'Pulled words\nKeep them all',
        verified: true,
      }]),
    notified: async (ids) => {
      let [kept] = await g.read('.mail.message_id=pulled@box *')
      assertEquals(kept.conversation, {})
      assertEquals(comp(kept, 'created').by, 'person')
      assertEquals(comp(kept, 'doc').title, 'Pulled words')
      acked.push(...ids)
    },
    requests: () => Promise.resolve([]),
    processed: async () => {},
  }
  assertEquals(await pull({ graph: g, domain, readings }, edge), {
    messages: 1,
    requests: 0,
  })
  assertEquals(await pull({ graph: g, domain, readings }, edge), {
    messages: 1,
    requests: 0,
  })
  assertEquals(acked, ['msg:123:<pulled@box>', 'msg:123:<pulled@box>'])
  assertEquals((await g.read('.conversation *')).length, 1)
})

test('system-generated inbound echoes cannot become conversations or comments, independently of the person filter', async () => {
  let g = await world()
  await g.apply([
    {
      entity: { eid: 'agent-session' },
      session: { actor: 'person' },
      email: { address: 'agent@books.example' },
    },
    { entity: { eid: 'person' }, session: { actor: 'person' } },
  ])
  for (
    let [from, automatic] of [
      ['agent@books.example', 'no'],
      ['ana@books.example', 'no'],
      [inbox.from, 'no'],
      ['ana@books.example', 'auto-replied'],
    ]
  ) {
    for (let target of [undefined, 'ask']) {
      let out = await arrived({ graph: g, domain, readings })({
        from,
        to: inbox.from,
        headers: new Headers({ 'Auto-Submitted': automatic }),
      }, {
        text: 'System prose',
        verified: true,
        vouched: true,
        ...(target ? { target } : {}),
      })
      assertEquals(out[0].conversation, undefined)
      assertEquals(out[0].comment, undefined)
      assertEquals(comp(out[0], 'doc').body, 'System prose')
      await g.apply(out)
      if (from == 'agent@books.example') {
        assertEquals(
          comp((await g.get([out[0].entity.eid]))[0], 'created').by,
          'agent-session',
        )
      }
    }
  }
})

let noSystemIdentity = await world()
test('an automatic echo of the configured person fails closed without a system identity', async () => {
  let g = noSystemIdentity
  for (let target of [undefined, 'ask']) {
    let out = await arrived({ graph: g, domain, readings })({
      from: 'ana@books.example',
      to: inbox.from,
      headers: new Headers({ 'Auto-Submitted': 'auto-generated' }),
    }, {
      verified: true,
      vouched: true,
      text: 'Effect prose',
      ...(target ? { target } : {}),
    })
    assertEquals(out[0].conversation, undefined)
    assertEquals(out[0].comment, undefined)
  }
})
