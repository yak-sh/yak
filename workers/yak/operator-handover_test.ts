// A phone number changes hands: whoever holds it next is somebody new to the
// Operator, by text and by call, and nothing said with it before reaches them.
import { removeAddress } from '@yaks/identity/address-removal'
import { numberSince } from '@yaks/identity/sent'
import type { Request as ModelRequest } from '@yaks/model'
import { drain } from '@yaks/operator/operator-drain'
import { operatorModel } from '@yaks/operator/operator-in-memory'
import type { OperatorStore } from '@yaks/operator/operator-store'
import { workerAsked, workerDoor } from '@yaks/operator/operator-worker-door'
import { equal, test } from '@yaks/testing'
import { personWearing } from '../../packages/operator/operator-phoned.ts'
import { unwatched } from '../../packages/operator/testing-kernel.ts'
import { rang } from '@yaks/operator/operator-call-doors'
import { callsHost } from './calls-host.ts'
import { handleChannels } from './channels-host.ts'
import { endpoints } from './endpoints.ts'
import { operatorDoors } from './operator-host.ts'
import { operating } from './operator-lent.ts'
import { spaceArrived } from './operator-signup.ts'
import { meta } from './speaks.ts'
import { hostedOperatorMemory, preparedPlatform } from './testing.ts'

let KERNEL = { 'x-yak-kernel': '1' }
let LINE = '+18885550100'
let { env, dir } = preparedPlatform('operator-handover', {
  SESSION_SECRET: 'secret',
})
let texts: string[] = [], acted: string[] = []
let telnyx = endpoints(globalThis).open(async (req) => {
  let path = new URL(req.url).pathname
  if (path == '/messaging_profiles') {
    return Response.json({ data: [{ id: 'profile' }] })
  }
  if (path.endsWith('/phone_numbers')) {
    return Response.json({ data: [{ phone_number: LINE }] })
  }
  let act = /^\/calls\/([^/]+)\/actions\/(\w+)$/.exec(path)
  if (act) {
    acted.push(`${act[2]} ${act[1]}`)
    return Response.json({ data: { result: 'ok' } })
  }
  let { to, text } = await req.json()
  texts.push(`${to}: ${text}`)
  return Response.json({ data: { id: crypto.randomUUID() } })
})
Object.assign(env, {
  PHONE_SENDER: { via: 'telnyx' },
  TELNYX_API: telnyx.url,
  TELNYX_API_KEY: 'key',
  DEEPGRAM_API_KEY: 'key',
})

let spaceId = crypto.randomUUID(), owner = crypto.randomUUID()
await dir.apply({
  entities: [
    { entity: { eid: owner }, person: {} },
    { entity: { eid: spaceId }, space: { slug: 'church', store: 'church' } },
    {
      entity: { eid: crypto.randomUUID() },
      member: { person: owner, space: spaceId, role: 'owner' },
    },
  ],
}, { 'x-yak-person': owner, 'x-yak-role': 'owner' })
let space = (await dir.at(spaceId))!

let store: OperatorStore & { handler?: (req: Request) => unknown } =
  (await hostedOperatorMemory())()
store.numberSince = (number) =>
  numberSince((q) => meta(env).query(q, { live: true }), number)
let seen: string[] = [], answer = ''
let operator = operating(store, env, {
  directory: () => dir,
  ...operatorModel((req: ModelRequest) => {
    seen.push(JSON.stringify(req))
    return Promise.resolve({
      id: crypto.randomUUID(),
      model: req.model,
      items: [{ kind: 'assistant', text: answer }],
    })
  }),
})
handleChannels(operator, env)
store.lend(operatorDoors(env, store, () => Promise.resolve(operator)))
env.BUILDER = {
  idFromName: (name) => name,
  get: () => ({
    fetch: async (req: Request) =>
      unwatched(req) ??
        (workerAsked(req) ? await workerDoor(store, req) : undefined) ??
        await store.handler!(req) as Response,
  }),
}

// A text from `from`, and what its turn read; `held` leaves it waiting.
let text = async (from: string, words: string, says: string, held = false) => {
  answer = says
  let turns = seen.length
  await spaceArrived(
    env,
    space,
    {
      id: crypto.randomUUID(),
      from,
      to: LINE,
      text: words,
      at: new Date().toISOString(),
      rcs: false,
      media: [],
      via: 'telnyx',
    },
    undefined,
    { personal: true },
  )
  if (!held) await drain(store)
  return seen.slice(turns)
}
let release = (person: string, number: string) =>
  removeAddress(
    {
      store: meta(env),
      secret: 'secret',
      env,
      letterRows: () => [],
      text: () => Promise.resolve(true),
    },
    person,
    number,
  )
let wearing = (number: string) => personWearing(dir, meta(env), number)
let editor = async (number: string, email: string) => {
  let person = crypto.randomUUID()
  await meta(env).apply([
    {
      entity: { eid: person },
      person: {},
      phone: { number },
      email: { address: email },
    },
    {
      entity: { eid: crypto.randomUUID() },
      member: { person, space: spaceId, role: 'editor' },
    },
  ], KERNEL)
  return person
}

// Someone first met by their text, who takes the number off their account.
let MET = '+12695550150'
await text(MET, 'My word is heron', 'Noted: heron')
let met = (await dir.phoned(MET))!
await meta(env).apply(
  [{ entity: { eid: met }, email: { address: 'met@x.test' } }],
  KERNEL,
)
await release(met, MET)
let metNext = await text(MET, 'Hello from someone new', 'Hi')
let metHolder = await dir.phoned(MET)

test('a number someone took off is not put back on them by its next holder', async () => {
  equal(metHolder == met, false)
  equal(await wearing(MET), metHolder)
  equal(await dir.phoneAt(met), null)
  equal(await dir.emailAt(met), 'met@x.test')
  equal(metNext.length, 1)
  equal(metNext[0].includes('Hello from someone new'), true)
  equal(metNext[0].includes('heron'), false)
})

let ERASED = '+12695550151'
let pair = await Promise.all([wearing(ERASED), wearing(ERASED)])
await meta(env).apply([{ entity: { eid: pair[0] }, $delete: true }], KERNEL)
let afterErased = await wearing(ERASED)
test('two arrivals at once are one person, and an erased one never returns', () => {
  equal(pair[0], pair[1])
  equal(afterErased == pair[0], false)
})

// A member with an account of their own, whose number somebody else then has.
let MOVED = '+12695550152'
let member = await editor(MOVED, 'member@x.test')
await text(MOVED, 'My word is osprey', 'Noted: osprey')
let own = await text(MOVED, 'What was my word?', 'osprey')
await release(member, MOVED)
let movedNext = await text(MOVED, 'Hello from someone new', 'Hi')
test('what was texted with a number is read for its holder then, not the next', () => {
  equal(own.map((r) => r.includes('My word is osprey')), [true])
  equal(movedNext.length, 1)
  equal(movedNext[0].includes('Hello from someone new'), true)
  equal(movedNext[0].includes('osprey'), false)
})

// An answer still waiting as the number changes hands.
let PENDING = '+12695550153'
let asker = await editor(PENDING, 'asker@x.test')
await text(PENDING, 'Say hello', 'Hello there')
let ordinary = texts.filter((t) => t.startsWith(PENDING))
await text(PENDING, 'What is my word?', 'It is kestrel', true)
await release(asker, PENDING)
await editor(PENDING, 'next@x.test')
await drain(store)
let sent = texts.filter((t) => t.startsWith(PENDING))
let kept = (await store.g.read('.operator_answer&?bounced'))
  .filter((b) => JSON.stringify(b).includes('kestrel'))
test('an answer goes only to a number its asker still has, and is kept', () => {
  equal(ordinary.map((t) => t.includes('Hello there')), [true])
  equal(sent, ordinary)
  equal(
    kept.map((b) => (b.bounced as { reason?: string } | undefined)?.reason),
    ['The person who asked no longer has this number.'],
  )
})

// The space's own number rings for someone with no seat there.
let OWN = '+12695550111'
await meta(env).apply([
  { entity: { eid: spaceId }, phone: { number: OWN } },
  {
    entity: { eid: crypto.randomUUID() },
    phone_line: { number: OWN, via: 'telnyx', space: spaceId },
  },
], KERNEL)
let rings = (from: string, id: string) =>
  rang(callsHost(env), 'telnyx', {
    id,
    from,
    to: OWN,
    at: new Date().toISOString(),
  })
let refusal = await rings('+12695550154', 'guest').then(() => '', String)
await rings(PENDING, 'member')
test('a call to a space is answered whether or not its caller writes there', () => {
  equal(refusal, '')
  equal(acted, ['answer guest', 'answer member'])
})
