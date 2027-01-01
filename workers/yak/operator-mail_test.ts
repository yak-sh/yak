import { receive } from '@yaks/operator/operator-receive'
import { inputOf } from '@yaks/session/intake'
import { operatorActivity } from '@yaks/operator/operator-activity'
import { line } from '@yaks/query'
import { short } from '@yaks/id'
import { test } from '@yaks/testing'
import type { Binding } from '@yaks/cloudflare-mail'
import {
  assert,
  assertEquals,
  assertRejects,
  assertStringIncludes,
} from '@std/assert'
import type { Item, Request } from '@yaks/model'
import { preparedPlatform as platform } from './testing.ts'
import { directoryOf } from './directory.ts'
import { callable, operatorModel } from '@yaks/operator/operator-in-memory'
import { hostedOperatorService } from './testing.ts'
import { operatorContext } from './operator-lent.ts'
import { mailSend, owedRows } from './channels-host.ts'
import { markOf } from '@yaks/mail/sent'
import { signedFor } from '@yaks/mail/letters'
import { rootOf } from '@yaks/operator/operator-root'
import { seenBy } from '@yaks/operator/operator-access'
import { conversationOf } from '@yaks/operator/operator-host'
import { operatorDoors } from './operator-host.ts'
import { operatorReply } from '@yaks/operator/operator-reply-door'
import { mailFrom } from '@yaks/platform/host'
import { arrived, reading, Refused } from './mail-arrivals.ts'
import type { Inbound } from './env.ts'

let operatorService = await hostedOperatorService()

// A person asks their Operator to write to someone for them: a fork sends the
// letter from the Operator's own address with them copied, and the reply is
// answered in its writer's own conversation, with only their permissions,
// and told in the person's (T-137908, D-151808).
let { env } = platform('operator-mail')
let dir = directoryOf(env.STORE)
let person = crypto.randomUUID(), eid = crypto.randomUUID()
let owner = { 'x-yak-person': person, 'x-yak-role': 'owner' }
await dir.apply({
  entities: [
    {
      entity: { eid: person },
      person: {},
      doc: { title: 'Jeff Peterson' },
      email: { address: 'jeff@example.com' },
    },
    { entity: { eid }, space: { slug: 'jeff', store: 'jeff' } },
    {
      entity: { eid: crypto.randomUUID() },
      member: { person, space: eid, role: 'owner' },
    },
  ],
}, owner)
let space = (await dir.at(eid))!
let held = { person, role: 'owner' as const, space: eid }

type Letter = Parameters<Binding['send']>[0]
let letters: Letter[] = []
env.MAIL = {
  send: (letter) => {
    letters.push(letter)
    return Promise.resolve({ messageId: `sent-${letters.length}` })
  },
} satisfies Binding

let asked: Request[] = []
let reply = (text: string): Item[] => [{ kind: 'assistant', text }]
let call = (name: string, args: unknown): Item[] => [{
  kind: 'call',
  id: crypto.randomUUID(),
  name,
  args: JSON.stringify(args),
}]
let said = (r: Request, words: RegExp) => {
  let last = r.items.at(-1)
  return last?.kind == 'user' && words.test(last.text)
}
let service = operatorService(
  env,
  held,
  operatorModel((req) => {
    asked.push(req)
    let forked = /fork of (?:the|this) conversation/.test(
      JSON.stringify(req.items),
    )
    let last = req.items.at(-1)
    let items = forked
      ? last?.kind == 'result'
        ? reply('Asked Dr Alvarez about Tuesday at 3.')
        : call('mail_send', {
          to: 'Alvarez@Clinic.example',
          name: 'Dr Alvarez',
          subject: 'Checkup on Tuesday',
          text: 'Does Tuesday at 3 work for his checkup?',
        })
      : said(req, /By email from alvarez/)
      ? reply('Thank you; I will tell Jeff.')
      : said(req, /Sounds good, thanks/)
      ? reply('Glad it works.')
      : said(req, /By email from bea/)
      ? reply('It is a list Jeff keeps; you could read it.')
      : said(req, /By email from vic/)
      ? reply('The hall opens at nine.')
      : said(req, /Asked Dr Alvarez/)
      ? reply('I asked Dr Alvarez; I will tell you what they say.')
      : last?.kind == 'result'
      ? reply('On it: writing to Dr Alvarez.')
      : call('fork', { title: 'Email Dr Alvarez about Tuesday at 3' })
    return Promise.resolve({
      id: crypto.randomUUID(),
      model: req.model,
      items,
      cost: 0.001,
    })
  }),
)
env.BUILDER = service.binding
let { store } = service

await receive(
  store,
  { space: eid, person, channel: 'chat' },
  'Ask Dr Alvarez (alvarez@clinic.example) if Tuesday at 3 works for my checkup',
)
await service.drain()
let approvals = await store.g.read('.operator_approval')
let sent = letters.find((l) => /alvarez/i.test(String(l.to)))!
let SENT = `sent-${letters.indexOf(sent) + 1}`
let kept = (await store.g.read('.operator_letter&*'))
  .find((l) => /alvarez/i.test(String((l.mail as { to?: string }).to)))!
let [fork] = await store.g.read(line`.spawned.parent=${rootOf(eid, person)}`)
let ofFork = await conversationOf(store, '/at', fork.entity.eid)

// Dr Alvarez answers only the Operator, the way Reply does.
let from = mailFrom('jeff', null, env)
let answer = (
  id: string,
  answers: string,
  writer = 'Dr Alvarez <Alvarez@Clinic.example>',
  words = 'Tuesday at 3 works for us.',
): Inbound => {
  let headers = new Headers({
    From: writer,
    To: from,
    Subject: 'Re: Checkup on Tuesday',
    'Message-ID': `<${id}>`,
    Date: 'Tue, 17 Nov 2026 08:49:44 -0500',
    'In-Reply-To': `<${answers}>`,
    References: `<${answers}>`,
    'Content-Type': 'text/plain',
    'Authentication-Results': `mx.cloudflare.net; dmarc=pass header.from=${
      writer.match(/@([^>]+)>/)![1].toLowerCase()
    }; dkim=pass`,
  })
  return {
    from: writer.match(/<(.+)>/)![1].toLowerCase(),
    to: from,
    headers,
    raw: new Response(
      [...headers].map(([k, v]) => `${k}: ${v}`).join('\r\n') +
        '\r\n\r\n' + words,
    ).body!,
    setReject: () => {},
  }
}
let request = await arrived(
  await reading(answer('alvarez-1', SENT), env),
  env,
)
await service.drain()
let [replied] = await store.g.get([request])
let [asking] = await store.g.get([inputOf(request)])
let root = await conversationOf(store, '/at', rootOf(eid, person))
let writer = (await dir.personAt('alvarez@clinic.example'))!
let theirs = await conversationOf(store, '/at', rootOf(eid, writer))
let meter = (await dir.at(eid))!.meter!.emails
let notices = await store.g.read('.notification&*')
let answeredBack = letters.find((l) =>
  l.to == 'alvarez@clinic.example' && l.text?.includes('Thank you')
)!

let { activity } = await operatorActivity(store.g, writer)
let writerTurn = asked.find((r) => said(r, /By email from alvarez/))!

// Writing back in the same thread.
let ctx = await operatorContext(env, held, space)
let backAgain = {
  to: 'alvarez@clinic.example',
  name: 'Dr Alvarez',
  text: 'Thank you; Tuesday at 3 it is.',
  // As its framing names it: `(letter #abc123)`.
  answering: short(request),
}
// The first call shows what Dr Alvarez was sent; the second sends.
let seenBack = markOf(await mailSend(env, ctx, space, store).run(backAgain))
assertEquals(typeof seenBack, 'string')
await mailSend(env, ctx, space, store).run({ ...backAgain, seen: seenBack })
await service.drain()
let followed = letters.at(-1)!

test("a fork sends the owner's requested letter to someone new without a tap, from the Operator's address, with the owner copied and signed as their assistant", () => {
  assertEquals(approvals, [])
  assertEquals(sent.from, {
    name: `${space.operator} for Jeff Peterson`,
    email: from,
  })
  assertEquals(sent.to, 'alvarez@clinic.example')
  assertEquals(sent.cc, 'jeff@example.com')
  assertEquals(sent.subject, 'Checkup on Tuesday')
  assertStringIncludes(sent.text!, 'Does Tuesday at 3 work for his checkup?')
  assertStringIncludes(sent.text!, signedFor(space, 'Jeff Peterson'))
  assertEquals(kept.mail, {
    from,
    name: `${space.operator} for Jeff Peterson`,
    to: 'alvarez@clinic.example',
    cc: 'jeff@example.com',
    at: (kept.mail as { at: string }).at,
    message_id: SENT,
  })
  assertEquals((kept.operator_letter as { person: string }).person, person)
  assertStringIncludes(ofFork.html, 'Emailed Dr Alvarez')
})

test("a reply to the letter is answered in its writer's own conversation and in its thread, told in the person's, and counted", () => {
  assert(writer && writer != person)
  assertEquals(replied.operator_request, undefined)
  assertEquals(
    (replied.mail as Record<string, unknown>).at,
    '2026-11-17T13:49:44.000Z',
  )
  assertEquals((asking.created as { by: string }).by, writer)
  assertEquals((asking.channel as { name: string }).name, 'letter')
  assertEquals((asking.intake as { item: string }).item, request)
  assertEquals(
    (replied.mail as Record<string, unknown>).reply_to,
    kept.entity.eid,
  )
  assertEquals(
    (asking.entry as { session: string }).session,
    rootOf(eid, writer),
  )
  assertStringIncludes(theirs.html, 'Tuesday at 3 works for us.')
  assertStringIncludes(theirs.html, 'Thank you; I will tell Jeff.')
  assertEquals(answeredBack.to, 'alvarez@clinic.example')
  assertEquals(answeredBack.subject, 'Re: Checkup on Tuesday')
  assertEquals(answeredBack.headers?.['In-Reply-To'], '<alvarez-1>')
  assertStringIncludes(answeredBack.text!, 'Thank you; I will tell Jeff.')
  assertEquals(answeredBack.cc, undefined)
  assertStringIncludes(root.html, 'A reply to a letter')
  assertStringIncludes(root.html, 'alvarez@clinic.example replied')
  assertStringIncludes(root.html, 'Tuesday at 3 works for us.')
  assertEquals(root.html.includes('Thank you; I will tell Jeff.'), false)
  // No Update of the reply, so no letter alerting him to one.
  assertEquals(
    letters.filter((l) =>
      l.to == 'jeff@example.com' &&
      l.text?.includes('Tuesday at 3 works for us.')
    ),
    [],
  )
  // Nor of the Operator's own answer in chat.
  assertEquals(notices, [])
  // The letter, its reply and its answer.
  assertEquals(meter, 3)
})

test("a reply's turn reads what its writer was sent, and is in their Activity by its subject", () => {
  assertStringIncludes(
    JSON.stringify(writerTurn.items),
    'everything this person was sent',
  )
  assertEquals(
    activity.map(({ title, about, standing }) => [title, about, standing]),
    [['Thank you; I will tell Jeff.', 'Re: Checkup on Tuesday', 'done']],
  )
})

test('a letter answering the reply threads on it and keeps its subject', () => {
  assertEquals(followed.subject, 'Re: Checkup on Tuesday')
  assertEquals(followed.headers?.['In-Reply-To'], '<alvarez-1>')
  assertEquals(followed.cc, 'jeff@example.com')
})

await store.g.apply([{
  entity: { eid: crypto.randomUUID() },
  operator_letter: { person },
  mail: { to: 'outsider@example.com', message_id: 'sent-outsider' },
}], { trusted: true })

for (
  let [name, vouched, from, bot, thread] of [
    [
      'no authentication verdict',
      undefined,
      'alvarez@clinic.example',
      false,
      SENT,
    ],
    ['DKIM without DMARC', false, 'alvarez@clinic.example', false, SENT],
    [
      'another authenticated address',
      true,
      'outsider@example.com',
      false,
      SENT,
    ],
    [
      'an unauthenticated machine',
      false,
      'alvarez@clinic.example',
      true,
      SENT,
    ],
    [
      'a machine at another address',
      true,
      'outsider@example.com',
      true,
      SENT,
    ],
    [
      'a newer letter to another recipient',
      true,
      'alvarez@clinic.example',
      false,
      'sent-outsider',
    ],
  ] as const
) {
  let mail = {
    ...await reading(answer(crypto.randomUUID(), SENT), env),
    vouched,
  }
  let headers = new Headers({
    From: from,
    'In-Reply-To': `<${thread}>`,
    References: `<${SENT}>`,
    ...(bot ? { 'Auto-Submitted': 'auto-replied' } : {}),
  })
  mail.headers = headers
  test(`a reply with ${name} has no Operator side effects`, async () => {
    let before = {
      graph: await store.g.read('*'),
      turns: asked.length,
      letters: letters.length,
      person: await dir.personAt(from),
    }
    await assertRejects(
      () => arrived(mail, env),
      Refused,
      'authenticated reply',
    )
    assertEquals({
      graph: await store.g.read('*'),
      turns: asked.length,
      letters: letters.length,
      person: await dir.personAt(from),
    }, before)
  })
}

test('the Operator intake refuses a reply from another letter recipient before recording it', async () => {
  let before = await store.g.read('*')
  let armed = 0
  let response = await operatorReply(
    store,
    operatorDoors(
      env,
      store,
      () => Promise.reject(new Error('A refused reply begins nothing.')),
    ).channels(eid),
    eid,
    '/operator/replied',
    {
      thread: [SENT],
      request: { address: 'outsider@example.com' },
      say: 'Forged words',
    },
    () => {
      armed++
      return undefined
    },
    writer,
  )
  assertEquals(response.status, 403)
  assertEquals(await store.g.read('*'), before)
  assertEquals(armed, 0)
})

let autoReply = {
  ...await reading(answer('alvarez-auto', SENT), env),
  text: 'The clinic is closed this afternoon.',
  headers: new Headers({
    From: 'alvarez@clinic.example',
    'In-Reply-To': `<${SENT}>`,
    'Auto-Submitted': 'auto-replied',
  }),
}
test("an authenticated machine at the recipient address is noted in the member's conversation, unanswered and alerting nobody", async () => {
  let turns = asked.length, mailed = letters.length
  await arrived(autoReply, env)
  await service.drain()
  assertEquals(asked.length, turns)
  assertEquals(letters.slice(mailed), [])
  let note = await conversationOf(store, '/at', rootOf(eid, person))
  assertStringIncludes(note.html, autoReply.text)
})

// A letter sent for someone who has never talked with the Operator.
let quiet = crypto.randomUUID()
await dir.apply({
  entities: [
    { entity: { eid: quiet }, person: {} },
    {
      entity: { eid: crypto.randomUUID() },
      member: { person: quiet, space: eid, role: 'editor' },
    },
  ],
}, owner)
await store.g.apply([{
  entity: { eid: crypto.randomUUID() },
  operator_letter: { person: quiet },
  mail: { to: 'alvarez@clinic.example', message_id: 'sent-quiet' },
}], { trusted: true })

test('a reply for someone who has never talked with the Operator begins their conversation with it', async () => {
  let turns = asked.length
  await arrived({
    ...autoReply,
    headers: new Headers({
      From: 'alvarez@clinic.example',
      'In-Reply-To': '<sent-quiet>',
      'Auto-Submitted': 'auto-replied',
    }),
  }, env)
  await service.drain()
  let note = await conversationOf(store, '/at', rootOf(eid, quiet))
  assertStringIncludes(note.html, autoReply.text)
  assertEquals(asked.length, turns)
})

// An invitation the Operator wrote for Jeff (invite.ts `send`): its reader's
// question is answered knowing what accepting gives them, and that Jeff
// already has their words, which their own permissions could never read.
await store.g.apply(
  owedRows(env, space, {
    to: 'bea@example.com',
    person,
    subject: 'Jeff invited you',
    body: 'Jeff invited you to see Packing List (jeff.yaks.app/packing).',
    invite: {
      invite: crypto.randomUUID(),
      place: 'Packing List (jeff.yaks.app/packing)',
      role: 'viewer',
    },
  }),
  { trusted: true },
)
await service.drain()
let invitation = letters.findLast((l) => l.to == 'bea@example.com')!
let beaAsked = asked.length
let beaReply = await arrived(
  await reading(
    answer(
      'bea-1',
      `sent-${letters.indexOf(invitation) + 1}`,
      'Bea <bea@example.com>',
      'What is the Packing List, and what could I do with it?',
    ),
    env,
  ),
  env,
)
await service.drain()
let beaTurns = asked.slice(beaAsked)

test("an invitee's reply is answered once, knowing the place and role the invitation gives and that the inviter has their words", () => {
  assertEquals(beaTurns.length, 1)
  let framed = JSON.stringify(beaTurns[0].items)
  for (
    let words of [
      'a viewer of Packing List (jeff.yaks.app/packing)',
      'read everything in it, and change nothing',
      'already has their words',
      `Their reply is letter ${short(beaReply)}`,
    ]
  ) assertStringIncludes(framed, words)
  let answers = letters.filter((l) =>
    l.to == 'bea@example.com' && l.subject?.startsWith('Re:')
  )
  assertEquals(answers.length, 1)
})

// Jeff answers a letter that quoted Dr Alvarez's reply, and his mail client
// quotes the letter below his words (T-1855). The turn hears his words as his,
// and the quoted letter, which the Operator wrote and kept, not as his.
let alert = 'Dr Alvarez wrote: Tuesday at 3 works for us.'
await store.g.apply([{
  entity: { eid: crypto.randomUUID() },
  operator_letter: { person },
  mail: { to: 'jeff@example.com', message_id: 'sent-alert' },
}], { trusted: true })
let jeffAsked = asked.length
await arrived(
  await reading(
    answer(
      'jeff-ok',
      'sent-alert',
      'Jeff Peterson <jeff@example.com>',
      `Sounds good, thanks.\n\nOn Fri, Nov 21, 2026 at 9:00 AM ${space.operator} <${from}> wrote:\n` +
        `> ${alert}`,
    ),
    env,
  ),
  env,
)
await service.drain()
let jeffTurn = asked.slice(jeffAsked)[0]

test("a member's reply to the Operator's letter is heard as their words, without the letter it quotes", () => {
  let heard = jeffTurn.items.findLast((i) => i.kind == 'user')
  assert(heard?.kind == 'user')
  assertStringIncludes(heard.text, 'Sounds good, thanks.')
  assertEquals(heard.text.includes('Tuesday at 3 works for us.'), false)
  assertEquals(heard.text.includes('wrote:'), false)
})

// A viewer of the space writes to its address, answering nothing the
// Operator sent: the guest helper answers in the letter's thread, in their
// own conversation with only their permissions. Unvouched, the letter is kept in the
// Operator's store and nobody answers it: this space has no front page to file
// it in.
let vic = crypto.randomUUID()
await dir.apply({
  entities: [
    { entity: { eid: vic }, person: {}, email: { address: 'vic@example.com' } },
    {
      entity: { eid: crypto.randomUUID() },
      member: { person: vic, space: eid, role: 'viewer' },
    },
  ],
}, owner)
let cold = async (vouched: boolean) => ({
  ...await reading(
    answer('vic', 'none', 'Vic <vic@example.com>', 'When does the hall open?'),
    env,
  ),
  vouched,
  headers: new Headers({
    From: 'Vic <vic@example.com>',
    Subject: 'Hall hours',
    'Message-ID': `<vic-${vouched}>`,
  }),
})
let vicAsked = asked.length
let unvouched = await arrived(await cold(false), env)
let unvouchedAgain = await arrived(await cold(false), env)
await service.drain()
let unansweredTurns = asked.length - vicAsked
let vicRequest = await arrived(await cold(true), env)
await service.drain()
let [vicLetter, vicInput] = await store.g.get([
  vicRequest,
  inputOf(vicRequest),
])
let vicTurns = asked.slice(vicAsked)

test('a letter nobody answers is kept once for members, where the space has no front page', async () => {
  let read = (who: string, member: boolean) =>
    seenBy(store, { person: who, member }).read(
      line`.mail.message_id=vic-false&*`,
    )
  let rows = await read(person, true)
  assertEquals(rows.map((b) => b.entity.eid), [unvouched])
  assertEquals(unvouchedAgain, unvouched)
  let { from, verified } = rows[0].mail as { from: string; verified?: boolean }
  // Its domain signed it (DKIM), and nothing vouched for its From address.
  assertEquals([from, verified], ['vic@example.com', false])
  assertEquals(rows[0].doc, {
    title: 'Hall hours',
    body: 'When does the hall open?',
  })
  assertEquals(await read(vic, false), [])
  assertEquals(unansweredTurns, 0)
})

test("a viewer's letter to the space, answering nothing, is answered by its guest helper in its thread", () => {
  assertEquals(vicTurns.length, 1)
  assertEquals(
    [
      (vicInput.channel as { name: string }).name,
      (vicInput.entry as { session: string }).session,
      (vicLetter.mail as { reply_to?: string }).reply_to,
    ],
    ['letter', rootOf(eid, vic), undefined],
  )
  assertStringIncludes(
    JSON.stringify(vicTurns[0].items),
    "to the space's address",
  )
  let tools = callable(vicTurns[0])
  assert(!tools.includes('graph_apply'))
  assert(!tools.includes('mail_send'))
  let back = letters.findLast((l) => l.to == 'vic@example.com')!
  assertEquals(back.subject, 'Re: Hall hours')
  assertEquals(back.headers?.['In-Reply-To'], '<vic-true>')
  assertStringIncludes(back.text!, 'The hall opens at nine.')
})
