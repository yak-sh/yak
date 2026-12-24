import { test } from '@yaks/testing'
import { assertEquals } from '@std/assert'
import type { Bundle } from '@yaks/graph'
import { graph } from '@yaks/graph'
import { effects as registry } from '@yaks/effects'
import { ram } from '@yaks/ram'
import { loadVocab } from '@yaks/vocab'
import { docDoc, docs } from '@yaks/doc'
import { mailDoc } from '@yaks/mail'
import { Undeliverable, Unsure } from '@yaks/host/senders'
import {
  arrivalEid,
  confirmation,
  consentEid,
  Denied,
  kept,
  phoneDoc,
  type Sender,
  stash,
} from './mod.ts'
import { effects } from './effects.ts'
import { LOOK, sending } from './send.ts'
import { lent, routes } from './plugin.ts'
import { runs } from './tools.ts'
import { markOf } from '@yaks/mail/sent'
import { withdraw } from '@yaks/mail/delivery'
import type { Heard, Provider } from './provider.ts'

let ana = '0b1c2d3e-0000-4000-8000-000000000001'
let ANA = '+12695550142'
let OURS = '+12695550100'

// A graph that keeps texts and sends them through `sender`.
let rig = (sender?: Sender) => {
  let vocab = loadVocab([docDoc, mailDoc, phoneDoc])
  let fx = registry(vocab, { write: (b) => g.apply(b, { trusted: true }) })
  let g = graph({ storage: ram(vocab), vocab, plugins: [fx, docs()] })
  fx.handle(sender ? { text_post: sending({ sender }) } : effects())
  return g
}
// One row, its components read as plain records.
let one = async (g: ReturnType<typeof rig>, eid: string) =>
  (await g.get([eid]))[0] as
    | Record<string, Record<string, unknown> | undefined>
    | undefined
let number = { entity: { eid: ana }, phone: { number: ANA } }
let agreed = {
  entity: { eid: consentEid(ana) },
  sms_consent: { person: ana, consent: 'Text me.', at: '2026-11-04T00:00:00Z' },
}
// Ana's number, and her agreement to be texted at it.
let person = [number, agreed]
let outbound = (eid: string): Bundle => ({
  entity: { eid },
  doc: { body: 'Your agenda is posted.' },
  text: {},
  deliver: { to: ana },
})

test('a text asking to go is sent to the number on its recipient and marked delivered', async () => {
  let texts = stash()
  let g = rig(texts)
  let eid = crypto.randomUUID()
  await g.apply([...person, outbound(eid)])
  let row = (await one(g, eid))!
  assertEquals(texts.sent, [{ to: ANA, text: 'Your agenda is posted.' }])
  assertEquals(row.text?.message_id, 'stash-1')
  assertEquals(!!row.delivered, true)
})

test('a text the carrier blocks, or that can never go, is bounced with its reason and fails nothing', async () => {
  for (
    let sender of [
      stash({ block: 'Not registered yet.' }),
      { send: () => Promise.reject(new Undeliverable('Not registered yet.')) },
    ]
  ) {
    let g = rig(sender)
    let eid = crypto.randomUUID()
    await g.apply([...person, outbound(eid)])
    assertEquals((await one(g, eid))?.bounced?.reason, 'Not registered yet.')
  }
})

test('an unexpected transport failure keeps diagnostics out of the text’s outcome', async () => {
  let g = rig({
    send: () => Promise.reject(new Error('the sender fell over')),
  })
  let eid = crypto.randomUUID()
  try {
    await g.apply([...person, outbound(eid)])
  } catch { /* the sender's fault is thrown on, to the host's reporter */ }
  let reason = String((await one(g, eid))?.bounced?.reason)
  assertEquals(reason.includes('couldn’t confirm delivery'), true)
  assertEquals(reason.includes('the sender fell over'), false)
})

// A text whose sender times out, run by hand: `listed` is what the provider
// lists as sent, `at` the clock, and each run says whether it came back
// later.
let unsure = async () => {
  let at = Date.parse('2026-12-15T00:00:00Z')
  let handed = 0
  let listed: { id: string } | null = null
  let sender: Sender = {
    send: () => (handed++, Promise.reject(new Unsure('did not answer'))),
    went: (t, since) =>
      Promise.resolve(t.to == ANA && Date.parse(since) <= at ? listed : null),
  }
  let vocab = loadVocab([docDoc, mailDoc, phoneDoc])
  let g = graph({ storage: ram(vocab), vocab, plugins: [docs()] })
  let eid = crypto.randomUUID()
  await g.apply([...person, outbound(eid)])
  let post = sending({ sender, now: () => new Date(at).toISOString() })
  let run = async () => {
    let later = false
    let attempt = {
      last: () => false,
      progressed: () => Promise.resolve(),
      defer: () => (later = true, Promise.resolve()),
    }
    await post(
      { entity: { eid } } as never,
      g as never,
      (b) => g.apply(b, { trusted: true }),
      attempt,
    )
    return later
  }
  return {
    run,
    row: () => one(g, eid),
    handed: () => handed,
    list: (id: string) => void (listed = { id }),
    pass: (ms: number) => void (at += ms),
  }
}

// A text to go two days on, run by hand at a clock the test moves; each run
// answers how long it was put off, or nothing.
let held = async () => {
  let at = Date.parse('2026-12-24T12:00:00Z')
  let vocab = loadVocab([docDoc, mailDoc, phoneDoc])
  let g = graph({ storage: ram(vocab), vocab, plugins: [docs()] })
  let eid = crypto.randomUUID()
  let texts = stash()
  await g.apply([...person, {
    ...outbound(eid),
    deliver: { to: ana, at: new Date(at + 2 * 86_400_000).toISOString() },
  }])
  let post = sending({ sender: texts, now: () => new Date(at).toISOString() })
  let run = async () => {
    let wait: number | undefined
    await post(
      { entity: { eid } } as never,
      g as never,
      (b) => g.apply(b, { trusted: true }),
      {
        last: () => false,
        progressed: () => Promise.resolve(),
        defer: (ms) => (wait = ms, Promise.resolve()),
      },
    )
    return wait
  }
  return { g, eid, texts, run, pass: (ms: number) => void (at += ms) }
}
let waits = await held(), leaves = await held(), dropped = await held()

test('a text with a time to go waits for it, a day at most at once, then goes once', async () => {
  let { g, eid, texts, run, pass } = waits
  assertEquals(await run(), 86_400_000)
  pass(86_400_000 + 3_600_000)
  assertEquals(await run(), 82_800_000)
  assertEquals([texts.sent.length, (await one(g, eid))?.deliver?.tried], [
    0,
    undefined,
  ])
  pass(82_800_000)
  assertEquals(await run(), undefined)
  await run()
  assertEquals(texts.sent.length, 1)
})

test('someone who opts out while a text waits for its time is not texted', async () => {
  let { g, eid, texts, run, pass } = leaves
  await run()
  await g.apply([{ entity: { eid: consentEid(ana) }, sms_consent: null }], {
    trusted: true,
  })
  pass(2 * 86_400_000)
  await run()
  assertEquals(texts.sent, [])
  assertEquals(
    (await one(g, eid))?.bounced?.reason,
    'This number has not agreed to texts.',
  )
})

test('a text withdrawn while it waits for its time never goes', async () => {
  let { g, eid, texts, run, pass } = dropped
  await g.apply([withdraw((await g.get([eid]))[0])!])
  pass(2 * 86_400_000)
  await run()
  assertEquals(texts.sent, [])
})

test('a text its sender is unsure of is looked for until listed, then delivered, and never handed over again', async () => {
  let text = await unsure()
  assertEquals(await text.run(), true)
  assertEquals(!!(await text.row())?.deliver?.unsure, true)
  text.pass(60_000)
  assertEquals(await text.run(), true)
  text.list('9002')
  assertEquals(await text.run(), false)
  let row = (await text.row())!
  assertEquals([row.text?.message_id, !!row.delivered], ['9002', true])
  assertEquals(text.handed(), 1)
})

test('a text its sender is unsure of and never lists is bounced as our fault after a while, not sent again', async () => {
  let text = await unsure()
  await text.run()
  text.pass(LOOK)
  let failed = await text.run().then(() => null, (e: Error) => e.message)
  assertEquals(failed?.includes('never listed it as sent'), true)
  let reason = String((await text.row())?.bounced?.reason)
  assertEquals(reason.includes('fault on our side'), true)
  assertEquals(text.handed(), 1)
})

// A worker's `write` is only collected until its answer; `land` is written now.
test('a text cut off after its handover is not handed over again', async () => {
  let vocab = loadVocab([docDoc, mailDoc, phoneDoc])
  let g = graph({ storage: ram(vocab), vocab, plugins: [docs()] })
  let eid = crypto.randomUUID()
  let texts = stash()
  await g.apply([...person, outbound(eid)])
  let post = sending({ sender: texts })
  let cutOff = () =>
    post({ entity: { eid } } as never, g as never, (b) => b, {
      land: async (b: Bundle[]) => await g.apply(b, { trusted: true }),
      last: () => false,
      progressed: () => Promise.resolve(),
    })
  await cutOff()
  assertEquals(!!(await one(g, eid))?.deliver?.tried, true)
  await cutOff()
  assertEquals(texts.sent.length, 1)
})

test('a text to someone who has not agreed is bounced and never handed over', async () => {
  let texts = stash()
  let g = rig(texts)
  let eid = crypto.randomUUID()
  await g.apply([number, outbound(eid)])
  assertEquals(texts.sent, [])
  assertEquals(
    (await one(g, eid))?.bounced?.reason,
    'This number has not agreed to texts.',
  )
})

test('a text addressed to an exact number is not redirected if the holder changed it', async () => {
  let texts = stash()
  let g = rig(texts)
  let eid = crypto.randomUUID()
  await g.apply([...person, { ...outbound(eid), text: { to: OURS } }])
  assertEquals(texts.sent, [])
  assertEquals(
    (await one(g, eid))?.bounced?.reason,
    'The recipient no longer has this number on file.',
  )
})

test("a host's texter is used by name, and the number it chose is kept", async () => {
  let sent: unknown[] = []
  let texter: Sender = {
    send: (t) => (sent.push(t), Promise.resolve({ id: 'h-1', from: OURS })),
  }
  let vocab = loadVocab([docDoc, mailDoc, phoneDoc])
  let fx = registry(vocab, { write: (b) => g.apply(b, { trusted: true }) })
  let g = graph({ storage: ram(vocab), vocab, plugins: [fx, docs()] })
  fx.handle(
    effects({ texters: { worker: texter } }, { sender: { via: 'worker' } }),
  )
  let eid = crypto.randomUUID()
  await g.apply([...person, outbound(eid)])
  assertEquals(sent, [{ to: ANA, text: 'Your agenda is posted.' }])
  assertEquals((await one(g, eid))?.text, {
    to: ANA,
    from: OURS,
    message_id: 'h-1',
  })
})

test('a text with no sender configured waits with the reason', async () => {
  let g = rig()
  let eid = crypto.randomUUID()
  await Promise.resolve(g.apply([...person, outbound(eid)])).catch(() => {})
  assertEquals(
    (await one(g, eid))?.deliver?.waiting,
    'waiting for a configured sender',
  )
})

// A provider given as data: a shared secret in a header signs its webhooks,
// and its events are already the shape @yaks/phone reads.
let SECRET = 'webhook-secret'
let acme = (sent: unknown[] = []): Provider => ({
  needs: ['key'],
  scheme: { header: 'acme-secret', token: true },
  heard: (event) => event as Heard,
  sender: (o) => ({
    send: (t) => (sent.push(t), Promise.resolve({ id: `${o.key}-1` })),
  }),
})
let posted = (event: Heard, secret = SECRET) =>
  new Request('https://box.example/acme/webhook', {
    method: 'POST',
    headers: { 'acme-secret': secret },
    body: JSON.stringify(event),
  })
let received = (id: string, text: string): Heard => ({
  arrival: {
    id,
    from: ANA,
    to: OURS,
    text,
    at: '2026-11-04T00:00:00Z',
    rcs: false,
    media: [],
  },
})

test("a provider's lent texter waits for what it needs, then sends as its name", async () => {
  let sent: unknown[] = []
  let options: { key?: string } = {}
  let texter = lent('acme', acme(sent), options)
  assertEquals(
    texter.waiting?.(),
    'waiting for credentials: a acme sender needs key',
  )
  options.key = 'k'
  assertEquals(texter.waiting?.(), undefined)
  assertEquals(await texter.send({ to: ANA, text: 'Hi' }), {
    id: 'k-1',
    via: 'acme',
  })
  assertEquals(sent, [{ to: ANA, text: 'Hi' }])
})

test('the door keeps a signed text, takes STOP as the end of consent and START as it again, and refuses an unsigned one', async () => {
  let g = rig(stash())
  await g.apply(person)
  let [door] = routes('acme', acme())({ graph: g }, { door: { key: SECRET } })
  let unsigned = await door.handle(posted(received('m0', 'hi'), 'wrong'))
  let hi = await door.handle(posted(received('m1', 'Post the agenda')))
  await door.handle(posted(received('m2', 'STOP')))
  assertEquals([unsigned.status, hi.status], [400, 200])
  assertEquals(await one(g, arrivalEid('m0', 'acme')), undefined)
  let kept = await one(g, arrivalEid('m1', 'acme'))
  assertEquals([kept?.doc?.body, kept?.text?.from], ['Post the agenda', ANA])
  assertEquals((await g.read('.sms_consent')).length, 0)
  await door.handle(posted(received('m3', 'start')))
  assertEquals(
    (await one(g, consentEid(ana)))?.sms_consent?.consent,
    'start',
  )
  assertEquals((await one(g, ana))?.phone, { number: ANA })
})

test('a YES at the door opts in only a number that said STOP, and leaves other consent as it was given', async () => {
  let g = rig(stash())
  await g.apply(person)
  let [door] = routes('acme', acme())({ graph: g }, { door: { key: SECRET } })
  let say = async (id: string, text: string, at: string) => {
    let { arrival } = received(id, text)
    await door.handle(posted({ arrival: { ...arrival!, at } }))
    return (await one(g, consentEid(ana)))?.sms_consent
  }
  assertEquals(
    await say('m1', 'YES', '2026-11-05T00:00:00.000Z'),
    { ...agreed.sms_consent, at: '2026-11-04T00:00:00.000Z' },
  )
  assertEquals(await say('m2', 'STOP', '2026-11-06T00:00:00.000Z'), undefined)
  let back = { person: ana, consent: 'YES', at: '2026-11-07T00:00:00.000Z' }
  assertEquals(await say('m3', 'YES', back.at), back)
  assertEquals(await say('m3', 'YES', back.at), back)
  assertEquals(await say('m4', 'yes', '2026-11-08T00:00:00.000Z'), back)
})

test('a door is served only where the options name one', () => {
  assertEquals(routes('acme', acme())({ graph: rig() }, {}), [])
})

// A call of `text_send` as a writer makes it: shown what the person was sent
// (@yaks/mail/sent), it calls again with the mark, and its bundles land.
let once = (g: ReturnType<typeof rig>, args: Record<string, unknown>) =>
  Promise.resolve(
    runs().text_send({ entity: { eid: 'c' }, call: { args } }, g),
  ) as Promise<Bundle[]>
let shown = (b: Bundle[]) =>
  b.map((r) => (r.content as { body?: string } | undefined)?.body ?? '').join(
    '',
  )
let send = async (g: ReturnType<typeof rig>, args: Record<string, unknown>) => {
  let seen = markOf(shown(await once(g, args)))
  return await g.apply(await once(g, seen ? { ...args, seen } : args))
}

test('text_send first shows everything the person was sent, letters and texts, with their replies', async () => {
  let texts = stash()
  let g = rig(texts)
  await g.apply([
    ...person,
    { entity: { eid: ana }, email: { address: 'ana@x.example' } },
    {
      entity: { eid: '0b1c2d3e-0000-4000-8000-0000000000e1' },
      doc: { title: 'Your space', body: 'It is live.' },
      mail: { from: 'hello@yaks.example', at: '2026-12-12T17:00:00Z' },
      deliver: { to: ana },
    },
    {
      entity: { eid: '0b1c2d3e-0000-4000-8000-0000000000e2' },
      doc: { body: 'Thanks!' },
      text: { from: ANA, to: OURS, at: '2026-12-12T17:05:00Z' },
    },
  ], { trusted: true })
  let first = await once(g, { to: ana, body: 'Deployed.' })
  assertEquals(first.some((b) => b.text), false)
  let said = shown(first)
  assertEquals(
    [
      said.indexOf('It is live.') < said.indexOf('Thanks!'),
      said.endsWith('Deployed.'),
    ],
    [true, true],
  )
  await send(g, { to: ana, body: 'Deployed.' })
  assertEquals(texts.sent.map((t) => t.text), ['Deployed.'])
})

test('text_send texts someone who agreed, by id, number or name, and refuses anyone else', async () => {
  let texts = stash()
  let g = rig(texts)
  await g.apply(person)
  await send(g, { to: ana, body: 'Deployed.' })
  await send(g, { to: '(269) 555-0142', body: 'Live.' })
  await g.apply([{ entity: { eid: ana }, doc: { title: 'Ana' } }])
  await send(g, { to: 'Ana', body: 'Done.' })
  assertEquals(texts.sent.map((t) => t.text), ['Deployed.', 'Live.', 'Done.'])
  let refused = (args: Record<string, unknown>) =>
    send(g, args).then(() => '', (e: Error) => e.name)
  assertEquals(await refused({ to: '+12695550199', body: 'Hi' }), 'CallError')
  await g.apply([{ entity: { eid: consentEid(ana) }, sms_consent: null }])
  assertEquals(await refused({ to: ana, body: 'Hi' }), 'CallError')
  assertEquals(texts.sent.length, 3)
})

// A provider whose texts arrive by an unsigned callback, as voip.ms's do.
let called: Provider = {
  sender: () => ({ send: () => Promise.resolve({}) }),
  own: {
    fields: {},
    account: () => {
      throw new Error('no account here')
    },
    callback: 'id={ID}&from={FROM}&message={MESSAGE}',
    called: (q) =>
      Promise.resolve(
        q.get('id')
          ? {
            id: q.get('id')!,
            from: q.get('from')!,
            to: OURS,
            text: q.get('message') ?? '',
            at: '2026-11-04T00:00:00Z',
            rcs: false,
            media: [],
          }
          : null,
      ),
    said: { unopened: '', untexting: '' },
  },
}

test('a callback door keeps a text called with its key in the path, and refuses another key', async () => {
  let g = rig(stash())
  await g.apply(person)
  let [door] = routes('acme', called)({ graph: g }, { door: { key: 'k3y' } })
  let at = (key: string, id: string) =>
    door.handle(
      new Request(
        `https://box.example/acme/${key}?id=${id}&from=${
          encodeURIComponent(ANA)
        }&message=Tuesday`,
      ),
    )
  assertEquals([
    (await at('nope', 'm1')).status,
    (await at('k3y', 'm2')).status,
  ], [
    403,
    200,
  ])
  assertEquals(await one(g, arrivalEid('m1', 'acme')), undefined)
  assertEquals((await one(g, arrivalEid('m2', 'acme')))?.doc?.body, 'Tuesday')
})

test('a failed callback reports its route without recording the door key', async () => {
  let { handler } = await import('@yaks/api/routes')
  let g = rig(stash()), reports: Bundle[] = []
  let secret = 'private-callback-key'
  let h = handler({
    graph: g,
    who: () => null,
    routes: routes('acme', called)({
      graph: {
        ...g,
        apply: () => Promise.reject(new Error('disk failed')),
      },
    }, { door: { key: secret } }),
    report: (_error, context) => {
      reports.push(context.request)
    },
  })
  let reply = await h(
    new Request(
      `https://box.example/acme/${secret}?id=failed&from=${
        encodeURIComponent(ANA)
      }&message=Tuesday`,
    ),
  )
  assertEquals(reply.status, 500)
  assertEquals(reports.length, 1)
  assertEquals(
    (reports[0].request as { url: string }).url,
    'https://box.example/acme/*',
  )
  assertEquals(JSON.stringify(reports).includes(secret), false)
})

test('a text withdrawn just as the carrier becomes available stays a draft', async () => {
  let texts = stash()
  let vocab = loadVocab([docDoc, mailDoc, phoneDoc])
  let g = graph({ storage: ram(vocab), vocab, plugins: [docs()] })
  let row = outbound(crypto.randomUUID())
  await g.apply([...person, row])
  let event = { kind: 'created' as const, name: 'text', entity: row.entity }
  await sending({ sender: texts })(event, g.outside, async (rows) => {
    await g.apply([withdraw(row)!])
    return await g.apply(rows, { trusted: true })
  })
  await effects().text_post(
    event,
    g.outside,
    (b) => g.apply(b, { trusted: true }),
  )
  let held = await one(g, row.entity.eid)
  assertEquals(texts.sent, [])
  assertEquals(held?.doc, row.doc)
  assertEquals(held?.deliver?.waiting, undefined)
  assertEquals(!!held?.deliver?.withdrawn, true)
})

test('an incoming text stays incoming when no sender is configured', async () => {
  let g = rig()
  let entity = { eid: crypto.randomUUID() }
  await g.apply([{ entity, text: { from: ANA, to: OURS } }])
  assertEquals((await one(g, entity.eid))?.deliver, undefined)
})

test('a keyword acknowledgement survives an outage and only its original words can answer STOP', async () => {
  let provider = stash()
  let arrival = {
    from: ANA,
    to: OURS,
    id: 'stop',
    text: 'STOP',
    at: '2026-11-04T00:00:00Z',
    via: 'acme',
    media: [],
    rcs: false,
  }
  let rows = kept(arrival, [ana])
  let reply = confirmation(arrival, 'Unsubscribed.')
  let vocab = loadVocab([docDoc, mailDoc, phoneDoc])
  let g = graph({ storage: ram(vocab), vocab, plugins: [docs()] })
  await g.apply(person)
  await g.apply([...rows, reply], { trusted: true })
  assertEquals((await g.read('.sms_consent')).length, 0)
  let post = sending({ sender: provider })
  let event = { kind: 'created' as const, name: 'text', entity: reply.entity }
  let write = (b: Bundle[]) => g.apply(b, { trusted: true })
  await effects().text_post(event, g.outside, write, {
    last: () => false,
    defer: () => Promise.resolve(),
    progressed: () => Promise.resolve(),
  })
  assertEquals(!!(await one(g, reply.entity.eid))?.deliver?.waiting, true)
  let run = () => post(event, g.outside, write)
  await run()
  await run()
  assertEquals(provider.sent.map((t) => [t.from, t.to, t.text]), [[
    OURS,
    ANA,
    'Unsubscribed.',
  ]])
  let altered = confirmation(
    { ...arrival, id: 'another-stop' },
    'Unsubscribed.',
  )
  await g.apply([{ ...altered, doc: { body: 'A new offer' } }], {
    trusted: true,
  })
  await post(
    { ...event, entity: altered.entity },
    g.outside,
    write,
  )
  assertEquals(provider.sent.length, 1)
})

test('a refused setting bounces the text in plain words, and the provider’s words stay out of it', async () => {
  let g = rig({
    send: () =>
      Promise.reject(
        new Denied(
          'voip.ms refused the username or API password.',
          'invalid_credentials',
        ),
      ),
  })
  let eid = crypto.randomUUID()
  try {
    await g.apply([...person, outbound(eid)])
  } catch { /* the refusal is thrown on, to the host's reporter */ }
  assertEquals(
    (await one(g, eid))?.bounced?.reason,
    'The text did not leave: the text service refused its settings.',
  )
})
