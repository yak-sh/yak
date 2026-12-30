import { line } from '@yaks/query'
import { test } from '@yaks/testing'
import { assert, assertEquals, assertRejects } from '@std/assert'
import type { Bundle, Comp, Graph } from '@yaks/graph'
import { effects } from '@yaks/effects'
import { club, clubhouse, committed, noon } from './testing.ts'
import { message, sending } from './send.ts'
import { deliveryProgress, withdraw } from './delivery.ts'
import { DELIVER, MAIL } from './comp.ts'
import { type Mailbox, mailbox } from './plugin.ts'
import { arrived } from './arrive.ts'
import { stash } from './stash.ts'
import { AwaitingSender, Undeliverable, Unsent } from '@yaks/host/senders'

let ana = 'p-ana'
let letter = 'e-potluck'

// A club with one member who has an address on file.
let seeded = async (refuse?: string) => {
  let rig = clubhouse({ refuse })
  await rig.g.apply([{
    entity: { eid: ana },
    person: { name: 'Ana' },
    email: { address: 'ana@books.example' },
  }])
  return rig
}

let comp = (b: Bundle | undefined, name: string) =>
  b?.[name] as Comp | undefined

let read = async (g: Pick<Graph, 'read'>, eid: string) =>
  (await g.read(line`.entity.eid=${eid}`))[0]

// The club's people and a letter, asking to go as `ask` says, at the sending
// handler's boundary: the rows committed, and the handler the mail plugin
// gives the club's registry, rigged with `rig`. Each `go()` is one try at the
// letter, as the pool makes them.
let posting = (
  rig: Omit<Mailbox, 'effects'>,
  ask: Record<string, Comp> = { [DELIVER]: { to: ana } },
  more: Bundle[] = [],
) => {
  let { tx, write } = committed([...more, {
    entity: { eid: ana },
    email: { address: 'ana@books.example' },
  }, {
    entity: { eid: 'p-bo' },
    email: { address: 'bo@elsewhere.com' },
  }, {
    entity: { eid: letter },
    doc: { title: 'hi', body: 'hi' },
    mail: { from: 'hello@books.example' },
    ...ask,
  }])
  let fx = effects(club)
  mailbox({ now: noon, ...rig, effects: fx })
  let run = fx.slots().find((s) => s.id == 'mail_post')!.run!
  let event = { kind: 'created' as const, entity: { eid: letter }, name: MAIL }
  return {
    go: async () => void await run(event, tx, write),
    row: async () => (await tx.get([letter]))[0],
  }
}

// A settled letter, prepared once for readers of its envelope and outcome.
let sentClub = await seeded()
await sentClub.g.apply([{
  entity: { eid: letter },
  doc: {
    title: 'Potluck Friday',
    body: 'Bring a dish. [Sign up](https://books.example/p)',
  },
  mail: { from: 'hello@books.example' },
  deliver: { to: ana },
}])
test('a letter that asks to go, goes — and says so', async () => {
  let { g, post } = sentClub
  assertEquals(post.sent.length, 1)
  assertEquals(post.last()?.to, 'ana@books.example')
  assertEquals(post.last()?.subject, 'Potluck Friday')
  assertEquals(
    post.last()?.text,
    'Bring a dish. Sign up (https://books.example/p)',
  )
  assert(post.last()?.html.includes('<a href="https://books.example/p">'))
  let sent = await read(g, letter)
  assertEquals(comp(sent, 'delivered'), { at: '2026-09-05T12:00:00.000Z' })
  // the envelope, denormalized onto the letter, with the Message-ID it left
  // with: what a reply to it threads on
  assertEquals(comp(sent, 'mail')?.to, 'ana@books.example')
  assertEquals(comp(sent, 'mail')?.message_id, 'stash-1')
  assertEquals(comp(sent, 'bounced'), undefined)
})

test('a letter with no ask is kept, not sent', async () => {
  let post = stash()
  let { go, row } = posting({ sender: post }, {})
  await go()
  assertEquals(post.sent.length, 0)
  assertEquals(comp(await row(), 'delivered'), undefined)
})

test('withdrawing a send before the claim leaves the letter unsent', async () => {
  let post = stash()
  let entity = { eid: letter }
  let { tx, write } = committed([{
    entity,
    mail: { from: 'hello@books.example' },
    deliver: { to: ana },
  }, { entity: { eid: ana }, email: { address: 'ana@books.example' } }])
  await sending({ sender: post })(
    { kind: 'created', name: MAIL, entity },
    tx,
    async (patches) => {
      await write([{ entity, deliver: null }])
      return await write(patches)
    },
  )
  assertEquals(post.sent, [])
  assertEquals((await tx.get([letter]))[0].deliver, undefined)
})

let unaddressedClub = await seeded()
await unaddressedClub.g.apply([{
  entity: { eid: 'p-bo' },
  person: { name: 'Bo' },
}])
await unaddressedClub.g.apply([{
  entity: { eid: letter },
  doc: { title: 'hi', body: 'hi' },
  mail: { from: 'hello@books.example' },
  deliver: { to: 'p-bo' },
}])
test('a recipient with no address bounces, and says whose fault it is', async () => {
  let { g, post } = unaddressedClub
  assertEquals(post.sent.length, 0)
  assertEquals(comp(await read(g, letter), 'bounced'), {
    at: '2026-09-05T12:00:00.000Z',
    reason: 'no address on file for p-bo',
  })
})

test('a letter with no sender bounces before the transport is troubled', async () => {
  let { g, post } = await seeded()
  await g.apply([{
    entity: { eid: letter },
    doc: { title: 'hi', body: 'hi' },
    mail: {},
    deliver: { to: ana },
  }])
  assertEquals(post.sent.length, 0)
  assertEquals(
    comp(await read(g, letter), 'bounced')?.reason,
    'the letter has no from address',
  )
})

let refusedClub = await seeded('no route to host')
await refusedClub.g.apply([{
  entity: { eid: letter },
  doc: { title: 'hi', body: 'hi' },
  mail: { from: 'hello@books.example' },
  deliver: { to: ana },
}])
test('a transport that refuses writes a plain reason, never its own words', async () => {
  let { g } = refusedClub
  assertEquals(
    comp(await read(g, letter), 'bounced')?.reason,
    'The letter did not leave: the mail service did not accept it.',
  )
})

test("a transport's own words on a letter that did not leave are thrown for the log only", async () => {
  let { go, row } = posting({
    sender: { send: () => Promise.reject(new Error('no route to host')) },
  })
  await assertRejects(go, Error, 'no route to host')
  let bounced = comp(await row(), 'bounced')
  assertEquals(
    bounced?.reason,
    'The letter did not leave: the mail service did not accept it.',
  )
  assert(!JSON.stringify(bounced).includes('no route'))
})

// A refusal of an address on the letter bounces it, and the run, its whole
// outcome written, ends without failing: nothing reports a failure.
test('a refused recipient bounces the letter without failing the run, in plain words', async () => {
  let reason = "The address didn't accept the letter."
  let { go, row } = posting({
    sender: { send: () => Promise.reject(new Undeliverable(reason)) },
  })
  await go()
  assertEquals(comp(await row(), 'bounced'), {
    at: noon(),
    reason,
    refused: true,
  })
})

test("the provider's words on a refused letter go to the log, never to the letter", async () => {
  let logged: unknown[] = []
  let { go, row } = posting({
    sender: {
      send: () =>
        Promise.reject(
          new Undeliverable(
            "The address didn't accept the letter.",
            'The mail service refused the recipient (HTTP 422): ana@books.example',
          ),
        ),
    },
    report: (error) => void logged.push(error),
  })
  await go()
  let bounced = comp(await row(), 'bounced')
  assertEquals(bounced?.reason, "The address didn't accept the letter.")
  assert(!JSON.stringify(bounced).includes('mail service'))
  assertEquals(
    logged.map((e) => (e as Error).message),
    ['The mail service refused the recipient (HTTP 422): ana@books.example'],
  )
})

test('a log that fails is thrown after the outcome is written, so the reporter hears it', async () => {
  let { go, row } = posting({
    sender: {
      send: () =>
        Promise.reject(
          new Undeliverable(
            "The address didn't accept the letter.",
            'the provider refused the recipient',
          ),
        ),
    },
    report: () => Promise.reject(new Error('the log is down')),
  })
  await assertRejects(go, Error, 'the log is down')
  assertEquals(
    comp(await row(), 'bounced')?.reason,
    "The address didn't accept the letter.",
  )
})

// A letter whose transport drops the first `drops` sends before they leave: a
// try that never left fails, so the pool hands the letter over again.
let dropping = (drops: number) => {
  let post = stash()
  return {
    post,
    ...posting({
      sender: {
        send: (m) =>
          drops-- > 0
            ? Promise.reject(new Unsent('not sent: tls handshake eof', 0))
            : post.send(m),
      },
    }),
  }
}

test('a letter that never left goes on the next try, not bounced', async () => {
  let { post, go, row } = dropping(1)
  await assertRejects(go, Unsent)
  await go()
  let sent = await row()
  assertEquals(post.sent.length, 1)
  assertEquals(comp(sent, 'delivered')?.at, '2026-09-05T12:00:00.000Z')
  assertEquals(comp(sent, 'bounced'), undefined)
  assertEquals(comp(sent, 'deliver')?.waiting ?? null, null)
})

test('a letter that never leaves waits, owed, for retry', async () => {
  let { post, go, row } = dropping(Infinity)
  await assertRejects(go, Unsent)
  let kept = await row()
  assertEquals(post.sent.length, 0)
  assertEquals(comp(kept, 'bounced'), undefined)
  assertEquals(comp(kept, 'deliver')?.tried ?? null, null)
  assertEquals(comp(kept, 'deliver')?.waiting, 'not sent: tls handshake eof')
})

test('a reply threads on what the answered letter went out as', async () => {
  let { g, post } = await seeded()
  await g.apply([{
    entity: { eid: letter },
    doc: { title: 'hi', body: 'hi' },
    mail: { from: 'hello@books.example' },
    deliver: { to: ana },
  }])
  await g.apply([{
    entity: { eid: 'e-reply' },
    doc: { title: 'Re: hi', body: 'again' },
    mail: { from: 'hello@books.example', reply_to: letter },
    deliver: { to: ana },
  }])
  assertEquals(post.last()?.replyTo, 'stash-1')
})

test('a letter that names where answers go leaves with that Reply-To', async () => {
  let { g, post } = await seeded()
  await g.apply([{
    entity: { eid: letter },
    doc: { title: 'hi', body: 'hi' },
    mail: { from: 'hello@books.example', reply_address: 'kim@example.org' },
    deliver: { to: ana },
  }])
  assertEquals(post.last()?.replyAddress, 'kim@example.org')
})

let threadedClub = await seeded()
await threadedClub.g.apply([{
  entity: { eid: letter },
  doc: { title: 'hi', body: 'hi' },
  mail: { from: 'hello@books.example' },
  deliver: { to: ana },
}])
test('an answer to a letter we sent threads onto it', async () => {
  let { g } = threadedClub
  let head: Record<string, string> = {
    'message-id': '<a2@x.example>',
    'in-reply-to': '<stash-1>',
  }
  let [answer] = await arrived({ graph: g })({
    from: 'ana@books.example',
    to: 'hello@books.example',
    headers: { get: (n) => head[n.toLowerCase()] ?? null },
  })
  assertEquals(comp(answer, 'mail')?.reply_to, letter)
})

// What the mail plugin makes of a batch before the graph takes it.
test('the address is canonical however it was written', async () => {
  let { normalize } = mailbox({ domain: 'books.example' }).hooks!
  let [cy] = await normalize!([{
    entity: { eid: 'p-cy' },
    person: { name: 'Cy' },
    email: { address: 'Cy_Rus@Books.Example' },
  }], committed([]).tx)
  assertEquals(comp(cy, 'email')?.address, 'cyrus@books.example')
})

test('a letter that names whom it is from leaves with that name', async () => {
  let { g, post } = await seeded()
  await g.apply([{
    entity: { eid: letter },
    doc: { title: 'hi', body: 'hi' },
    mail: { from: 'hello@books.example', name: 'The Book Club' },
    deliver: { to: ana },
  }])
  assertEquals(post.last()?.name, 'The Book Club')
})

test('message: the composition, without a transport anywhere', () => {
  assertEquals(
    message(
      {
        entity: { eid: 'e-1' },
        doc: { title: 'S', body: '**b**' },
        mail: { from: 'a@x.example' },
      },
      'b@y.example',
    ),
    {
      from: 'a@x.example',
      to: 'b@y.example',
      subject: 'S',
      text: 'b',
      html: '<p><strong>b</strong></p>',
    },
  )
})

test('message: a drawn letter leaves with its own HTML and one-click unsubscribe', () => {
  let m = message(
    {
      entity: { eid: 'e-1' },
      doc: { title: 'S', body: '**b**' },
      mail: {
        from: 'a@x.example',
        html: '<table><tr><td>b</td></tr></table>',
        unsubscribe: 'https://x.example/unsubscribe?t=1',
      },
    },
    'b@y.example',
  )
  assertEquals(
    [m.text, m.html, m.unsubscribe],
    [
      'b',
      '<table><tr><td>b</td></tr></table>',
      'https://x.example/unsubscribe?t=1',
    ],
  )
})

// A stored body holds the eid of each entity it names (@yaks/graph `Prose`).
let plan = '711bade7-5f16-468f-a176-0db6c616ff65'
let lost = '0e513227-de00-4000-8000-000000000009'
let naming = async (mentions?: string) => {
  let post = stash()
  let { go } = posting({ sender: post, mentions }, {
    [DELIVER]: { to: ana },
    doc: { title: 'hi', body: `See ${plan}, [the plan](${plan}) and ${lost}.` },
  }, [{ entity: { eid: plan, num: 453, prefix: 'T' }, person: { name: 'P' } }])
  await go()
  return post.last()!
}

test('a letter names each entity it holds by its id, linked to its page', async () => {
  let { text, html } = await naming('https://tasks.yak.sh/{id}')
  let at = 'https://tasks.yak.sh/T-453'
  assertEquals(
    text,
    `See T-453 (${at}), the plan (${at}) and ${lost}.`,
  )
  assertEquals(
    html,
    `<p>See <a href="${at}">T-453</a>, <a href="${at}">the plan</a> and ${lost}.</p>`,
  )
})

test('with nowhere to open it, an entity a letter names is its id alone', async () => {
  let { text, html } = await naming()
  assertEquals(text, `See T-453, the plan and ${lost}.`)
  assertEquals(html, `<p>See T-453, the plan and ${lost}.</p>`)
})

test('a letter says each part its body shows in the words its host draws', async () => {
  let body = 'Here it is:\n\n```show\nT-453\n```\n\nDone.'
  let sent = async (parts?: Mailbox['parts']) => {
    let post = stash()
    let { go } = posting({ sender: post, parts }, {
      [DELIVER]: { to: ana },
      doc: { title: 'hi', body },
    })
    await go()
    return post.last()!.text
  }
  assertEquals(
    await sent(() => (_info, id) => `**${id}** is open`),
    'Here it is:\n\nT-453 is open\n\nDone.',
  )
  assertEquals(await sent(), 'Here it is:\n\nDone.')
})

// Local delivery: the domain is the graph's own namespace, so a letter to it
// has arrived by being written.
let inhouse = async (to: string) => {
  let post = stash()
  let { go, row } = posting({ sender: post, local: 'books.example' }, {
    [DELIVER]: { to },
  })
  await go()
  return { post, sent: await row() }
}

test('a letter to an address the graph owns never reaches the transport', async () => {
  let { post, sent } = await inhouse(ana)
  assertEquals(post.sent.length, 0)
  assertEquals(comp(sent, 'delivered'), { at: noon() })
  // The envelope is still denormalized: where it went is data, not a lookup.
  assertEquals(comp(sent, 'mail')?.to, 'ana@books.example')
})

test('a letter out of the house still rides the transport', async () => {
  let { post, sent } = await inhouse('p-bo')
  assertEquals(post.last()?.to, 'bo@elsewhere.com')
  assertEquals(comp(sent, 'mail')?.message_id, 'stash-1')
})

test('automatic retries can stop without turning a held email into a bounce or losing its draft', async () => {
  let entity = { eid: letter }
  let row = {
    entity,
    doc: { body: 'Keep me' },
    mail: { from: 'hi@x.example' },
    deliver: { to: ana },
  }
  let { tx, write } = committed([row, {
    entity: { eid: ana },
    email: { address: 'ana@books.example' },
  }])
  let event = { kind: 'created' as const, name: MAIL, entity }
  let sender = { send: () => Promise.reject(new Unsent('diagnostic')) }
  let run = async (last: boolean) => {
    await assertRejects(
      async () =>
        await sending({ sender })(event, tx, write, {
          last: () => last,
          progressed: () => Promise.resolve(),
        }),
      Unsent,
    )
    return (await tx.get([letter]))[0]
  }
  let waiting = deliveryProgress(await run(false), 'Gmail')
  assertEquals(waiting.state, 'waiting')
  assert(!waiting.message.includes('diagnostic'))
  let failed = await run(true)
  assertEquals(deliveryProgress(failed, 'Gmail').state, 'failed')
  await write([withdraw({ ...failed, deliver: { to: { eid: ana } } })!])
  let post = stash()
  await sending({ sender: post })(event, tx, write)
  let [draft] = await tx.get([letter])
  assertEquals(deliveryProgress(draft, 'Gmail').state, 'done')
  assertEquals([post.sent, draft.doc], [[], row.doc])
})

test('a lost receipt write retries without handing over twice, and an old Unsend loses to the claim', async () => {
  let entity = { eid: letter }
  let row = {
    entity,
    doc: { body: '**Keep this**' },
    mail: { from: 'hi@x.example', plain: true },
    deliver: { to: ana },
  }
  let { tx, write } = committed([row, {
    entity: { eid: ana },
    email: { address: 'ana@books.example' },
  }])
  let post = stash()
  let lost = false
  let send = sending({ sender: post })
  await send({ kind: 'created', name: MAIL, entity }, tx, (rows) => {
    if (rows[0].delivered && !lost) {
      lost = true
      throw new Error('store unavailable')
    }
    return write(rows)
  }, {
    last: () => false,
    progressed: () => Promise.resolve(),
    retry: async (body) => await body().catch(() => body()),
  })
  await assertRejects(() => write([withdraw(row)!]))
  assertEquals(post.sent.map((m) => m.text), ['**Keep this**'])
  assert((await tx.get([letter]))[0].delivered)
})

test('a letter with a time to go waits for it, then goes once', async () => {
  let entity = { eid: letter }
  let { tx, write } = committed([{
    entity,
    doc: { body: 'Remember me' },
    mail: { from: 'hello@example.org' },
    deliver: { to: ana, at: '2026-12-24T13:00:00Z' },
  }, { entity: { eid: ana }, email: { address: 'ana@example.org' } }])
  let now = '2026-12-24T12:00:00Z', delays: number[] = []
  let post = stash()
  let run = () =>
    sending({ sender: post, now: () => now })(
      { kind: 'created' as const, name: MAIL, entity },
      tx,
      write,
      {
        last: () => false,
        progressed: () => Promise.resolve(),
        defer: (ms) => (delays.push(ms), Promise.resolve()),
      },
    )
  await run()
  assertEquals([delays, post.sent.length], [[3_600_000], 0])
  now = '2026-12-24T13:00:00Z'
  await run()
  await run()
  assertEquals([delays.length, post.sent.length], [1, 1])
})

test('a missing connection defers even on the last attempt and sends once after reconnect', async () => {
  let entity = { eid: letter }
  let row = {
    entity,
    doc: { body: 'Remember me' },
    mail: { from: 'hello@example.org' },
    deliver: { to: ana },
  }
  let { tx, write } = committed([row, {
    entity: { eid: ana },
    email: { address: 'ana@example.org' },
  }])
  let event = { kind: 'created' as const, name: MAIL, entity }
  let sender = {
    send: () =>
      Promise.reject(new AwaitingSender('Reconnect the account', 5000)),
  }
  let delay
  await sending({ sender })(event, tx, write, {
    last: () => true,
    progressed: () => Promise.resolve(),
    defer: (ms) => {
      delay = ms
      return Promise.resolve()
    },
  })
  assertEquals(delay, 5000)
  assertEquals(
    deliveryProgress((await tx.get([letter]))[0], 'Gmail').state,
    'waiting',
  )
  let post = stash()
  let deliver = sending({ sender: post })
  await deliver(event, tx, write)
  await deliver(event, tx, write)
  assertEquals(post.sent.length, 1)
})

test('a letter whose arrival is told later is accepted, not delivered', async () => {
  let post = stash()
  let sender = {
    send: async (m: Parameters<typeof post.send>[0]) => {
      await post.send(m)
      return { pending: true }
    },
  }
  let { go, row } = posting({ sender, now: noon }, { deliver: { to: ana } })
  await go()
  await go()
  let sent = await row()
  assertEquals(comp(sent, 'delivered'), undefined)
  assertEquals(comp(sent, 'deliver')?.accepted, noon())
  assertEquals(post.sent.length, 1)
})
