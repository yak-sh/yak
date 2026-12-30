// What the mail words DO when somebody types them: the marks reading and
// answering leave, the far side a reply is aimed at, and the check.

import { equal, test } from '@yaks/testing'
import { assert, assertEquals, assertRejects } from '@std/assert'
import {
  type Actor,
  type Bundle,
  type Comp,
  type Graph,
  mint,
} from '@yaks/graph'
import { clubhouse } from './testing.ts'
import type { Options } from './options.ts'
import { reSubject, runs, sides } from './tools.ts'
import { runs as listedRuns } from './listed-tools.ts'
import { markOf } from './sent.ts'
import type { Host } from '@yaks/host'

let call = mint()

let once = (
  g: Graph,
  tool: string,
  args: Record<string, unknown> = {},
  actor: Actor | null = { by: 'desk' },
  options: Options = {},
  host?: Pick<Host, 'senders'>,
): Promise<Bundle[]> =>
  Promise.resolve(
    runs(host, { domain: 'books.example', ...options })[tool](
      {
        entity: { eid: call },
        call: { args },
        ...(actor ? { created: actor } : {}),
      },
      g,
    ),
  ) as Promise<Bundle[]>

// A call as a writer makes it: shown what the recipient was sent, it reads
// it and calls again with the mark (./sent.ts).
let ask = async (
  g: Graph,
  tool: string,
  args: Record<string, unknown> = {},
  ...rest: [(Actor | null)?, Options?, Pick<Host, 'senders'>?]
): Promise<Bundle[]> => {
  let answer = await once(g, tool, args, ...rest)
  let seen = markOf(prose(answer))
  return seen ? await once(g, tool, { ...args, seen }, ...rest) : answer
}

// A tool asked, and its answer landed — what the runner does for a writing
// tool, said once so a test reads the graph afterwards.
let did = async (
  g: Graph,
  tool: string,
  args: Record<string, unknown> = {},
  actor: Actor | null = { by: 'desk' },
): Promise<Bundle[]> => await g.apply(await ask(g, tool, args, actor))

let comp = (b: Bundle | undefined, name: string): Comp =>
  (b?.[name] ?? {}) as Comp

let prose = (answer: Bundle[]): string =>
  answer.map((b) => comp(b, 'content').body).filter(Boolean).join('\n')

// A club with an address book: Ana reads the club's mail at its own desk.
let club = async () => {
  let rig = clubhouse()
  await rig.g.apply([
    { entity: { eid: 'ana' }, person: { name: 'Ana' } },
    {
      entity: { eid: 'desk' },
      email: { address: 'hello@books.example' },
    },
  ])
  return rig
}

// One letter that arrived: a Message-ID is what makes it one.
let arrival = (eid: string, o: Record<string, unknown> = {}) => ({
  entity: { eid },
  doc: { title: 'Potluck Friday', body: 'Bring a dish.' },
  mail: {
    from: 'stranger@elsewhere.example',
    to: 'hello@books.example',
    at: '2026-09-01T10:00:00.000Z',
    message_id: `${eid}@elsewhere.example`,
    target: 'desk',
    ...o,
  },
})

let shown = await (async () => {
  let { g } = await club()
  await g.apply([
    { entity: { eid: 'ana' }, email: { address: 'ana@books.example' } },
    arrival('a1'),
    {
      entity: { eid: 'a2' },
      doc: { title: 'Re: Potluck Friday' },
      mail: {
        from: 'hello@books.example',
        at: '2026-09-02T10:00:00.000Z',
        reply_to: 'a1',
      },
      deliver: { to: 'ana' },
      archived: {},
    },
  ])
  let answer = await ask(g, 'mail_show', { letter: 'a1' })
  await g.apply(answer)
  let [letter] = await g.get(['a1'])
  let [attention] = await g.read(
    '.subscription.actor=desk&.subscription.target=a1&*',
  )
  return {
    g,
    said: prose(answer),
    letter,
    attention,
    read: prose(await ask(g, 'mail_show', { letter: 'a1' })),
    other: prose(await ask(g, 'mail_show', { letter: 'a1' }, { by: 'ana' })),
    sent: (await g.get(['a2']))[0],
  }
})()

test('reading a letter marks the caller’s attention, and shows its thread', async () => {
  let { g, said, letter, attention, read, other, sent } = shown
  assert(said.includes('# Potluck Friday'), said)
  assert(said.includes('from stranger@elsewhere.example'), said)
  assert(said.includes('Bring a dish.'), said)
  assert(said.includes('## Thread'), said)
  assert(said.includes('▶'), said)
  assert(read.includes('· #a1'), read)
  assert(other.includes('● #a1'), other)
  assert(!other.includes('×'), other)
  assert(comp(sent, 'archived').at, 'the letter keeps its own archive mark')
  assert(comp(attention, 'opened').at, 'reading is the caller’s mark')
  assertEquals(letter.opened, undefined)
  assertEquals(letter.archived, undefined)
  await assertRejects(
    () => ask(g, 'mail_show', { letter: 'ana' }),
    Error,
    'not a letter',
  )
})

let stamp = (minute: number) => `2026-10-02T12:0${minute}:00.000Z`
let refreshed = await (async () => {
  let { g } = await club()
  await g.apply([arrival('root'), arrival('reply', { reply_to: 'root' })])
  let marks = async (name: string) => {
    let [attention] = await g.read(
      '.subscription.actor=desk&.subscription.target=root&*',
    )
    return comp(attention, name).at
  }
  let opened = []
  for (let minute of [1, 2]) {
    await g.apply(await ask(g, 'mail_show', { letter: 'reply' }), {
      now: stamp(minute),
    })
    opened.push(await marks('opened'))
  }
  await g.apply(await ask(g, 'mail_reply', { letter: 'reply', body: 'Yes' }), {
    now: stamp(3),
  })
  await g.apply(await ask(g, 'mail_show', { letter: 'reply' }, { by: 'ana' }), {
    now: stamp(4),
  })
  let [others] = await g.read(
    '.subscription.actor=ana&.subscription.target=desk&*',
  )
  return {
    opened,
    after: await marks('opened'),
    archived: await marks('archived'),
    letters: await g.get(['root', 'reply']),
    others,
  }
})()

test('reading and answering refresh only the caller’s thread attention', () => {
  let { opened, after, archived, letters, others } = refreshed
  assertEquals(opened, [stamp(1), stamp(2)])
  assertEquals(after, stamp(2))
  assertEquals(archived, stamp(3))
  for (let letter of letters) {
    assertEquals(letter.opened, undefined)
    assertEquals(letter.archived, undefined)
  }
  assertEquals(comp(others, 'opened').at, stamp(4))
  assertEquals(others.archived, undefined)
})

let incoming = await club()
await incoming.g.apply([arrival('a1')])
let landed = await did(incoming.g, 'mail_reply', {
  letter: 'a1',
  body: 'We will be there.',
})
let incomingReply = landed.find((b) => comp(b, 'mail').reply_to == 'a1')!
test('a reply to an arrival goes to its author, from the desk it came to', async () => {
  let { g, post } = incoming
  let reply = incomingReply
  assertEquals(comp(reply, 'doc').title, 'Re: Potluck Friday')
  assertEquals(comp(reply, 'mail').from, 'hello@books.example')
  // The author had no row here, so the address book grew one.
  let [made] = await g.read('.email.address=stranger@elsewhere.example&*')
  assertEquals(comp(reply, 'deliver').to, made.entity.eid)
  // The configured sender carried it, threaded on what arrived.
  assertEquals(post.last()?.to, 'stranger@elsewhere.example')
  assertEquals(post.last()?.replyTo, 'a1@elsewhere.example')
  // Answering puts the arrival away, and the answer is not filed back to us.
  assertEquals(comp(reply, 'mail').target, undefined)
  let [attention] = await g.read(
    '.subscription.actor=desk&.subscription.target=a1&*',
  )
  assert(comp(attention, 'archived').at, 'answered is away for the caller')
  assertEquals((await g.get(['a1']))[0].archived, undefined)
})

// Which address a reply is aimed at is `sides`'s; the reply to an arrival
// above follows that address to the transport.
test('a reply to a relayed letter goes to whom it says to answer', () =>
  equal(
    sides(arrival('f1', {
      from: 'hello@bot.example',
      reply_address: 'ana@elsewhere.example',
    })),
    {
      arrived: true,
      far: 'ana@elsewhere.example',
      from: 'hello@books.example',
    },
  ))

let outgoing = await club()
await outgoing.g.apply([
  { entity: { eid: 'ana' }, email: { address: 'ana@books.example' } },
  {
    entity: { eid: 'a1' },
    doc: { title: 'You are in' },
    mail: { from: 'hello@books.example' },
    deliver: { to: 'ana' },
  },
])
test('a reply to your own letter goes to whom you wrote it', async () => {
  let { g } = outgoing
  let landed = await ask(g, 'mail_reply', { letter: 'a1', body: 'Thanks!' })
  let reply = landed.find((b) => comp(b, 'mail').reply_to == 'a1')!
  assertEquals(comp(reply, 'deliver').to, 'ana')
  assertEquals(comp(reply, 'mail').from, 'hello@books.example')
  // Nothing was put away: our own letter left nothing waiting.
  assertEquals(landed.find((b) => b.entity.eid == 'a1'), undefined)
})

let orphaned = (await club()).g
await orphaned.apply([{
  entity: { eid: 'a1' },
  doc: { title: 'Orphan' },
  mail: { to: 'hello@books.example', message_id: 'm1' },
}])
test('a letter nobody can answer is refused rather than misdelivered', async () => {
  // No `from` on an arrival: the near miss is our own desk, so this refuses.
  await assertRejects(
    () => ask(orphaned, 'mail_reply', { letter: 'a1', body: 'hi' }),
    Error,
    'names nobody to answer',
  )
})

test('sending mints the address it is for, and goes', async () => {
  let { g, post } = await club()
  await did(g, 'mail_send', {
    to: 'Nina@Elsewhere.Example',
    subject: 'Thursday',
    body: 'We meet at seven.',
    from: 'hello@books.example',
    about: 'ana',
  }, { by: 'desk' })
  let [letter] = await g.read('.mail.target=ana&*')
  assertEquals(comp(letter, 'doc').title, 'Thursday')
  // Somebody else's namespace passes through untouched: only this graph's own
  // domain is canonicalized (./addr.ts).
  assertEquals(post.last()?.to, 'Nina@Elsewhere.Example')
  assertEquals(post.last()?.subject, 'Thursday')
})

test('a second letter shows what they were sent first, and goes once that is seen', async () => {
  let { g, post } = await club()
  let letter = (body: string, seen?: string) => ({
    to: 'nina@elsewhere.example',
    subject: 'Thursday',
    body,
    from: 'hello@books.example',
    ...(seen ? { seen } : {}),
  })
  await did(g, 'mail_send', letter('We meet at seven.'))
  let shown = await once(g, 'mail_send', letter('Bring a dish.'))
  assertEquals(shown.some((b) => b.mail), false)
  assert(prose(shown).includes('We meet at seven.'))
  assert(prose(shown).endsWith('Bring a dish.'))
  let stale = await once(g, 'mail_send', letter('Bring a dish.', 'nope'))
  assertEquals(stale.some((b) => b.mail), false)
  let seen = markOf(prose(shown))
  await g.apply(await once(g, 'mail_send', letter('Bring a dish.', seen)))
  assertEquals(post.last()?.text, 'Bring a dish.')
})

test('the listed mail_send hands back what they were sent, then goes once that is seen', async () => {
  let { g, post } = await club()
  let listed = listedRuns(null, {
    reach: {
      call: async (name, args) => {
        let made = await once(g, name, args)
        return made.some((b) => b.mail) ? await g.apply(made) : made
      },
    },
  })
  let send = async (body: string, seen?: string) =>
    await listed.mail_send({
      entity: { eid: mint() },
      call: {
        args: {
          to: 'nina@elsewhere.example',
          title: 'Thursday',
          body,
          ...(seen ? { seen } : {}),
        },
      },
    }, g) as Bundle[]
  let [first] = await send('We meet at seven.')
  assertEquals(comp(first, 'doc').title, 'Thursday')
  let shown = await send('Bring a dish.')
  assertEquals(shown.some((b) => b.mail), false)
  assert(prose(shown).includes('We meet at seven.'))
  assertEquals(post.last()?.text, 'We meet at seven.')
  let [second] = await send('Bring a dish.', markOf(prose(shown)))
  assertEquals(comp(second, 'doc').body, 'Bring a dish.')
  assertEquals(post.last()?.text, 'Bring a dish.')
})

test('who is asking supplies the from address, and its absence is loud', async () => {
  let { g, post } = await club()
  await did(g, 'mail_send', {
    to: 'nina@elsewhere.example',
    subject: 'Hello',
    body: 'Hi.',
  }, { by: 'desk' })
  assertEquals(post.last()?.from, 'hello@books.example')
  await assertRejects(
    () =>
      ask(g, 'mail_send', {
        to: 'nina@elsewhere.example',
        subject: 'Hello',
        body: 'Hi.',
      }, { by: 'ana' }),
    Error,
    'a letter needs a from address',
  )
})

// The club's own desk asks; one project has an address of its own, and one
// has none.
let shelf = (await club()).g
await shelf.apply([
  { entity: { eid: 'reading' }, email: { address: 'reading@books.example' } },
  { entity: { eid: 'loose' }, doc: { title: 'No address' } },
])
let sentFrom = async (args: Record<string, unknown>) => {
  let letter = (await ask(shelf, 'mail_send', {
    to: 'nina@elsewhere.example',
    subject: 'Hello',
    body: 'Hi.',
    ...args,
  }, { by: 'desk' })).find((b) => b.deliver)
  return comp(letter, 'mail').from
}

test('a letter goes out from the address of what it is about, else from whoever asks', async () => {
  equal(
    await Promise.all([
      sentFrom({ about: 'reading' }),
      sentFrom({ about: 'loose' }),
      sentFrom({ about: 'reading', from: 'hello@books.example' }),
    ]),
    ['reading@books.example', 'hello@books.example', 'hello@books.example'],
  )
})

let reusedAddress = await club()
test('a letter to somebody already in the book reuses their row', async () => {
  let written = await did(reusedAddress.g, 'mail_send', {
    to: 'hello@books.example',
    subject: 'Note to self',
    body: '.',
    from: 'hello@books.example',
  })
  let letter = written.find((b) => b.deliver)
  assertEquals(comp(letter, 'deliver').to, 'desk')
  assertEquals(comp(letter, 'doc').title, 'Note to self')
})

test('Re: piles no higher than one', () => {
  assertEquals(reSubject('Potluck'), 'Re: Potluck')
  assertEquals(reSubject('Re: re: Fwd: Potluck'), 'Re: Potluck')
})

// ---- the check ----

let checkup = async (
  g: Graph,
  options: Options = {},
  host?: Pick<Host, 'senders'>,
) => {
  let [said] = await ask(g, 'mail_check', {}, null, options, host)
  return {
    body: String(comp(said, 'content').body),
    level: comp(said, 'finding').level,
    source: comp(said, 'output').source,
  }
}

let posted = async (mail: Record<string, unknown>) => {
  let { g } = clubhouse()
  await g.apply([{ entity: { eid: 'e1' }, mail, doc: { title: 'hello' } }])
  return g
}

test('a letter that arrived with a sender is nothing to report', async () => {
  let said = await checkup(
    await posted({ from: 'ana@books.example', message_id: '<a@x>' }),
  )
  assertEquals(said.level, undefined)
  assert(said.body.endsWith('— nothing to report'), said.body)
  assertEquals(said.source, call)
})

test('a letter that arrived with no sender is a fail', async () => {
  let said = await checkup(await posted({ message_id: '<a@x>' }))
  assertEquals(said.level, 'fail')
  assert(said.body.includes('arrived with no sender'), said.body)
})

test('a letter nobody received is not the check’s business', async () => {
  // No Message-ID: composed here, and ./send.ts is what refuses it a sender.
  let said = await checkup(await posted({ to: 'ana@books.example' }))
  assertEquals(said.level, undefined)
})

test('a sender this host cannot build is what the check says out loud', async () => {
  // Missing config never stops the boot (./effects.ts), so the check is where
  // a graph whose letters are going nowhere finds out.
  let said = await checkup(
    await posted({ to: 'ana@books.example' }),
    { sender: { via: 'unarmed' } },
    {
      senders: {
        unarmed: {
          send: () => Promise.reject(new Error('sent before it was armed')),
          waiting: () => 'waiting for credentials',
        },
      },
    },
  )
  assertEquals(said.level, 'warn')
  assert(said.body.includes('waiting for credentials'), said.body)
  // one that can be built is nothing to report
  let fine = await checkup(await posted({ to: 'ana@books.example' }), {
    sender: { via: 'stash' },
  })
  assertEquals(fine.level, undefined)
})

let namedCheck = await posted({
  from: 'ana@books.example',
  message_id: '<a@x>',
})
test('mail check recognizes senders lent by the host', async () => {
  let sends = 0
  let host = {
    senders: {
      platform: {
        send: () => {
          sends++
          return Promise.resolve({})
        },
      },
    },
  }
  let options = { sender: { via: 'platform' } }
  assertEquals((await checkup(namedCheck, options)).level, 'warn')
  assertEquals((await checkup(namedCheck, options, host)).level, undefined)
  assertEquals(sends, 0)
})
