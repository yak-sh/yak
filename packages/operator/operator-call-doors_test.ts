// A call rang on a number: answered for the space's Operator where its calls
// are pointed there or the space wears it, greeted on an app's number or where
// pointed at the greeting, and rejected once its line is trashed. Driven through `rang`
// with a fake directory and caller.
import { equal, test } from '@yaks/testing'
import { rang } from './operator-call-doors.ts'
import { opened } from '@yaks/platform/seal'
import { ringing } from './operator-call-opening.ts'
import type { Ticket } from './operator-call-words.ts'
import type { CallsHost } from './operator-calls-host.ts'

let SPACE = crypto.randomUUID()
let PERSON = crypto.randomUUID()
let ring = {
  id: 'C-1',
  from: '+12695550142',
  to: '+18665550100',
  at: '2027-01-01T00:00:00Z',
}

let fake = (o: { held: unknown; textSpace: boolean }) => {
  let did: string[] = [], streamed = ''
  let caller = {
    answer: (id: string, stream: string) => {
      did.push(`answer ${id} ${stream.split('?')[0]}`)
      streamed = stream
      return Promise.resolve()
    },
    greet: (id: string, words: string) => {
      did.push(`greet ${id} ${words}`)
      return Promise.resolve()
    },
    reject: (id: string) => {
      did.push(`reject ${id}`)
      return Promise.resolve()
    },
    hangup: () => Promise.resolve(),
    say: () => Promise.resolve(),
  }
  let phone = { caller: () => caller, transport: () => ({ via: 'telnyx' }) }
  let space = { eid: SPACE, slug: 'locust', title: 'Locust Grove' }
  let env = { SESSION_SECRET: 'secret', DEEPGRAM_API_KEY: 'key' }
  let dir = {
    heldLine: () => Promise.resolve(o.held),
    textSpace: () => Promise.resolve(o.textSpace ? space : null),
    lined: () => Promise.resolve(null),
    phoned: () => Promise.resolve(PERSON),
    nameAt: () => Promise.resolve('Ana Lee'),
    live: () => Promise.resolve([]),
  }
  let host = {
    env,
    keyed: () => Promise.resolve(env),
    directory: () => dir,
    meta: () => ({ apply: () => Promise.resolve() }),
    phoneAt: () => Promise.resolve(phone),
    platformAt: () => Promise.resolve(false),
    settings: (s: unknown) => Promise.resolve(s),
    builder: () => () =>
      Promise.resolve(Response.json({ hello: 'Locust Grove, Menno.' })),
  } as unknown as CallsHost
  let ticket = () =>
    opened<Ticket>(
      'call',
      new URL(streamed).searchParams.get('call')!,
      'secret',
    )
  return { host, did, ticket }
}

let live = { line: { trashed: false }, space: { trashed: false, eid: SPACE } }

test('a call to a number its space wears is answered for that space', async () => {
  let { host, did, ticket } = fake({ held: live, textSpace: true })
  await rang(host, 'telnyx', ring)
  equal(did.length, 1)
  equal(did[0].startsWith('answer C-1 wss://'), true)
  // The words thought of while it rang come with the call.
  equal((await ticket())?.hello, 'Locust Grove, Menno.')
})

test('a call to an app number keeps the plain greeting', async () => {
  let { host, did } = fake({ held: live, textSpace: false })
  await rang(host, 'telnyx', ring)
  equal(did.length, 1)
  equal(did[0].startsWith('greet C-1 '), true)
})

test('a call pointed at the Operator is answered though an app has its texts', async () => {
  let held = { ...live, line: { trashed: false, calls: 'operator' } }
  let { host, did } = fake({ held, textSpace: false })
  await rang(host, 'telnyx', ring)
  equal(did[0].startsWith('answer C-1 wss://'), true)
})

test('a call pointed at the greeting is greeted though the space texts from it', async () => {
  let held = { ...live, line: { trashed: false, calls: 'greeting' } }
  let { host, did } = fake({ held, textSpace: true })
  await rang(host, 'telnyx', ring)
  equal(did[0].startsWith('greet C-1 '), true)
})

test('a call to a trashed number is rejected', async () => {
  let held = { line: { trashed: true }, space: { trashed: false, eid: SPACE } }
  let { host, did } = fake({ held, textSpace: true })
  await rang(host, 'telnyx', ring)
  equal(did, ['reject C-1'])
})

let ticket = {
  space: SPACE,
  person: PERSON,
  call: 'C-1',
  from: ring.from,
  to: ring.to,
  via: 'telnyx',
  at: 0,
}
let rings = (answer: () => Promise<Response>, wait?: number) =>
  ringing({ builder: () => answer }, ticket, wait)

test('a ring carries the first words its Operator thought of, and is answered without them when they are late', async () => {
  let said = () => Promise.resolve(Response.json({ hello: 'Locust Grove.' }))
  equal((await rings(said)).hello, 'Locust Grove.')
  equal(await rings(() => new Promise(() => {}), 1), ticket)
  equal(
    await rings(() => Promise.resolve(Response.json({ hello: '' }))),
    ticket,
  )
})
