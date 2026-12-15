import { line, line as ql } from '@yaks/query'
import { textStatus } from '@yaks/platform/operator-sent'
import { markOf } from '@yaks/mail/sent'
import { afterAll, ok, test } from '@yaks/testing'
import { identityEid } from '@yaks/graph'
import {
  assert,
  assertEquals,
  assertRejects,
  assertStringIncludes,
} from '@std/assert'
import type { Item, Request } from '@yaks/model'
import type { D1Like } from '@yaks/d1'
import type { Binding } from '@yaks/cloudflare-mail'
import { d1 } from '../../packages/d1/testing.ts'
import { platform } from './testing.ts'
import { directoryOf } from './directory.ts'
import { declared } from './directory-fixture.ts'
import { connecting, ctxOf, ended } from './connections.ts'
import { credential } from '@yaks/connections'
import { reveal } from '@yaks/secrets'
import { replies } from '@yaks/phone'
import {
  callable,
  operatorMemory,
  operatorModel,
  operatorService,
} from './operator-testing.ts'
import { receive } from './operator-channels.ts'
import { signupTools, textControl } from './operator-signup.ts'
import { rootOf } from '@yaks/platform/operator-root'
import { lineBackfill, LINES } from './line-move.ts'
import { conversationOf, workOf } from './operator-host.ts'
import { listed as listing } from '@yaks/platform/operator-view'
import { updatesOf } from '@yaks/platform/operator-updates'
import { parseHTML } from 'linkedom'
import {
  answerText,
  campaignOf,
  chosen,
  lineDoor,
  lineSender,
  numbersOf,
  owned,
  phoneNumbers,
  phoneSend,
  repliesOf,
  textedFor,
} from './operator-line.ts'
import type { Ctx } from './tool.ts'

// A person connects their own voip.ms account, which holds two numbers that
// text, tells their Operator to text from the church line, their Operator
// texts someone for them from it, and once the person sends that line's
// texts to their Operator too, the text back comes into their one
// conversation (T-137987, T-151703). voip.ms is faked at the fetch it is
// called through, as an account whose numbers keep what setSMS says.
let { env } = platform('operator-line', {
  VAULT: d1() as unknown as D1Like,
  VAULT_KEY: btoa(String.fromCharCode(...new Uint8Array(32).fill(7))),
})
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
      phone: { number: '+12695550177' },
    },
    { entity: { eid }, space: { slug: 'jeff', store: 'jeff' } },
    {
      entity: { eid: crypto.randomUUID() },
      member: { person, space: eid, role: 'owner' },
    },
    {
      entity: { eid: '$kids' },
      app: { slug: 'kids', space: eid, store: 'jeff/kids', version: 1 },
      // Its store holds a form (@yaks/forms `form_held`): a stranger's text
      // to an inbound line is a sign-up.
      forms: {},
    },
  ],
}, owner)
let space = (await dir.at(eid))!
await declared(env, space, (await dir.app(space, 'kids'))!)
let held = { person, role: 'owner' as const, space: eid }
let letters: Parameters<Binding['send']>[0][] = []
env.MAIL = {
  send: (letter) => {
    letters.push(letter)
    return Promise.resolve({ messageId: `sent-${letters.length}` })
  },
} satisfies Binding

// voip.ms, as an account with a home number that mails its texts, a church
// line whose texts go to a URL of the church's own, and a fax that does not
// text.
let church = 'https://example.org/sms'
let dids = [{
  did: '2695550100',
  description: 'Home',
  sms_enabled: '1',
  sms_email: 'jeff@example.com',
  sms_email_enabled: '1',
  sms_forward_enabled: '0',
  sms_sipaccount: '4931',
  sms_sipaccount_enabled: '0',
  sms_url_callback_enabled: '0',
  sms_url_callback: '',
}, {
  did: '2695550111',
  description: 'Church line',
  sms_enabled: '1',
  sms_email: 'office@example.org',
  sms_email_enabled: '1',
  sms_forward_enabled: '0',
  sms_sipaccount: '',
  sms_sipaccount_enabled: '0',
  sms_url_callback_enabled: '1',
  sms_url_callback: church,
}, {
  did: '2695550122',
  description: 'Fax',
  sms_enabled: '0',
}] as Record<string, string>[]
let asked: URLSearchParams[] = []
let unavailable: (() => Promise<Response>) | undefined
let real = globalThis.fetch
afterAll(() => globalThis.fetch = real)
globalThis.fetch = (input, init) => {
  let url = new URL(input instanceof Request ? input.url : String(input))
  if (url.host != 'voip.ms') return real(input, init)
  let q = url.searchParams
  asked.push(q)
  if (unavailable) return unavailable()
  let ok = (more: object) =>
    Promise.resolve(Response.json({ status: 'success', ...more }))
  if (q.get('api_password') != 'pw') {
    return Promise.resolve(Response.json({ status: 'invalid_credentials' }))
  }
  let method = q.get('method')
  if (method == 'getDIDsInfo') return ok({ dids })
  if (method == 'setSMS') {
    let did = dids.find((d) => d.did == q.get('did'))!
    did.sms_url_callback_enabled = q.get('url_callback_enable')!
    did.sms_url_callback = q.get('url_callback')!
    return ok({})
  }
  return ok({ [method == 'sendSMS' ? 'sms' : 'mms']: 9000 + asked.length })
}
let of = (method: string) => asked.filter((q) => q.get('method') == method)

let page = (username: string, password: string) => {
  let form = new FormData()
  for (
    let [k, v] of Object.entries({
      do: 'add',
      integration: 'voipms',
      'key.username': username,
      'key.password': password,
    })
  ) {
    form.set(k, v)
  }
  return connecting(
    new Request('https://yaks.app/manage/connections?space=jeff'),
    env,
    space,
    { person, role: 'owner' },
    form,
  )
}
type Said = { say: string; no: boolean }
let unfilled = await page('jeff@example.com', '') as Said
let refused = await page('jeff@example.com', 'wrong') as Said
let connected = await page('jeff@example.com', 'pw') as Said
let pointedOnSave = of('setSMS').length
let [connection] = await ctxOf(env).graph.read(
  `.connection.integration=voipms&.secret.value&!refused&*`,
)
let numbers = await numbersOf(env, connection.entity.eid)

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
// What the writer of a text back is offered, in their own conversation.
let offered: Request['tools'] = []
let signupOffered: Request['tools'] = []
let memberOffered: Request['tools'] = []
let service = operatorService(
  env,
  held,
  operatorModel((req) => {
    let forked = /fork of (?:the|this) conversation/.test(
      JSON.stringify(req.items),
    )
    let last = req.items.at(-1)
    let items = forked
      ? last?.kind == 'result'
        ? reply('Texted Dr Alvarez about Tuesday at 3.')
        : call('phone_send', {
          to: '(269) 555-0142',
          name: 'Dr Alvarez',
          text: 'Does Tuesday at 3 work for his checkup?',
        })
      : said(req, /By text from [^:]*: Is the hall free/)
      ? (memberOffered = req.tools, reply('The hall is free Sunday.'))
      : said(req, /By text, signing up for a form:/)
      ? (signupOffered = req.tools,
        memberOffered = req.tools,
        reply('Which form would you like?'))
      : said(req, /By text from \+12695550142/)
      ? (offered = req.tools, reply('Thank you; I will tell Jeff.'))
      : said(req, /Texted Dr Alvarez/)
      ? reply('I texted Dr Alvarez; I will tell you what they say.')
      : last?.kind == 'result'
      ? reply('On it: texting Dr Alvarez.')
      : call('fork', { title: 'Text Dr Alvarez about Tuesday at 3' })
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

// The Operator's own tools, as its person's turn holds them.
let ctx = { env, dir, person } as unknown as Ctx
let numbered = phoneNumbers(env, ctx, space, store)
let setting = async (args: Record<string, unknown>) => {
  let listed = JSON.parse(await numbered.run(args) as string)
  await service.drain()
  return listed as Record<string, unknown>[]
}
let unchosen = await assertRejects(
  async () =>
    void await phoneSend(env, ctx, space, store).run({
      to: '2695550142',
      name: 'Dr Alvarez',
      text: 'Hi',
    }),
  Error,
)
let listedFirst = await setting({})
let outbound = await setting({ number: 'church line' })
let pointedOutbound = of('setSMS').length

await receive(
  store,
  { space: eid, person, channel: 'chat' },
  'Text Dr Alvarez at 269-555-0142 and ask if Tuesday at 3 works for my checkup',
)
await service.drain()
let [sent] = of('sendSMS').concat(of('sendMMS'))
let [kept] = await store.g.read('.operator_text&*')
let [fork] = await store.g.read(ql`.spawned.parent=${rootOf(eid, person)}`)
let ofFork = await conversationOf(store, '/at', fork.entity.eid)

// The church line's texts come to the Operator too.
let inbound = await setting({ number: '+12695550111', inbound: true })
let [pointed] = of('setSMS')
let callback = pointed.get('url_callback')!
let [keptChurch] = (await numbersOf(env, connection.entity.eid))
  .filter((n) => n.number == '+12695550111')

await setting({ number: 'Church line', inbound: false })

// voip.ms calls back the way its SMS URL callback fills its variables in.
let { voipms } = await owned(env)
let texted = (id: string, from: string, message: string) =>
  lineDoor(
    new Request(
      callback.replace('{ID}', id).replace('{FROM}', from)
        .replace('{TO}', '2695550111')
        .replace('{MESSAGE}', encodeURIComponent(message)),
    ),
    env,
    'voipms',
    voipms,
  )
let victim = crypto.randomUUID()
await dir.apply({
  entities: [{
    entity: { eid: victim },
    person: {},
    phone: { number: '+12695550142' },
  }],
}, owner)
let answered = await texted('77', '2695550142', 'Tuesday at 3 works for us.')
await service.drain()
// voip.ms's callback names no pictures, which their own account is asked for.
let pictured = of('getMediaMMS').map((q) => q.get('id'))
// A text as the Operator sends it: shown what Dr Alvarez was sent, then
// sent with the seen mark (@yaks/platform/operator-sent).
let send = async (call = crypto.randomUUID()) => {
  let tool = phoneSend(env, ctx, space, store)
  let args = {
    to: '2695550142',
    name: 'Dr Alvarez',
    text: 'Checking our appointment.',
  }
  let context = {
    call: { entity: { eid: call } },
    session: crypto.randomUUID(),
    entries: [],
  }
  let first = await tool.run(args, context)
  let seen = markOf(first)
  return seen ? await tool.run({ ...args, seen }, context) : first
}
await store.g.apply(textControl({
  id: 'other-line-stop',
  at: new Date().toISOString(),
  from: '+12695550142',
  to: '+12695550100',
  text: 'STOP',
  rcs: false,
  media: [],
}))
let sentCount = () => of('sendSMS').length + of('sendMMS').length
let beforeQueue = sentCount()
let status = async (id: string, unsend = false, author = person) =>
  JSON.parse(String(await textStatus(store.g, author).run({ id, unsend })))
let draftCall = crypto.randomUUID()
let draft = JSON.parse(String(await send(draftCall)))
let replay = JSON.parse(String(await send(draftCall)))
let otherWriter = await assertRejects(
  () => status(draft.id, true, victim),
  Error,
)
let withdrawn = await status(draft.id, true)
await service.drain()
let afterQueue = sentCount()
let otherLine = await send()
let beforeStop = (await store.g.read('.operator_request')).length
await texted('reply-stop', '2695550142', 'STOP')
let beforeBlocked = of('sendSMS').length + of('sendMMS').length
let stoppedSend: unknown
try {
  await send()
} catch (error) {
  stoppedSend = error
}
let afterBlocked = of('sendSMS').length + of('sendMMS').length
let [request] = await store.g.read(
  '.operator_request.channel=texted&.operator_request.address="+12695550142"&*',
)
let pending = crypto.randomUUID()
await store.g.apply([{
  entity: { eid: pending },
  operator_answer: { request: request.entity.eid, text: 'Queued before STOP' },
}])
await service.drain()
let [suppressed] = await store.g.get([pending])
let interrupted = await status(JSON.parse(String(otherLine)).id)
await texted('reply-quiet', '2695550142', 'Is anyone there?')
await service.drain()
let afterStop = (await store.g.read('.operator_request')).length
await texted('reply-start', '2695550142', 'START')
let resumed = await send()
await service.drain()
let completed = await status(JSON.parse(String(resumed)).id, true)
let stranger = await texted('78', '2695550199', 'Are we still on for golf?')
await service.drain()
await setting({ number: 'Church line', inbound: true })
await texted('new-signup', '2695550199', 'KIDS')
await service.drain()
let signupBack = of('sendSMS').find((t) =>
  t.get('message')?.startsWith('Which form')
)!
let beforeControl = (await store.g.read('.operator_request')).length
await texted('stop-signup', '2695550199', 'STOP')
await texted('stopped-signup', '2695550199', 'KIDS')
let whileStopped = (await store.g.read('.operator_request')).length
await texted('help-signup', '2695550199', 'HELP')
let helpBack = of('sendSMS').concat(of('sendMMS')).findLast((t) =>
  t.get('dst') == '2695550199'
)!
await texted('start-signup', '2695550199', 'START')
await texted('yes-signup', '2695550199', 'yes')
await service.drain()
let afterStart = (await store.g.read('.operator_request')).length
await texted('member', '2695550177', 'Is the hall free Sunday?')
await service.drain()
let memberBack = of('sendSMS').find((t) => t.get('dst') == '2695550177')!
// The line's own text, come back to it.
let heard = async () => [
  (await store.g.read('.operator_request')).length,
  of('sendSMS').length,
]
let beforeEcho = await heard()
let echoed = await texted('echo', '2695550111', 'Is the hall free Sunday?')
await service.drain()
let afterEcho = await heard()
let root = await conversationOf(store, '/at', rootOf(eid, person))
let writer = lineSender(connection.entity.eid, '+12695550111', '+12695550142')
let theirs = await conversationOf(store, '/at', rootOf(eid, writer))
let answeredBack = of('sendSMS').find((t) =>
  t.get('message')?.startsWith('Thank you')
)!
let { updates } = await updatesOf(store, person, eid)

let wrongNumber = await lineDoor(
  new Request(
    callback.replace('{ID}', 'wrong-line').replace('{FROM}', '2695550142')
      .replace('{TO}', '2695550100').replace('{MESSAGE}', 'forged'),
  ),
  env,
  'voipms',
  voipms,
)
let { seal } = await import('@yaks/platform/token')
let oldTicket = await seal(
  'line',
  { connection: connection.entity.eid },
  env.SESSION_SECRET!,
)
let oldCallback = await lineDoor(
  new Request(
    'https://yaks.app/voipms/' + oldTicket +
      '?id=old&from=2695550142&to=2695550111&message=forged',
  ),
  env,
  'voipms',
  voipms,
)

// And no longer: its callback goes back to the church's own.
await setting({ number: 'Church line', inbound: false })
let [, restored] = of('setSMS')
let forged = await lineDoor(
  new Request('https://yaks.app/voipms/e30.bm90LW91cnM?id=79&from=1&to=2'),
  env,
  'voipms',
  voipms,
)

// A retained account-number connection can answer before own_number rows exist.
let local = ctxOf(env).graph
let retained = await local.read(
  line`.own_number.connection=${connection.entity.eid}&*`,
)
let previousAccount = (connection.connection as { account: string }).account
await local.apply([
  { entity: connection.entity, connection: { account: '+12695550111' } },
  ...retained.map((row) => ({ entity: row.entity, own_number: null })),
])
await answerText(env, space, {
  address: '+12695550198',
  reply_to: '+12695550111',
}, 'Legacy signup answer')
let legacyAnswer = of('sendSMS').at(-1)!
let pointedBeforeRead = of('setSMS').length
let legacyListed = JSON.parse(await numbered.run({}) as string) as {
  number: string
}[]
let legacyKept = await numbersOf(env, connection.entity.eid)
let pointedByRead = of('setSMS').length - pointedBeforeRead
await local.apply([
  {
    entity: connection.entity,
    connection: { account: previousAccount },
  },
  ...retained.map((row) => ({
    entity: row.entity,
    own_number: row.own_number,
  })),
])

// The home number's 10DLC campaign, once voip.ms approved it.
let home = (listed: Record<string, unknown>[]) =>
  listed.find((n) => n.number == '+12695550100')
let uncampaigned = home(await setting({}))
let campaigned = home(
  await setting({ number: '+12695550100', campaign: 'CX7Y2ZQ' }),
)
await page('jeff@example.com', 'pw')
let campaignRelisted = await campaignOf(env, '+12695550100')
await setting({ number: '+12695550100', campaign: '' })
let campaignTaken = await campaignOf(env, '+12695550100')
let worded = home(
  await setting({
    number: '+12695550100',
    replies: { start: 'Oak Hall: Welcome.', help: 'Oak Hall: Call us.' },
  }),
)
await setting({ number: '+12695550100', replies: { help: '' } })
let reworded = await repliesOf(env, '+12695550100')

// A retained Operator upgrades its callbacks without a settings edit.
let upgrade = operatorMemory()
let receipts = new Map<string, string>()
let upgrading = {
  ...upgrade,
  marks: {
    get: (key: string) => receipts.get(key),
    set: (key: string, value: string) => void receipts.set(key, value),
  },
}
let settingId = identityEid('operator_line', [
  connection.entity.eid,
  '+12695550111',
])
await upgrade.g.apply([{
  entity: { eid: settingId },
  operator_line: {
    connection: connection.entity.eid,
    number: '+12695550111',
    inbound: true,
  },
}, {
  entity: { eid: crypto.randomUUID() },
  operator_session: { space: eid, person },
}])
let did = dids.find((d) => d.did == '2695550111')!
did.sms_url_callback = 'https://yaks.app/voipms/' + oldTicket
let upgradeStart = of('setSMS').length
let firstUpgrade = await lineBackfill(upgrading, env)
let upgraded = did.sms_url_callback
let upgradeDone = await lineBackfill(upgrading, env)
let upgradeAgain = await lineBackfill(upgrading, env)
let upgradeMark = receipts.get(LINES)
let upgradeWrites = of('setSMS').length - upgradeStart
let { opened } = await import('@yaks/platform/token')
let upgradedClaims = await opened(
  'line',
  new URL(upgraded).pathname.slice('/voipms/'.length),
  env.SESSION_SECRET!,
)
// Before explicit settings existed the account itself named its inbound line.
let editor = crypto.randomUUID()
await dir.apply({
  entities: [
    { entity: { eid: editor }, person: {} },
    {
      entity: { eid: crypto.randomUUID() },
      member: { person: editor, space: eid, role: 'editor' },
    },
  ],
}, owner)
await upgrade.g.apply([{ entity: { eid: settingId }, $delete: true }])
await local.apply([{
  entity: connection.entity,
  connection: { account: '+12695550111', owner: editor },
}])
did.sms_url_callback = 'https://yaks.app/voipms/' + oldTicket
receipts.clear()
let legacyUpgrade = await lineBackfill(upgrading, env)
let legacyCallback = did.sms_url_callback
await local.apply([{
  entity: connection.entity,
  connection: { account: previousAccount, owner: person },
}])

test('retained inbound callbacks upgrade once to number-bound tickets without a settings edit', () => {
  assertEquals([firstUpgrade, upgradeDone, upgradeAgain], [true, false, false])
  assertEquals(upgradeWrites, 1)
  assertEquals(upgradeMark, 'done')
  assertEquals(upgradedClaims, {
    connection: connection.entity.eid,
    number: '+12695550111',
  })
  assertEquals([legacyUpgrade, legacyCallback], [true, upgraded])
  assertEquals(keptChurch.callback, church)
})

test('a voip.ms connection is checked and lists every number on the account, changing none', () => {
  assertEquals(unfilled, { say: 'Fill in API password first.', no: true })
  assertEquals(refused.no, true)
  assertStringIncludes(refused.say, 'username or API password')
  assertEquals(connected, {
    say:
      'Connected +12695550100 (Home), +12695550111 (Church line). Tell your Operator which number to text from, and whether texts to it should come to your Operator. Nothing about a number changes until you do.',
    no: false,
  })
  assertEquals(pointedOnSave, 0)
  assertEquals(
    numbers.map((n) => [n.number, n.label, n.sms, n.callback]).sort(),
    [
      ['+12695550100', 'Home', true, undefined],
      ['+12695550111', 'Church line', true, church],
      ['+12695550122', 'Fax', false, undefined],
    ],
  )
})

test('the author can withdraw a queued phone_send as a draft before the carrier is contacted', () => {
  assertEquals(replay, draft)
  assertEquals(draft.delivery.state, 'pending')
  assertEquals(draft.delivery.canWithdraw, true)
  assertStringIncludes(otherWriter.message, 'No such text')
  assertEquals(withdrawn.draft.body, 'Checking our appointment.')
  assertEquals(afterQueue, beforeQueue)
})

test('a STOP reaching the queue before handoff prevents delivery, while a sent text cannot be withdrawn', () => {
  assertEquals(interrupted.delivery.state, 'failed')
  assertEquals(completed.delivery.state, 'done')
  assertEquals(completed.draft, undefined)
  assertEquals(completed.delivery.canWithdraw, false)
})

test('phone_send refuses a recipient who replied STOP before calling the provider', () => {
  assertEquals((stoppedSend as { code?: string })?.code, 'blocked')
  assertEquals(afterBlocked, beforeBlocked)
})

test('a reply-only line keeps STOP without asking the model and suppresses queued replies', () => {
  assertEquals(afterStop, beforeStop)
  ok(suppressed.bounced)
  assertEquals(suppressed.delivered, undefined)
})

test('phone_send honours START and scopes STOP to the sending number', () => {
  for (let sent of [otherLine, resumed]) {
    assertEquals(JSON.parse(sent as string).to, '+12695550142')
  }
})

test('the Operator texts from no number until one is chosen, and an outbound one keeps its callback', () => {
  assertStringIncludes(unchosen.message, 'not chosen which of their numbers')
  assertEquals(listedFirst.map((n) => [n.number, n.outbound, n.inbound]), [
    ['+12695550100', false, false],
    ['+12695550111', false, false],
    ['+12695550122', false, false],
  ])
  assertEquals(
    outbound.find((n) => n.number == '+12695550111'),
    {
      number: '+12695550111',
      label: 'Church line',
      sms: true,
      outbound: true,
      inbound: false,
    },
  )
  assertEquals(pointedOutbound, 0)
})

test('an inbound number has its callback pointed here, keeping how texts reach the person, and put back once it is not', () => {
  assertEquals(
    inbound.find((n) => n.number == '+12695550111')?.inbound,
    true,
  )
  assert(callback.startsWith('https://yaks.app/voipms/'))
  assertStringIncludes(
    callback,
    '?id={ID}&from={FROM}&to={TO}&message={MESSAGE}',
  )
  assertEquals(
    Object.fromEntries(
      [
        'did',
        'email_enabled',
        'email_address',
        'url_callback_enable',
        'url_callback_retry',
      ]
        .map((k) => [k, pointed.get(k)]),
    ),
    {
      did: '2695550111',
      email_enabled: '1',
      email_address: 'office@example.org',
      url_callback_enable: '1',
      url_callback_retry: '1',
    },
  )
  assertEquals(keptChurch.callback, church)
  assertEquals(
    [restored.get('did'), restored.get('url_callback_enable')],
    ['2695550111', '1'],
  )
  assertEquals(restored.get('url_callback'), church)
  assertEquals(upgradeStart, 4)
})

test('a text an inbound number sent itself is answered to the provider and asks the Operator nothing', async () => {
  assertEquals([echoed.status, await echoed.text()], [200, 'ok'])
  assertEquals(afterEcho, beforeEcho)
})

test('a connection saved before numbers were listed is used both ways on the number it took', async () => {
  let line = { entity: { eid: 'c' }, connection: { account: '+12695550100' } }
  assertEquals(await chosen({ read: () => Promise.resolve([]) }, line), [
    { connection: 'c', number: '+12695550100', outbound: true, inbound: true },
  ])
  assertEquals(
    await chosen({ read: () => Promise.resolve([]) }, {
      entity: { eid: 'c' },
      connection: { account: 'jeff@example.com' },
    }),
    [],
  )
})

test("a fork's text goes from the person's own number, signed as their assistant, and is kept", () => {
  assertEquals(sent.get('did'), '2695550111')
  assertEquals(sent.get('dst'), '2695550142')
  assertEquals(sent.get('api_username'), 'jeff@example.com')
  assertEquals(
    sent.get('message'),
    `Does Tuesday at 3 work for his checkup?\n\n${
      textedFor(space, 'Jeff Peterson')
    }`,
  )
  let text = kept.text as Record<string, unknown>
  assertEquals([
    (kept.operator_text as { person: string }).person,
    text.from,
    text.to,
  ], [
    person,
    '+12695550111',
    '+12695550142',
  ])
  assertStringIncludes(ofFork.html, 'Texted Dr Alvarez')
})

test('a helper is listed as one, and the step that started it opens its conversation where it is viewed', async () => {
  let helper = fork.entity.eid
  let listed = await workOf(store, eid, person, () => Promise.resolve('Jeff'))
  assertEquals(
    listed.filter((w) => w.from).map((w) => [w.open, w.from]),
    [[helper, 'Conversation with Jeff']],
  )
  assertStringIncludes(
    listing(listed, (w) => w.open),
    'Helper of the conversation with Jeff',
  )
  let link = (html: string) =>
    parseHTML(html).document
      .querySelector(`a[href$="/${helper}"]`)?.getAttribute('href')
  assertEquals(link(root.html), `/at/${helper}`)
  let admin = await conversationOf(store, '/at', rootOf(eid, person), {
    opens: '/admin/x/operator',
  })
  assertEquals(link(admin.html), `/admin/x/operator/${helper}`)
})

test("a text back is answered in its writer's own conversation, with only their permissions, and told to the person it was sent for; anyone else's stays theirs", async () => {
  assertEquals([answered.status, await answered.text()], [200, 'ok'])
  assertEquals(pictured, ['77'])
  assertEquals([stranger.status, await stranger.text()], [200, 'ok'])
  assert(writer && writer != person && writer != victim)
  assertEquals(await dir.phoneAt(writer), null)
  assertEquals(await dir.phoned('+12695550142'), victim)
  assertStringIncludes(theirs.html, 'Tuesday at 3 works for us.')
  assertStringIncludes(theirs.html, 'Thank you; I will tell Jeff.')
  let names = offered.map((t) => t.name)
  for (let door of ['phone_send', 'text_send', 'mail_send', 'memory_recall']) {
    assertEquals(names.includes(door), false, door)
  }
  // Its reads reach none of the Operator's own conversations.
  assert(!JSON.stringify(offered).includes('your conversations'))
  assertEquals(answeredBack.get('did'), '2695550111')
  assertEquals(answeredBack.get('dst'), '2695550142')
  // The Operator's text to this number was signed; its answer is not.
  assertEquals(answeredBack.get('message'), 'Thank you; I will tell Jeff.')
  assertStringIncludes(root.html, 'A reply to a text')
  assertStringIncludes(root.html, '+12695550142 replied')
  assertStringIncludes(root.html, 'Tuesday at 3 works for us.')
  assertEquals(root.html.includes('Thank you; I will tell Jeff.'), false)
  let words = 'Tuesday at 3 works for us.'
  // The reply, and the answer to the words Jeff left the chat after, once.
  assertEquals(updates.map((u) => [u.subject, u.words]), [[
    '+12695550142 replied to the text you sent them',
    words,
  ], [
    'Reply to “Text Dr Alvarez at 269-555-0142 and ask if Tuesday at 3 works for my checkup”',
    'Texted Dr Alvarez about Tuesday at 3.',
  ]])
  assertEquals(
    letters.filter((l) => l.text?.includes(words)).map((l) => l.to),
    ['jeff@example.com'],
  )
  assert(!root.html.includes('golf') && !theirs.html.includes('golf'))
  assertEquals(forged.status, 403)
  assertEquals(wrongNumber.status, 403)
  assertEquals(oldCallback.status, 403)
})

test("a text back from one of the fleet's numbers is a test account's, and a stranger's is a person's", async () => {
  let fleet = await texted('79', '2692383446', 'checks: a live check')
  assertEquals([fleet.status, await fleet.text()], [200, 'ok'])
  let sender = (from: string) =>
    dir.tested(lineSender(connection.entity.eid, '+12695550111', from))
  assertEquals(
    [await sender('+12692383446'), await sender('+12695550199')],
    [true, false],
  )
})

test('a voip.ms key kept as its email and password joined by a colon is read as its fields, and kept as them', async () => {
  let c = ctxOf(env)
  let [line] = await c.graph.read(
    `.connection.integration=voipms&.secret.value&!refused&*`,
  )
  let name = String((line.secret as Record<string, unknown>).name)
  await c.graph.apply([{
    entity: { eid: line.entity.eid },
    secret: { name, value: 'jeff@example.com:pw:with-colon' },
  }])
  assertEquals(
    await credential(c, line.entity.eid, 'username'),
    'jeff@example.com',
  )
  assertEquals(
    await credential(c, line.entity.eid, 'password'),
    'pw:with-colon',
  )
  assertEquals(
    JSON.parse((await reveal(c.vault, name, { env: () => undefined }))!),
    { username: 'jeff@example.com', password: 'pw:with-colon' },
  )
})

test('a fresh text to the chosen voip.ms inbound number reaches only sign-up tools, and keywords preserve its opt-out', () => {
  assertEquals(
    signupOffered.map((t) => t.name).sort(),
    signupTools(env, space, '', '').map((t) => t.name).sort(),
  )
  assertEquals(signupBack.get('did'), '2695550111')
  assertEquals(signupBack.get('dst'), '2695550199')
  assertEquals(whileStopped, beforeControl)
  assertEquals(afterStart, beforeControl + 1)
})

test("a keyword's answer on a space's line is the number's words exactly, unsigned", () => {
  assertEquals(helpBack.get('did'), '2695550111')
  assertEquals(
    helpBack.get('message'),
    replies(space.title || space.slug).help,
  )
})

test('a legacy voip.ms account-number connection answers without own_number rows', () => {
  assertEquals(legacyAnswer.get('did'), '2695550111')
  assertEquals(legacyAnswer.get('dst'), '2695550198')
  assertStringIncludes(legacyAnswer.get('message')!, 'Legacy signup answer')
})

test('the Operator lists the numbers of a connection saved before numbers were listed, changing none', () => {
  let all = ['+12695550100', '+12695550111', '+12695550122']
  assertEquals(legacyListed.map((n) => n.number).sort(), all)
  assertEquals(legacyKept.map((n) => n.number).sort(), all)
  assertEquals(pointedByRead, 0)
})

test("an inbound customer callback claiming a member's phone stays a sign-up without their seat", async () => {
  ok(!callable({ tools: memberOffered }).includes('phone_numbers'))
  ok(callable({ tools: memberOffered }).some((n) => n.startsWith('signup_')))
  let [request] = await store.g.read(
    '.operator_request.address="+12695550177"&*',
  )
  let sender = (request.operator_request as { person: string }).person
  assert(sender != person)
  assertEquals(await dir.phoneAt(sender), null)
  assertEquals(memberBack.get('did'), '2695550111')
  assertEquals(memberBack.get('dst'), '2695550177')
})

test("a number's 10DLC campaign is recorded alone, kept when the account is listed again, and taken away", () => {
  assertEquals(campaigned, { ...uncampaigned, campaign: 'CX7Y2ZQ' })
  assertEquals(campaignRelisted, 'CX7Y2ZQ')
  assertEquals(campaignTaken, null)
})

test("a number's keyword replies are recorded alone, and one emptied falls back to the default", () => {
  assertEquals(worded, {
    ...uncampaigned,
    replies: { start: 'Oak Hall: Welcome.', help: 'Oak Hall: Call us.' },
  })
  assertEquals(reworded, { start: 'Oak Hall: Welcome.' })
})

// Last, since it ends the connection every test above reads.
test("disconnecting a person's own voip.ms account puts back its callbacks and asks voip.ms nothing else", async () => {
  let c = ctxOf(env)
  // The key the test above changed, as voip.ms takes it.
  let name = String((connection.secret as Record<string, unknown>).name)
  await c.graph.apply([{
    entity: connection.entity,
    secret: { name, value: 'jeff@example.com:pw' },
  }])
  let did = dids.find((d) => d.did == '2695550111')!
  did.sms_url_callback_enabled = '1'
  did.sms_url_callback = callback
  let from = asked.length
  await ended(env, connection.entity.eid)
  let methods = asked.slice(from).map((q) => q.get('method'))
  assertEquals(methods, ['getDIDsInfo', 'getDIDsInfo', 'setSMS'])
  assertEquals(
    [did.sms_url_callback_enabled, did.sms_url_callback],
    ['1', church],
  )
  ok(!dids.some((d) => d.sms_url_callback?.startsWith('https://yaks.app/')))
})

test('disconnect revokes a voip.ms credential during an outage and drops texts sent to the old callback', async () => {
  assertEquals((await page('jeff@example.com', 'pw') as Said).no, false)
  let c = ctxOf(env)
  let [row] = await c.graph.read(
    '.connection.integration=voipms&.secret.value&!refused&*',
  )
  await setting({ number: '+12695550111', inbound: true })
  let callback = dids.find((d) => d.did == '2695550111')!.sms_url_callback
  let form = new FormData()
  form.set('do', 'disconnect')
  form.set('connection', row.entity.eid)
  let first = asked.length
  let accessAtAttempt: unknown
  unavailable = async () => {
    accessAtAttempt = [
      await c.vault.read(row.entity.eid),
      await c.graph.read(line`.entity.eid=${row.entity.eid}&.connection`),
    ]
    return new Response(null, { status: 503 })
  }
  let out
  try {
    out = await connecting(
      new Request('https://yaks.app/manage/connections?space=jeff'),
      env,
      space,
      held,
      form,
    ) as Said
  } finally {
    unavailable = undefined
  }
  assertEquals(out.no, false, out.say)
  assertStringIncludes(out.say, '(269) 555-0111')
  assert(!out.say.includes('(269) 555-0100'))
  assertStringIncludes(out.say, 'voip.ms')
  assertStringIncludes(out.say, 'drops')
  assertEquals(accessAtAttempt, [undefined, []])
  assertEquals(asked.slice(first).map((q) => q.get('method')), ['getDIDsInfo'])
  assertEquals(await c.vault.read(row.entity.eid), undefined)
  assertEquals(
    (await c.vault.trash()).filter((s) => s.eid == row.entity.eid),
    [],
  )

  let from = '+12695550155'
  let sender = lineSender(row.entity.eid, '+12695550111', from)
  let delivered = await lineDoor(
    new Request(
      callback.replace('{ID}', 'disconnected').replace('{FROM}', from.slice(2))
        .replace('{TO}', '2695550111').replace(
          '{MESSAGE}',
          'A text after disconnect',
        ),
    ),
    env,
    'voipms',
    voipms,
  )
  assertEquals(await delivered.text(), 'ok')
  assertEquals(await c.graph.read(line`.entity.eid=${sender}&.person`), [])
})
