// The outbound half as a host composes it: a transport nobody can build is a
// graph whose letters wait, never a host that will not come up — and the first
// process that can send sends them, once.

import { line } from '@yaks/query'
import { system } from '@yaks/fp'
import { test } from '@yaks/testing'
import { assert, assertEquals, assertRejects } from '@std/assert'
import {
  type Bundle,
  type Comp,
  type Graph,
  graph,
  type ReadTx,
  type Storage,
} from '@yaks/graph'
import { ram } from '@yaks/ram'
import { effectDoc, effects as registry, type Handlers } from '@yaks/effects'
import { docs } from '@yaks/doc'
import { loadVocab } from '@yaks/vocab'
import { deliveryProgress } from './delivery.ts'
import { effects } from './effects.ts'
import type { Transport } from './options.ts'
import { mailbox } from './plugin.ts'
import { club, committed, noon } from './testing.ts'
import { type Sender, sending } from './send.ts'
import { stash } from './stash.ts'
import type { Host } from '@yaks/host'
import { Undeliverable, Unsent } from '@yaks/host/senders'

// A sender lent before its credentials are set.
let unarmed: Transport = { via: 'unarmed' }
let unready: Pick<Host, 'senders'> = {
  senders: {
    unarmed: {
      send: () => Promise.reject(new Error('sent before it was armed')),
      waiting: () => 'waiting for credentials',
    },
  },
}

// The club with a pool, so what one process writes another can run.
let pooled = loadVocab([...club.docs, effectDoc])

// A process over `storage`, working the pool with the code it was given.
let proc = async (storage: Storage, handlers: Handlers, at = 0) => {
  let reports: unknown[] = []
  let fx = registry(pooled, {
    write: (b) => g.apply(b, { trusted: true }),
    report: (error) => reports.push(error),
    tries: 1,
    owes: 'declared',
    clock: { ...system, now: () => at },
    // A declaration's own tries outrank `tries`: spend them all at once.
    backoff: () => 0,
  })
  fx.handle(handlers)
  let g = graph({
    storage,
    vocab: pooled,
    plugins: [fx, docs(), mailbox({ domain: 'books.example' })],
  })
  await fx.work(g)
  return Object.assign(g, { fx, storage, reports })
}

// The process that wrote the letter, with whatever code the test gives it.
let rig = (handlers: Handlers) => proc(ram(pooled), handlers)

// Another process can consume the same pending debt once it becomes eligible.
let resume = async (g: Awaited<ReturnType<typeof rig>>, sender: Sender) => {
  let next = await proc(g.storage, {
    mail_post: sending({ sender, now: noon }),
  }, 60_000)
  await next.fx.idle()
}

let ana = {
  entity: { eid: 'p-ana' },
  person: { name: 'Ana' },
  email: { address: 'ana@books.example' },
}
let letter = (eid: string, extra: Bundle = { entity: { eid } }): Bundle => ({
  ...extra,
  entity: { eid },
  doc: { title: 'Potluck Friday', body: 'Bring a dish.' },
  mail: { from: 'hello@books.example' },
  deliver: { to: 'p-ana', ...(extra.deliver as Comp) },
})

let read = async (g: Pick<Graph, 'read'>, eid: string) =>
  (await g.read(line`.entity.eid=${eid}`))[0]

// Committed letters at the handler boundary keep sender checks independent
// of the pool's scheduling and startup work.
let lent = committed([ana], pooled)
let handOver = async (code: Handlers, eid: string) => {
  lent.tx.patch([letter(eid)])
  await code.mail_post(
    {
      kind: 'created',
      name: 'deliver',
      entity: { eid },
    },
    lent.tx,
    lent.write,
  )
  return (await lent.tx.get([eid]))[0]
}

test('a host sender delivers once and records its receipt', async () => {
  let box = stash()
  let code = effects({ senders: { platform: box } }, {
    sender: { via: 'platform' },
  })
  let sent = await handOver(code, 'lent-once')
  assertEquals(box.sent.map((m) => [m.to, m.subject]), [
    ['ana@books.example', 'Potluck Friday'],
  ])
  assertEquals((sent.mail as Comp).message_id, 'stash-1')
  assert(sent.delivered)
  await handOver(code, 'lent-once')
  assertEquals(box.sent.length, 1)
})

test('a host sender’s name takes precedence over the built-in stash', async () => {
  let box = stash()
  let sent = await handOver(
    effects({ senders: { stash: box } }, { sender: { via: 'stash' } }),
    'lent-stash',
  )
  assert(sent.delivered)
  assertEquals(box.sent.length, 1)
})

test('the built-in stash retains receipts across delivery attempts', async () => {
  let code = effects(null, { sender: { via: 'stash' } })
  let first = await handOver(code, 'stash-first')
  let second = await handOver(code, 'stash-second')
  assertEquals((first.mail as Comp).message_id, 'stash-1')
  assertEquals((second.mail as Comp).message_id, 'stash-2')
})

test('an unavailable host sender waits and can arrive on the next attempt', async () => {
  let host: Pick<Host, 'senders'> = { senders: {} }
  let code = effects(host, { sender: { via: 'platform' } })
  await assertRejects(
    () => handOver(code, 'lent-late'),
    Error,
    'no sender called',
  )
  let [waiting] = await lent.tx.get(['lent-late'])
  assertEquals(waiting.deliver, {
    to: 'p-ana',
    waiting: 'no sender called "platform"',
  })
  let box = stash()
  host.senders = { platform: box }
  let sent = await handOver(code, 'lent-late')
  assert(sent.delivered)
  assert((sent.deliver as Comp).waiting == null)
  assertEquals(box.sent.length, 1)
})

test('inherited object names cannot select a host sender', async () => {
  let code = effects({ senders: {} }, { sender: { via: 'constructor' } })
  await assertRejects(
    () => handOver(code, 'lent-unknown'),
    Error,
    'no sender called "constructor"',
  )
  let [kept] = await lent.tx.get(['lent-unknown'])
  assertEquals((kept.deliver as Comp).tried, undefined)
  assertEquals(kept.bounced, undefined)
})

test('a transport that is named and complete sends', async () => {
  let code = effects(null, { sender: { via: 'stash' } })
  let g = await rig(code)
  await g.apply([ana, letter('e-one')])
  await g.fx.idle()
  assert((await read(g, 'e-one')).delivered)
  assertEquals(g.reports, [])
})

// Saving an envelope and asking to send it are separate graph writes. Keep
// the completed pool work beside waitingSender below; assertions inspect the
// transport and committed outcome without timing the fixture's startup.
let lateBox = stash()
let lateRecipient = await rig(effects({ senders: { platform: lateBox } }, {
  sender: { via: 'platform' },
}))
let draft = letter('e-draft')
delete draft.deliver
await lateRecipient.apply([ana, draft])
await lateRecipient.fx.idle()
let beforeRecipient = lateBox.sent.length
await lateRecipient.apply([{ entity: draft.entity, deliver: { to: 'p-ana' } }])
await lateRecipient.fx.idle()
let sentDraft = await read(lateRecipient, 'e-draft')
await lateRecipient.apply([{
  entity: draft.entity,
  doc: { body: 'Bring dessert.' },
}])
await lateRecipient.fx.idle()
test('adding a recipient to a saved letter sends it once', () => {
  assertEquals(beforeRecipient, 0)
  assertEquals(lateBox.sent.map((m) => [m.to, m.subject]), [
    ['ana@books.example', 'Potluck Friday'],
  ])
  assert(sentDraft.delivered)
  assertEquals(lateRecipient.reports, [])
})

// A finished run's row is deleted, so what ran is what the handler was handed.
let handed: string[] = []
let arrivals = await rig({
  mail_post: ({ entity }) => void handed.push(entity.eid),
})
await arrivals.apply([ana, {
  entity: { eid: 'e-in' },
  mail: { from: 'bea@out.example', to: 'hello@books.example' },
}, letter('e-out')])
await arrivals.fx.idle()
test('a letter going out owes one delivery run, and one that arrived none', () => {
  assertEquals(handed, ['e-out'])
})

let missing = await rig(effects(unready, { sender: unarmed }))
await missing.apply([ana, {
  entity: { eid: 'e-in' },
  mail: { from: 'bea@out.example', to: 'hello@books.example' },
}])
await missing.fx.idle()
let inboundReports = [...missing.reports]
await missing.apply([letter('e-one'), letter('e-two')])
await missing.fx.idle()
let pending = await missing.read(
  '.effect.handler=mail_post .effect.state=pending',
)
let waiting = await missing.get(['e-one', 'e-two'])
test('missing credentials keep every owed letter visibly pending without failures', () => {
  assertEquals(inboundReports, [])
  assertEquals(missing.reports, [])
  assert(pending.length > 0)
  assert(pending.every((b) => (b.effect as Comp).attempts == 0))
  for (let kept of waiting) {
    assert(
      String((kept.deliver as Comp).waiting).includes(
        'waiting for credentials',
      ),
    )
    assertEquals((kept.deliver as Comp).tried, undefined)
    assertEquals(kept.delivered, undefined)
    assertEquals(kept.bounced, undefined)
  }
})

let waitingSender = await rig(effects(null))
await waitingSender.apply([ana, letter('e-one')])
await waitingSender.fx.idle()
test('no configured sender leaves an outbound letter waiting rather than silently done', async () => {
  let g = waitingSender
  assertEquals((await read(g, 'e-one')).deliver, {
    to: 'p-ana',
    waiting: 'waiting for a configured sender',
  })
  assertEquals(g.reports, [])
})

let repaired = await rig(effects(unready, { sender: unarmed }))
await repaired.apply([ana, letter('e-one')])
await repaired.fx.idle()
let deferred = await repaired.read('.effect.handler=mail_post')
let stillUnready = await proc(
  repaired.storage,
  effects(unready, { sender: unarmed }),
  60_000,
)
await stillUnready.fx.idle()
let stillDeferred = await stillUnready.read('.effect.handler=mail_post')
let stillNext = await stillUnready.fx.next(stillUnready, 60_000)
test('an unchanged sender dependency leaves pending runs alone after their due time', () => {
  assert(deferred.length > 0)
  assertEquals(stillDeferred, deferred)
  assert(stillDeferred.every((b) => (b.effect as Comp).waiting))
  assertEquals(stillNext, 120_000)
})

let repairedBox = stash()
await resume(repaired, repairedBox)
let repairedSent = await read(repaired, 'e-one')
await resume(repaired, repairedBox)
test('pending delivery survives reopening and sends once after configuration repair', () => {
  assertEquals(repairedBox.sent.map((m) => m.subject), ['Potluck Friday'])
  assertEquals(repairedSent.delivered, { at: noon() })
  assertEquals((repairedSent.mail as Comp).message_id, 'stash-1')
  assertEquals((repairedSent.deliver as Comp).tried, noon())
  assert((repairedSent.deliver as Comp).waiting == null)
})

test('one running handler re-reads its sender after configuration arrives', async () => {
  let options: { sender: Transport } = { sender: unarmed }
  let code = effects(unready, options)
  let g = await rig(code)
  await g.apply([ana, letter('e-one')])
  await g.fx.idle()
  options.sender = { via: 'stash' }
  // The existing pending run becomes eligible in another process.
  let next = await proc(g.storage, code, 60_000)
  await next.fx.idle()
  let sent = await read(g, 'e-one')
  assert(!!sent.delivered)
  assert((sent.deliver as Comp).waiting == null)
  assertEquals(next.reports, [])
})

test('an unresolved recipient bounces visibly and is also reported', async () => {
  let g = await rig(effects(null, { sender: { via: 'stash' } }))
  await g.apply([{
    entity: ana.entity,
    person: ana.person,
  }, letter('e-one')])
  await g.fx.idle()
  let row = await read(g, 'e-one')
  assert(String((row.bounced as Comp).reason).includes('no address on file'))
  assertEquals((row.deliver as Comp).tried, undefined)
  assertEquals(g.reports.length, 1)
})

test('a transport rejection records a bounce and reaches the effect reporter without a resend', async () => {
  let calls = 0
  let error = new Error('mail provider unavailable')
  let g = await rig({
    mail_post: sending({
      sender: {
        send: () => {
          calls++
          return Promise.reject(error)
        },
      },
    }),
  })
  await g.apply([ana, letter('e-one')])
  await g.fx.idle()
  assertEquals(
    ((await read(g, 'e-one')).bounced as Comp).reason,
    'The letter did not leave: the mail service did not accept it.',
  )
  assertEquals(g.reports, [error])
  let next = await proc(g.storage, {
    mail_post: sending({
      sender: {
        send: () => {
          calls++
          return Promise.resolve({})
        },
      },
    }),
  })
  await next.fx.idle()
  assertEquals(calls, 1)
})

let handedOver = await rig({})
await handedOver.apply([
  ana,
  letter('e-lost', {
    entity: { eid: 'e-lost' },
    deliver: { tried: noon() },
  }),
  letter('e-sent'),
  {
    entity: { eid: 'e-sent' },
    delivered: { at: noon() },
  },
], { trusted: true })
let handedBox = stash()
await resume(handedOver, handedBox)
test('a letter handed over and never settled is not handed over again', () => {
  assertEquals(handedBox.sent, [])
})

// The sending handler's boundary: committed rows and a durable write callback.
let orderingEvent = {
  kind: 'created' as const,
  entity: { eid: 'e-one' },
  name: 'mail',
}
test('the letter is marked tried before the transport sees it', async () => {
  let at: unknown[] = []
  let { tx, write } = committed([ana, letter('e-one')], pooled)
  await sending({
    now: noon,
    sender: {
      send: async () => {
        at.push(((await tx.get(['e-one']))[0].deliver as Comp).tried)
        return { id: 'r-1' }
      },
    },
  })(orderingEvent, tx, write)
  assertEquals(at, [noon()])
})

// A pooled mail and recipient creation can start two handlers together. Both
// read the untried letter before either records its hand-over.
let contestedStore = graph({ storage: ram(pooled), vocab: pooled })
await contestedStore.apply([
  ana,
  {
    entity: { eid: 'e-original' },
    mail: { message_id: 'original@example.com' },
  },
  {
    ...letter('e-contested'),
    mail: { from: 'hello@books.example', reply_to: 'e-original' },
  },
], { trusted: true })
let contestedTx: ReadTx = {
  ...contestedStore.outside,
  get: (eids, comps) =>
    Promise.resolve(contestedStore.outside.get(eids, comps)),
}
let concurrent = async () => {
  let box = stash()
  let send = sending({ sender: box, now: noon })
  let write = (rows: Bundle[]) =>
    Promise.resolve().then(() => contestedStore.apply(rows, { trusted: true }))
  await Promise.all(['mail', 'deliver'].map((name) =>
    send(
      {
        kind: 'created',
        entity: { eid: 'e-contested' },
        name,
      },
      contestedTx,
      write,
    )
  ))
  return box
}
let contestedBox = await concurrent()
let contestedLetter = (await contestedStore.get(['e-contested']))[0]
test('concurrent delivery handlers hand one letter to the sender once', () => {
  assertEquals(contestedBox.sent.length, 1)
  assertEquals(contestedBox.last()?.replyTo, 'original@example.com')
  assertEquals((contestedLetter.mail as Comp).message_id, 'stash-1')
  assert(contestedLetter.delivered)
  assertEquals(contestedLetter.bounced, undefined)
})

// A transport switch consumes the same durable request. It neither regenerates
// letters nor resets attempted or completed handovers from the old transport.
test('switching a sender sends pending letters once and leaves prior outcomes alone', async () => {
  let token: string | undefined
  let deliveries: string[] = []
  let code = effects({
    senders: {
      later: {
        waiting: () => token ? undefined : 'waiting for credentials',
        send: (m) => (deliveries.push(m.subject), Promise.resolve({})),
      },
    },
  }, { sender: { via: 'later' } })
  let pending = await handOver(code, 'resend-pending').catch(async () =>
    (await lent.tx.get(['resend-pending']))[0]
  )
  assert((pending.deliver as Comp).waiting)
  assertEquals((pending.deliver as Comp).tried, undefined)
  token = 'sending-only'
  let sent = await handOver(code, 'resend-pending')
  assert(sent.delivered)
  assertEquals((sent.mail as Comp).message_id, undefined)
  await handOver(code, 'resend-pending')
  lent.tx.patch([letter('old-attempt', {
    entity: { eid: 'old-attempt' },
    deliver: { tried: noon() },
  })])
  await handOver(code, 'old-attempt')
  assertEquals(deliveries, ['Potluck Friday'])
})

test("a host's report hears a refused letter's provider words, and the letter keeps its plain reason", async () => {
  let heard: unknown[] = []
  let code = effects({
    senders: {
      platform: {
        send: () =>
          Promise.reject(
            new Undeliverable(
              "The address didn't accept the letter.",
              'the provider refused ana@books.example',
            ),
          ),
      },
    },
    report: (error) => void heard.push(error),
  }, { sender: { via: 'platform' } })
  let sent = await handOver(code, 'lent-refused')
  assertEquals(
    (sent.bounced as Comp | undefined)?.reason,
    "The address didn't accept the letter.",
  )
  assertEquals(
    heard.map((e) => (e as Error).message),
    ['the provider refused ana@books.example'],
  )
})

// A run cut off after the sender took its letter: `tried` landed before the
// call, and the answer that carries the outcome never did.
for (let once of [true, false]) {
  test(
    `a letter cut off after its handover ${
      once ? 'goes again under its first key' : 'is left unknown, not bounced,'
    } where the sender ${once ? 'delivers' : 'does not deliver'} a key once`,
    async () => {
      let keys: (string | undefined)[] = []
      let code = sending({
        sender: {
          send: (m) => (keys.push(m.key), Promise.resolve({})),
          ...once ? { once: () => true } : {},
        },
      })
      let eid = `cut-off-${once}`
      lent.tx.patch([letter(eid)])
      let event = {
        kind: 'created',
        name: 'deliver',
        entity: { eid },
        run: `run-${eid}`,
      } as const
      let attempt = {
        land: async (b: Bundle[]) => await lent.write(b),
        last: () => false,
        progressed: () => Promise.resolve(),
      }
      let row = async () => (await lent.tx.get([eid]))[0]
      await code(event, lent.tx, (b) => b, attempt)
      let cut = await row()
      assert((cut.deliver as Comp).tried)
      assertEquals(cut.delivered, undefined)
      let again = () =>
        Promise.resolve(code(event, lent.tx, lent.write, attempt))
      if (once) await again()
      else await assertRejects(again, Error, 'cut off')
      let { deliver, delivered, bounced } = await row()
      assertEquals(!!delivered, once)
      assertEquals(bounced, undefined)
      assertEquals(!!(deliver as Comp).unsure, !once)
      assertEquals(!!(deliver as Comp).stopped, !once)
      assertEquals(keys, once ? [keys[0], keys[0]] : [keys[0]])
      assert(keys[0])
    },
  )
}

// The pool's own recovery: one worker hangs in the provider's call, and another
// takes its run once the lease is up, or gives it up with no attempt left.
for (let spent of [false, true]) {
  test(
    `a worker cut off mid-send${
      spent ? ' on its last attempt' : ''
    } leaves the letter unknown and reports it`,
    async () => {
      let called = Promise.withResolvers<void>()
      let answer = Promise.withResolvers<object>()
      let calls = 0
      let sender: Sender = {
        send: () => {
          calls++
          called.resolve()
          return answer.promise
        },
      }
      let first = await rig({ mail_post: sending({ sender, now: noon }) })
      let wrote = first.apply([ana, letter('e-cut')])
      await called.promise
      if (spent) {
        let [run] = await first.read(line`.effect.handler=mail_post`)
        await first.apply([{ entity: run.entity, effect: { attempts: 6 } }], {
          trusted: true,
        })
      }

      let next = await proc(first.storage, {
        mail_post: sending({ sender, now: noon }),
      }, 3_600_000)
      await next.fx.idle()
      let row = await read(next, 'e-cut')
      let ask = row.deliver as Comp
      assertEquals([ask.unsure, ask.stopped], [noon(), noon()])
      assertEquals([row.delivered, row.bounced], [undefined, undefined])
      assertEquals(deliveryProgress(row, 'the mail service').state, 'failed')
      assertEquals(next.reports.map((e) => (e as Error).message), [
        ...spent ? ['mail_post: its process ended under it in attempt 6'] : [],
        'A send was cut off: whether the message left is unknown',
      ])
      assertEquals(calls, 1)

      answer.resolve({})
      await wrote
      await first.fx.idle()
    },
  )
}

test('a letter cut off past the day its key is kept is not handed over again', async () => {
  let calls = 0
  let hours = 0
  let code = sending({
    now: () => new Date(Date.parse(noon()) + hours * 3_600_000).toISOString(),
    sender: { once: () => true, send: () => (calls++, Promise.resolve({})) },
  })
  let eid = 'cut-off-late'
  lent.tx.patch([letter(eid)])
  let event = {
    kind: 'created',
    name: 'deliver',
    entity: { eid },
    run: `run-${eid}`,
  } as const
  // Its claim lands; the outcome written after the answer never does.
  await code(event, lent.tx, (b) => b, {
    land: async (b: Bundle[]) => await lent.write(b),
    last: () => false,
    progressed: () => Promise.resolve(),
  })
  hours = 24
  await assertRejects(
    () => Promise.resolve(code(event, lent.tx, lent.write)),
    Error,
    'cut off',
  )
  assert(((await lent.tx.get([eid]))[0].deliver as Comp).stopped)
  assertEquals(calls, 1)
})

test('a repeat the sender could not take keeps its key for the next', async () => {
  let keys: (string | undefined)[] = []
  let code = sending({
    sender: {
      once: () => true,
      send: (m) => {
        keys.push(m.key)
        return keys.length == 2
          ? Promise.reject(new Unsent('busy'))
          : Promise.resolve({})
      },
    },
  })
  let eid = 'repeat-busy'
  lent.tx.patch([letter(eid)])
  let event = {
    kind: 'created',
    name: 'deliver',
    entity: { eid },
    run: `run-${eid}`,
  } as const
  let attempt = {
    land: async (b: Bundle[]) => await lent.write(b),
    last: () => false,
    progressed: () => Promise.resolve(),
  }
  await code(event, lent.tx, (b) => b, attempt)
  let refused = await Promise.resolve(code(event, lent.tx, lent.write, attempt))
    .catch((e) => e)
  assert(refused instanceof Unsent)
  await code(event, lent.tx, lent.write, attempt)
  assertEquals(keys, [keys[0], keys[0], keys[0]])
  assert((await lent.tx.get([eid]))[0].delivered)
})

test('a letter one run is sending is not handed over by its other run', async () => {
  let gate = Promise.withResolvers<void>()
  let sent = 0
  let code = sending({
    sender: {
      once: () => true,
      send: async () => {
        sent++
        await gate.promise
        return {}
      },
    },
  })
  let eid = 'two-runs'
  lent.tx.patch([letter(eid)])
  let by = (name: string) =>
    code(
      { kind: 'created', name, entity: { eid }, run: `run-${name}` },
      lent.tx,
      lent.write,
    )
  let first = by('mail')
  while (!sent) await Promise.resolve()
  let second = by('deliver')
  gate.resolve()
  await Promise.all([first, second])
  assertEquals(sent, 1)
})

// A letter whose body shows a part, to a person of the store and to an
// address that is nobody's.
let noted = {
  entity: { eid: '6f1d2c3a-0000-4000-8000-000000000002' },
  doc: { title: 'Pack the tent' },
}
let showing = async (to: string, said: string = noted.entity.eid) => {
  let box = stash()
  let asked: unknown[] = []
  let shown = {
    vocab: pooled,
    read: (_query: unknown, opts: unknown) => {
      asked.push(opts)
      return Promise.resolve([noted])
    },
  } as unknown as Host['graph']
  let code = effects({ senders: { platform: box }, graph: shown }, {
    sender: { via: 'platform' },
    mentions: 'https://books.example/{id}',
  })
  let eid = `shows-${to}-${said.length}`
  lent.tx.patch([
    { entity: { eid: 'p-out' }, email: { address: 'out@elsewhere.com' } },
    {
      entity: { eid },
      doc: {
        title: 'Camp',
        body: 'Here:\n\n```show\n' + said + '\n```\n\nDone.',
      },
      mail: { from: 'hello@books.example' },
      deliver: { to },
    },
  ])
  await code.mail_post(
    { kind: 'created', name: 'deliver', entity: { eid } },
    lent.tx,
    lent.write,
  )
  return { text: box.last()!.text, asked }
}

test('a letter says each part its body shows, read as the person it is sent to', async () => {
  let { text, asked } = await showing('p-ana')
  assert(text.startsWith('Here:\n\n') && text.endsWith('\n\nDone.'), text)
  assert(text.includes('Pack the tent'), text)
  assert(text.includes(`https://books.example/${noted.entity.eid}`), text)
  assert(!text.includes('```'), text)
  assertEquals(asked, [{ person: 'p-ana' }])
})

test('a letter to nobody of the store shows no part and reads nothing', async () => {
  let { text, asked } = await showing('p-out')
  assertEquals(text, 'Here:\n\nDone.')
  assertEquals(asked, [])
})

test('a part naming an app is said as its words, and nothing is read for it', async () => {
  let { text, asked } = await showing('p-ana', 'camp: .doc')
  assert(text.includes('camp: .doc'), text)
  assert(!text.includes('Pack the tent'), text)
  assert(!text.includes('```'), text)
  assertEquals(asked, [])
  let out = await showing('p-out', 'camp: .doc')
  assertEquals(out.text, 'Here:\n\nDone.')
  assertEquals(out.asked, [])
})

test('a plain query lists the rows its recipient may read', async () => {
  let { text, asked } = await showing('p-ana', '.doc')
  assert(text.includes('Pack the tent'), text)
  assertEquals(asked, [{ person: 'p-ana' }])
})
