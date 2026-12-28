import { receive } from '@yaks/operator/operator-receive'
import { afterAll, test } from '@yaks/testing'
import { line } from '@yaks/query'
import { assert, assertEquals, assertStringIncludes } from '@std/assert'
import type { Item, Request as Asked } from '@yaks/model'
import type { D1Like } from '@yaks/d1'
import { brokerKey, registration } from '@yaks/connections'
import { counting } from '../../packages/d1/testing.ts'
import { platform, signedInAs } from './testing.ts'
import { directoryOf } from './directory.ts'
import { callback, connecting, connectionsOf } from './connections.ts'
import { CALLBACK } from '@yaks/connections/connection-reads'
import { KERNEL } from '@yaks/store/meta'
import { meta } from './speaks.ts'
import { callable, operatorModel } from '@yaks/operator/operator-in-memory'
import { hostedOperatorService } from './testing.ts'
import { operatorContext } from './operator-lent.ts'
import { listCommands, runCommand } from './declared.ts'
import { apiCall, integrationsTold } from './operator-rooms.ts'
import { spansOf, tallying, traced } from '@yaks/workerd/hops'
import {
  eventBody,
  labelIds,
  letterOf,
  mailedFor,
  messageOf,
  READS,
} from '@yaks/connections/google-tools'
import { googleTold, googleTools } from './operator-google.ts'

let operatorService = await hostedOperatorService()

// A person connects their Google Calendar and Gmail from their connections
// page, and their Operator reads their calendar, adds to it and sends mail
// from their address in a conversation (T-138751). Calendar and Gmail are
// signed in through Nango (D-151626), and their tokens still go straight to
// Google. Google and
// Nango are faked at the fetch they are called through.
let SECRET = 'operator-google'
let vault = counting()
let { env, settled } = platform(SECRET, {
  VAULT: vault.db as unknown as D1Like,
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
    },
    { entity: { eid }, space: { slug: 'jeff', store: 'jeff' } },
    {
      entity: { eid: crypto.randomUUID() },
      member: { person, space: eid, role: 'owner' },
    },
  ],
}, owner)
await meta(env).apply(
  [
    registration('google', { id: 'yaks', secret: 's' }),
    brokerKey('nango', 'nk'),
  ],
  KERNEL,
)
let space = (await dir.at(eid))!
let held = { person, role: 'owner' as const, space: eid }

// Google: its token door, the calendar and Gmail.
let asked: Request[] = []
let limited = false
let real = globalThis.fetch
afterAll(() => globalThis.fetch = real)
let id_token = `e30.${
  btoa(JSON.stringify({ email: 'jeff@example.com' })).replace(/=+$/, '')
}.sig`
// Nango: the sign-ins it was asked for, by integration, as their sessions'
// tags, which the person finished there. Calendar's token is A1, Gmail's G1.
let signing = new Map<string, Record<string, string>>()
let nango = async (r: Request, url: URL) => {
  if (r.method == 'POST') {
    let asked = await r.json()
    signing.set(asked.allowed_integrations[0], asked.tags)
    return Response.json({
      data: { connect_link: 'https://connect.nango.dev/?session_token=s' },
    })
  }
  if (url.pathname == '/connections') {
    let integration = url.searchParams.get('integrationId')!
    let tags = signing.get(integration)
    return Response.json({
      connections: tags
        ? [{
          connection_id: `n-${integration}`,
          provider_config_key: integration,
          tags,
        }]
        : [],
    })
  }
  let mail = url.searchParams.get('provider_config_key') == 'google-mail'
  return Response.json({
    connection_config: { emailAddress: 'jeff@example.com' },
    credentials: {
      access_token: mail ? 'G1' : 'A1',
      expires_at: new Date(Date.now() + 3_600_000).toISOString(),
      raw: {
        scope: mail
          ? `${READS[0]} openid email`
          : 'https://www.googleapis.com/auth/calendar',
      },
    },
  })
}
globalThis.fetch = (input, init) => {
  let r = new Request(input, init)
  let url = new URL(r.url)
  if (url.host == 'api.nango.dev') return nango(r, url)
  if (!url.host.endsWith('googleapis.com')) return real(r)
  asked.push(r.clone())
  if (url.host == 'oauth2.googleapis.com') {
    return Promise.resolve(
      Response.json({ access_token: 'A1', refresh_token: 'R1', id_token }),
    )
  }
  if (limited && url.pathname.endsWith('/messages/send')) {
    return Promise.resolve(new Response(null, { status: 429 }))
  }
  if (url.pathname.endsWith('/events') && r.method == 'GET') {
    return Promise.resolve(Response.json({
      timeZone: 'America/Detroit',
      items: [{
        id: 'e1',
        summary: 'Standup',
        creator: {
          self: true,
          email: 'jeff@example.com',
          displayName: 'Jeff from Calendar',
        },
        start: { dateTime: '2026-11-10T09:00:00-05:00' },
        end: { dateTime: '2026-11-10T09:15:00-05:00' },
      }],
    }))
  }
  if (url.pathname.endsWith('/labels')) {
    return Promise.resolve(Response.json(
      r.method == 'POST' ? { id: 'Label_2', name: 'Bulletin' } : {
        labels: [
          { id: 'INBOX', name: 'INBOX', type: 'system' },
          { id: 'Label_1', name: 'Church', type: 'user' },
        ],
      },
    ))
  }
  if (url.pathname.endsWith('/freeBusy')) {
    return Promise.resolve(Response.json({
      calendars: {
        primary: {
          busy: [{
            start: '2026-11-10T14:00:00Z',
            end: '2026-11-10T14:15:00Z',
          }],
        },
      },
    }))
  }
  if (url.pathname.endsWith('/acl')) {
    return Promise.resolve(Response.json({
      error: {
        code: 403,
        message: 'Request had insufficient authentication scopes.',
        status: 'PERMISSION_DENIED',
      },
    }, { status: 403 }))
  }
  if (url.pathname.endsWith('/calendarList/primary')) {
    return Promise.resolve(Response.json({ timeZone: 'America/Detroit' }))
  }
  if (url.pathname.endsWith('/events')) {
    return r.json().then((e) => Response.json({ id: 'e2', ...e }))
  }
  return Promise.resolve(Response.json({ id: 'm1' }))
}
let to = (path: string) => asked.filter((r) => r.url.includes(path))

// Connected from the connections page: Connect, then back from Google, or
// sent to Nango, which keeps the person.
let connect = async (integration: string) => {
  let form = new FormData()
  form.set('do', 'add')
  form.set('integration', integration)
  let went = await connecting(
    new Request(
      `https://yaks.app/manage/jeff/connections?enable=${integration}`,
    ),
    env,
    space,
    { person, role: 'owner' },
    form,
  ) as Response
  let state = new URL(went.headers.get('location') ?? 'x:').searchParams.get(
    'state',
  )
  if (!state) return went
  return callback({
    env,
    req: new Request(`https://yaks.app${CALLBACK}?code=C&state=${state}`, {
      headers: { cookie: await signedInAs(env, person) },
    }),
    path: CALLBACK,
    space: null,
  })
}

let reply = (text: string): Item[] => [{ kind: 'assistant', text }]
let call = (name: string, args: unknown): Item[] => [{
  kind: 'call',
  id: crypto.randomUUID(),
  name,
  args: JSON.stringify(args),
}]
// The fork adds the dentist, emails the office, then reads the calendar.
// Reading invitations anyone can send takes none of its tools away (T-1902).
let steps = [
  call('calendar_add', {
    title: 'Dentist',
    start: '2026-11-10T15:00',
    end: '2026-11-10T16:00',
  }),
  call('gmail_send', {
    to: ['front@dentist.example'],
    subject: 'Tuesday at 3',
    text: 'Jeff will see you Tuesday at 3.',
  }),
  call('calendar_events', {
    from: '2026-11-10T00:00:00-05:00',
    to: '2026-11-11T00:00:00-05:00',
  }),
]
let requests: Asked[] = []
let service = operatorService(
  env,
  held,
  operatorModel((req) => {
    requests.push(req)
    let forked = /fork of (?:the|this) conversation/.test(
      JSON.stringify(req.items),
    )
    let last = req.items.at(-1)
    let done = req.items.filter((i) => i.kind == 'result').length
    let items = !forked
      ? last?.kind == 'user' && /calendar/.test(last.text)
        ? last.text.includes('dentist')
          ? call('fork', { title: 'Book the dentist Tuesday at 3' })
          : reply('Connect it and I will.')
        : reply('Booked, and told the office.')
      : steps[done] ?? reply('Booked the dentist and emailed the office.')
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

vault.reset()
await receive(
  store,
  { space: eid, person, channel: 'chat' },
  'Can you see my calendar?',
)
await service.drain()
let beforeTrips = vault.hops().trips
let before = requests.splice(0)
let back = [await connect('google-calendar'), await connect('gmail')]
// Read their connections after approval, as a person returning from Nango
// would. The conversation deliberately does not wait for slow brokers.
await connectionsOf(env, space, person)
await receive(
  store,
  { space: eid, person, channel: 'chat' },
  'Put the dentist on my calendar Tuesday at 3 to 4, and email the front desk at front@dentist.example that I will be there.',
)
await service.drain()
await settled()
let names = callable

test('before they connect, the Operator is told where to and cannot send through Google', () => {
  let [first] = before
  assertStringIncludes(
    first.instructions!,
    '- Google Calendar: not connected. They connect it at https://yaks.app/manage/jeff/connections#google-calendar',
  )
  assertStringIncludes(first.instructions!, '- Gmail: not connected.')
  assert(
    !names(first).some((n) =>
      /^(calendar_|gmail_(send|draft|read|label))/.test(n)
    ),
  )
  assertEquals(beforeTrips, 0)
})

test('connected from the page, each names its account, and the Operator uses both in a conversation', async () => {
  assertEquals(back.map((r) => r!.headers.get('location')), [
    'https://connect.nango.dev/?session_token=s',
    'https://connect.nango.dev/?session_token=s',
  ])
  let fork = requests.find((r) =>
    /fork of (?:the|this) conversation/.test(JSON.stringify(r.items))
  )!
  assertStringIncludes(
    fork.instructions!,
    '- Gmail (gmail), as jeff@example.com: https://gmail.googleapis.com/gmail/v1, reference https://developers.google.com/workspace/gmail/api/reference/rest',
  )
  assertStringIncludes(
    fork.instructions!,
    '- Google Calendar (google-calendar)',
  )
  assert(!fork.instructions!.includes('Gmail: not connected'))
  assertEquals(
    ['calendar_events', 'calendar_add', 'gmail_send', 'gmail_read'].map((n) =>
      names(fork).includes(n)
    ),
    [true, true, true, true],
  )
  let read = requests.filter((r) =>
    /fork of (?:the|this) conversation/.test(JSON.stringify(r.items))
  ).at(-1)!
  assertEquals(
    ['calendar_events', 'calendar_add', 'gmail_send'].map((n) =>
      names(read).includes(n)
    ),
    [true, true, true],
  )
  let [events] = to('/calendars/primary/events?')
  assertEquals(events.headers.get('authorization'), 'Bearer A1')
  assertEquals(
    new URL(events.url).searchParams.get('timeMin'),
    '2026-11-10T05:00:00.000Z',
  )
  let [added] = to('/calendars/primary/events').filter((r) =>
    r.method == 'POST'
  )
  assertEquals((await added.json()).start, {
    dateTime: '2026-11-10T15:00',
    timeZone: 'America/Detroit',
  })
  let [sent] = to('/gmail/v1/users/me/messages/send')
  assertEquals(sent.headers.get('authorization'), 'Bearer G1')
  let raw = (await sent.json()).raw as string
  let letter = atob(raw.replaceAll('-', '+').replaceAll('_', '/'))
  assertStringIncludes(
    letter,
    'To: front@dentist.example\r\nSubject: Tuesday at 3',
  )
  let body = atob(letter.split('\r\n\r\n')[1].replaceAll('\r\n', ''))
  assertStringIncludes(
    new TextDecoder().decode(Uint8Array.from(body, (c) => c.charCodeAt(0))),
    `Jeff will see you Tuesday at 3.\n\n${mailedFor(space, 'Jeff Peterson')}`,
  )
})

test('Gmail can withdraw a rate-limited email and replay its call without another send', async () => {
  let ctx = await operatorContext(env, { person }, space)
  let tools = await googleTools(env, ctx, space)
  let caller = {
    session: crypto.randomUUID(),
    call: { entity: { eid: crypto.randomUUID() } },
    entries: () => Promise.resolve([]),
  }
  let run = async (name: string, args: Record<string, unknown>) =>
    JSON.parse(
      String(await tools.find((t) => t.name == name)!.run(args, caller)),
    )
  let letter = {
    to: ['one@example.com', 'two@example.com'],
    cc: ['three@example.com'],
    subject: 'A note',
    text: '*Plain* text',
  }
  let sends = () => to('/messages/send').length
  let before = sends()
  limited = true
  try {
    let saved = await run('gmail_send', letter)
    assertEquals(saved.state, 'pending')
    assertEquals(saved.id, undefined)
    await settled()
    let lookup = { letter: saved.letter }
    let waiting = await run('gmail_delivery', lookup)
    assertEquals([waiting.state, waiting.canWithdraw], ['waiting', true])
    let withdrawn = await run('gmail_unsend', lookup)
    assertEquals(withdrawn.to, letter.to)
    assertEquals(withdrawn.draft.cc, letter.cc)
    assertStringIncludes(withdrawn.draft.text, letter.text)
    assertEquals(withdrawn.canWithdraw, false)
    assertEquals(await run('gmail_send', letter), withdrawn)
    await settled()
    assertEquals(sends() - before, 1)
  } finally {
    limited = false
  }
})

test('Gmail confirms its message id, and a late withdrawal leaves it sent', async () => {
  let ctx = await operatorContext(env, { person }, space)
  let tools = await googleTools(env, ctx, space)
  let run = async (name: string, args: Record<string, unknown>) =>
    JSON.parse(String(await tools.find((t) => t.name == name)!.run(args)))
  let { letter } = await run('gmail_send', {
    to: ['one@example.com'],
    subject: 'Hi',
    text: 'Hello!',
  })
  await settled()
  let delivered = await run('gmail_delivery', { letter })
  assertEquals([delivered.state, delivered.id, delivered.canWithdraw], [
    'done',
    'm1',
    false,
  ])
  assertEquals(await run('gmail_unsend', { letter }), delivered)
})

test('an unavailable account lookup withholds Google tools without stopping instructions', async () => {
  let ctx = await operatorContext(env, { person }, space)
  let missing = {
    ...ctx,
    dir: {
      ...ctx.dir,
      role: () => Promise.reject(new Error('directory unavailable')),
    },
  }
  assert(
    !(await googleTools(env, missing, space)).some((tool) =>
      tool.name == 'gmail_send'
    ),
  )
  assertStringIncludes(await googleTold(env, missing, space), 'unavailable')
  assertStringIncludes(
    await integrationsTold(env, missing, space),
    'unavailable',
  )
})

test('reading, drafting and labelling mail are offered by what the connection was granted', async () => {
  let ctx = await operatorContext(env, { person }, space)
  let offered = (await googleTools(env, ctx, space)).map((t) => t.name)
  for (let name of ['gmail_read', 'gmail_draft', 'gmail_label']) {
    assert(offered.includes(name), name)
  }
})

test('a primary calendar can supply its owner’s name when their title is a fallback', async () => {
  let [saved] = await meta(env).query(line`.entity.eid=${person}`)
  assertEquals(saved.doc, { title: 'Jeff Peterson' })
  await meta(env).apply(
    [{ entity: { eid: person }, doc: { title: 'jeff' } }],
    KERNEL,
  )
  try {
    let ctx = await operatorContext(env, { person }, space)
    let calendar = (await googleTools(env, ctx, space)).find((t) =>
      t.name == 'calendar_events'
    )!
    await calendar.run({
      from: '2026-11-10T00:00:00-05:00',
      to: '2026-11-11T00:00:00-05:00',
    }, {} as never)
    assertEquals(await dir.nameAt(person), 'Jeff from Calendar')
  } finally {
    await meta(env).apply([{
      entity: { eid: person },
      doc: saved.doc,
      person_name: saved.person_name ?? null,
    }], KERNEL)
  }
})

test('a draft is saved in the thread it replies in, and labels are added by name, a new one made', async () => {
  let ctx = await operatorContext(env, { person }, space)
  let tools = await googleTools(env, ctx, space)
  let run = (name: string, args: Record<string, unknown>) =>
    tools.find((t) => t.name == name)!.run(args, {} as never)
  asked.length = 0
  await run('gmail_draft', {
    to: ['pastor@church.example'],
    subject: 'Sunday',
    text: 'See you then.',
    thread: 't1',
  })
  let [draft] = to('/drafts')
  assertEquals((await draft.json()).message.threadId, 't1')
  await run('gmail_label', {
    messages: ['m1'],
    add: ['church', 'Bulletin'],
    remove: ['inbox'],
  })
  let made = to('/labels').filter((r) => r.method == 'POST')
  assertEquals(await Promise.all(made.map((r) => r.json())), [{
    name: 'Bulletin',
  }])
  assertEquals(await to('/batchModify')[0].json(), {
    ids: ['m1'],
    addLabelIds: ['Label_1', 'Label_2'],
    removeLabelIds: ['INBOX'],
  })
  assertEquals(labelIds([{ id: 'UNREAD', name: 'UNREAD' }], ['unread', 'x']), {
    ids: ['UNREAD'],
    missing: ['x'],
  })
})

test('the same Google tools are in the pool of tools, at the connection that offers them', async () => {
  // In the space the connections are made for, by its owner.
  let ctx = {
    env,
    dir,
    person,
    who: { person, via: 'session' as const, space: 'jeff', spaceEid: eid },
  }
  let pool = (await listCommands(ctx, 'connection:'))
    .map((c) => [c.at.startsWith('connection:'), c.name])
  for (let name of ['request', 'calendar_events', 'gmail_send', 'gmail_read']) {
    assert(pool.some(([at, n]) => at && n == name), name)
  }
  let at = (await listCommands(ctx, 'connection:'))
    .find((c) => c.name == 'calendar_events')!.at
  let out = await runCommand(ctx, at, 'calendar_events', {
    from: '2026-11-10T00:00:00-05:00',
    to: '2026-11-11T00:00:00-05:00',
  })
  assertStringIncludes(out.text, 'Standup')
  assertEquals(out.heard, true)
})

test('the Operator reads the catalog for its connected services in one directory request', async () => {
  let ctx = await operatorContext(env, { person }, space)
  let tally = new Map<string, number>()
  traced(tally)
  let instructions = await tallying(
    tally,
    () => integrationsTold(env, ctx, space),
  )
  assertStringIncludes(instructions, '(google-calendar)')
  assertStringIncludes(instructions, '(gmail)')
  let catalog = spansOf(tally).filter(([name, , , what]) =>
    name == 'directory_wait' && what?.includes('&.integration')
  )
  assertEquals(catalog.length, 1)
})

test('an unusual read with no tool of its own, free/busy, is one api_call', async () => {
  let ctx = await operatorContext(env, { person }, space)
  asked.length = 0
  let said = await apiCall(env, space, { ctx }).run({
    integration: 'google-calendar',
    method: 'POST',
    path: '/freeBusy',
    body: {
      timeMin: '2026-11-10T00:00:00Z',
      timeMax: '2026-11-11T00:00:00Z',
      items: [{ id: 'primary' }],
    },
  }, {} as never)
  assertStringIncludes(String(said), '200\n{"calendars":{"primary":{"busy"')
  let [busy] = to('/calendar/v3/freeBusy')
  assertEquals(busy.headers.get('authorization'), 'Bearer A1')
  assertEquals((await busy.json()).items, [{ id: 'primary' }])
})

test('a call refused for want of a scope it was not granted says where to reconnect', async () => {
  let ctx = await operatorContext(env, { person }, space)
  let call = (path: string) =>
    apiCall(env, space, { ctx }).run({
      integration: 'google-calendar',
      path,
    }, {} as never)
  let said = String(await call('/calendars/primary/acl'))
  assertStringIncludes(said, '403\n')
  assertStringIncludes(said, '/manage/jeff/connections#')
  assertStringIncludes(said, 'press Reconnect')
  assert(!String(await call('/users/me/settings')).includes('Reconnect'))
})

test('api_call names what is connected when asked for what is not', async () => {
  let ctx = await operatorContext(env, { person }, space)
  let refused = await Promise.resolve(
    apiCall(env, space, { ctx }).run({
      integration: 'canva',
      path: '/designs',
    }),
  ).then(() => '', (e: Error) => e.message)
  assertStringIncludes(refused, 'canva is not connected for them.')
  assertStringIncludes(refused, 'google-calendar')
  assertStringIncludes(refused, 'gmail')
})

test('what Google is asked: an all-day event ends the next day, and a subject beyond ASCII is encoded', () => {
  assertEquals(eventBody({ title: 'Off', start: '2026-12-31' }).end, {
    date: '2027-01-01',
  })
  let letter = atob(
    letterOf({ to: ['a@b.c'], subject: 'Café', text: 'hi' })
      .replaceAll('-', '+').replaceAll('_', '/'),
  )
  assertStringIncludes(letter, 'Subject: =?UTF-8?B?Q2Fmw6k=?=')
  let data = btoa('Hello').replace(/=+$/, '')
  assertEquals(
    messageOf({
      id: 'm',
      payload: {
        headers: [{ name: 'Subject', value: 'Hi' }],
        parts: [{ mimeType: 'text/plain', body: { data } }],
      },
    }).text,
    'Hello',
  )
})

// Nango never sends the person back, so a sign-in finished there shows as
// connected the next time their connections page is read.
test('a sign-in finished at Nango is connected on the next read of the page', async () => {
  let other = crypto.randomUUID()
  await dir.apply({
    entities: [
      { entity: { eid: other }, space: { slug: 'jeffs', store: 'jeffs' } },
      {
        entity: { eid: crypto.randomUUID() },
        member: { person, space: other, role: 'owner' },
      },
    ],
  }, owner)
  let there = (await dir.at(other))!
  let form = new FormData()
  form.set('do', 'add')
  form.set('integration', 'gmail')
  let went = await connecting(
    new Request('https://yaks.app/manage/jeffs/connections'),
    env,
    there,
    { person, role: 'owner' },
    form,
  ) as Response
  assertEquals(
    went.headers.get('location'),
    'https://connect.nango.dev/?session_token=s',
  )
  let page = await connectionsOf(env, there, person)
  assertEquals(
    page.list.filter((c) => c.integration == 'gmail').map((c) => c.held),
    [true],
  )
})
