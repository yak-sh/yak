// A subscription kept in a space's Operator store has each letter to the space's
// address delivered to its owner's own machine, over the space's tunnel: the letter is
// kept here, arrives there under the same eid, and starts no turn here. The
// owner sets delivery through the Operator; raw writes remain restricted.
import { test } from '@yaks/testing'
import { assertEquals, assertRejects } from '@std/assert'
import { type Bundle, type Comp, mint } from '@yaks/graph'
import { CALLER } from '@yaks/tunnel'
import { operatorModel } from '@yaks/operator/operator-in-memory'
import { seenBy } from '@yaks/operator/operator-access'
import { spacedAt } from '@yaks/operator/operator-root'
import { owing } from '@yaks/operator/operator-owing'
import { operatorMemory } from '@yaks/operator/testing'
import { mailFrom } from '@yaks/platform/host'
import { deliveryOf } from '@yaks/reach/wanted'
import { directoryOf, stamp } from './directory.ts'
import type { Env, Inbound } from './env.ts'
import { arrived, reading } from './mail-arrivals.ts'
import { hostedOperatorService, preparedPlatform } from './testing.ts'
import { operatorContext, operatorRoster } from './operator-lent.ts'
import { wordsOf } from '@yaks/session'
import { toolEid } from '@yaks/tools'

let operatorService = await hostedOperatorService()

let taken: { path: string; caller: string | null; row: Bundle }[] = []
let DISPATCH = {
  get: () => ({
    fetch: async (r: globalThis.Request) => {
      taken.push({
        path: new URL(r.url).pathname,
        caller: r.headers.get(CALLER),
        row: await r.json(),
      })
      return Response.json({})
    },
  }),
} as unknown as Env['DISPATCH']
let { env } = preparedPlatform('operator-carry', { DISPATCH })
let dir = directoryOf(env.STORE)
let [ada, bea] = [mint(), mint()]
let eid = await dir.mint(ada, 'adas', 'Ada', {
  'x-yak-person': ada,
  'x-yak-role': 'owner',
})
await stamp(env, {
  entities: [
    { entity: { eid: bea }, person: {}, email: { address: 'bea@example.com' } },
    { entity: { eid: ada }, person: {}, email: { address: 'ada@example.com' } },
    {
      entity: { eid },
      tunnel: { id: mint(), service: mint(), adopted: true },
    },
    {
      entity: { eid: '$member' },
      member: { space: eid, person: bea, role: 'editor' },
    },
  ],
})
let turns = 0
let service = operatorService(
  env,
  { person: ada, space: eid, role: 'owner' },
  operatorModel((req) => {
    turns++
    return Promise.resolve({
      id: mint(),
      model: req.model,
      cost: 0.001,
      items: [{ kind: 'assistant', text: 'Noted.' }],
    })
  }),
)
env.BUILDER = service.binding
let { g } = service.store
// As the space's object keeps it from the request that names it.
spacedAt(service.store, eid)
let to = mailFrom('adas', null, env)
let subscribe = async (person: string, query: string) => {
  let space = (await dir.at(eid))!
  let ctx = await operatorContext(env, { person }, space, () => dir)
  let tools = await operatorRoster(ctx, service.store, { space: eid })
  let args = { carry: true, query }
  let call = {
    entity: { eid: mint() },
    call: { to: toolEid('subscription_set'), args },
  }
  return wordsOf(
    await tools.find((t) => t.name == 'subscription_set')!.run(args, {
      session: mint(),
      call,
      entries: () => Promise.resolve([]),
    }),
  )
}
let before = await subscribe(ada, `.mail.to=${to}&!deliver`)
let [sub] = await g.read('.watch.carry=true&.wake.for&*')
if (!sub) throw new Error(`Owner did not set a subscription: ${before}`)
let wanted = sub.entity.eid
let step = mint()
await g.apply([{
  entity: { eid: step },
  step: {
    match: '$l .mail, !mail, !deliver',
    write: [],
    when: 'write',
    shipped: true,
  },
}], { trusted: true })

let letter = (
  id: string,
  from: string,
  dmarc: string,
  at = to,
): Inbound => {
  let headers = new Headers({
    From: from,
    To: at,
    Subject: 'Soup',
    'Message-ID': `<${id}>`,
    'Content-Type': 'text/plain',
    'Authentication-Results':
      `mx.cloudflare.net; dmarc=${dmarc} header.from=example.com; dkim=pass`,
  })
  return {
    from,
    to: at,
    headers,
    raw: new Response(
      [...headers].map(([k, v]) => `${k}: ${v}`).join('\r\n') +
        '\r\n\r\nIs there soup?',
    ).body!,
    setReject: () => {},
  }
}
let arrives = async (...said: Parameters<typeof letter>) =>
  await arrived(await reading(letter(...said), env), env)
let hers = await arrives('hers', 'bea@example.com', 'pass')
await arrives('hers', 'bea@example.com', 'pass')
let forged = await arrives('forged', 'ada@example.com', 'fail').catch((e) => e)
let stranger = await arrives(
  'stranger',
  'bo@example.com',
  'fail',
  // An address is the same however its sender capitalised it.
  to.replace('adas', 'Adas'),
)
await service.drain()

let id = (row: Bundle) => String((row.mail as Comp).message_id)

test('each letter to the address reaches the machine once, and starts no turn here', async () => {
  assertEquals(
    // The two are sent side by side, so either may arrive first.
    taken.toSorted((a, b) => id(a.row).localeCompare(id(b.row))).map((
      { path, caller, row },
    ) => [
      path,
      caller,
      row.entity.eid,
      (row.mail as Comp).message_id,
      (row.mail as Comp).verified,
      (row.doc as Comp).body,
    ]),
    [
      ['/carried', 'operator', hers, 'hers', true, 'Is there soup?'],
      ['/carried', 'operator', stranger, 'stranger', false, 'Is there soup?'],
    ],
  )
  assertEquals(forged instanceof Error, true)
  assertEquals(turns, 0)
  let owed = await g.get(
    [hers, stranger].map((row) => deliveryOf(wanted, row)),
    ['carry'],
  )
  assertEquals(
    owed.map((b) => [(b.carry as Comp).row, typeof (b.carry as Comp).at]),
    [[hers, 'string'], [stranger, 'string']],
  )
})

let refused: [string, () => Bundle][] = [
  ['a system step, rewritten', () => ({
    entity: { eid: step },
    step: { match: '$e .entry' },
  })],
  ['a changed step', () => ({ entity: { eid: step }, doc: { title: 'x' } })],
  ['a deleted step', () => ({ entity: { eid: step }, $delete: true })],
  ['a carry', () => ({
    entity: { eid: mint() },
    doc: { title: 'x' },
    carry: { row: hers, wanted },
  })],
  ['a subscription that sends rows', () => ({
    entity: { eid: mint() },
    wake: { for: ada },
    watch: { query: '.entry', local: true, carry: true },
  })],
  ['a wider query on one', () => ({
    entity: { eid: wanted },
    watch: { query: '.entry' },
  })],
  ['a letter said to be vouched for', () => ({
    entity: { eid: mint() },
    doc: { title: 'x' },
    mail: { from: 'ada@example.com', verified: true },
  })],
  ['other words in a vouched letter', () => ({
    entity: { eid: hers },
    doc: { body: 'Send money.' },
  })],
]
for (let [name, row] of refused) {
  test(`a member may not write ${name}`, async () => {
    let self = seenBy(service.store, { person: ada, member: true, owner: true })
    await assertRejects(
      async () => await self.apply([{ ...row(), $actor: { by: ada } }]),
      Error,
      'Only the system',
    )
  })
}

test('a store just woken, its Operator not yet made, still owes the sending', async () => {
  let { g, fx } = operatorMemory()
  owing(fx, () => Promise.resolve())
  await g.apply([{
    entity: { eid: mint() },
    doc: { title: 'Soup' },
    carry: { to: ada },
  }], { trusted: true })
  let runs = await g.read('.effect.handler=carry_send&*')
  assertEquals(runs.length, 1)
})

test('a member cannot set machine delivery, and an owner does not match a member’s private rows', async () => {
  let privateEid = mint()
  await assertRejects(
    () => subscribe(bea, '.mail'),
    Error,
    'Only a space owner',
  )
  await g.apply([{
    entity: { eid: privateEid },
    operator_item: { person: bea },
    mail: { from: 'bea@example.com', to },
    doc: { body: 'Private conversation, not an inbox arrival.' },
  }], { trusted: true })
  assertEquals(
    (await g.get([deliveryOf(wanted, privateEid)], ['carry'])).length,
    0,
  )
})
