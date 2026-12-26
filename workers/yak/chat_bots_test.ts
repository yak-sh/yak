// A bot a space brought (the `discord-bot` integration, its pasted token)
// listens in an object of its own (chat.ts `Listening`, `connection:<eid>`),
// over storage in memory and a stand-in Gateway: pasting the key starts it,
// it speaks to the Gateway with that token, a mention it hears in any server
// is the next words to that space's Operator, the servers it is in are kept
// on its connection for its apps and its space's room choice, a final close
// reaches the tracker in Discord's words, and disconnecting or deleting it
// stops it.

import { assert, assertEquals } from '@std/assert'
import { clock, test, until } from '@yaks/testing'
import type { Bundle } from '@yaks/graph'
import { line } from '@yaks/query'
import type { D1Like } from '@yaks/d1'
import { type Socket, upgraded } from '@yaks/chat/listen'
import { d1 } from '../../packages/d1/testing.ts'
import { connecting } from './connections.ts'
import { directory, over } from './directory.ts'
import { platform } from './testing.ts'
import { KERNEL } from '@yaks/store/meta'
import { meta } from './speaks.ts'
import { within } from '@yaks/workerd/defects'
import { choose, Listening, offers } from './chat.ts'
import { serves } from '@yaks/chat/speaking'

let KEY = btoa(String.fromCharCode(...new Uint8Array(32).fill(7)))
let TOKEN = 'MTA.own.bot'
let ME = '1300000000000000001'

let setup = async (refused?: (url: string) => number | undefined) => {
  let time = clock()
  let p = platform('a probe secret', {
    VAULT: d1() as unknown as D1Like,
    VAULT_KEY: KEY,
  })
  let at = meta(p.env)
  let person = crypto.randomUUID()
  await at.apply([
    { entity: { eid: person }, person: {} },
    {
      entity: { eid: '$space' },
      doc: { title: 'ada' },
      space: { slug: 'ada', store: 'ada' },
    },
    {
      entity: { eid: '$seat' },
      member: { space: '$space', person, role: 'owner' },
    },
  ], { 'x-yak-person': person, 'x-yak-role': 'owner' })
  let space = (await directory({ fetch: over(at) }).space('ada'))!
  let post = (fields: Record<string, string>) => {
    let form = new FormData()
    for (let [k, v] of Object.entries(fields)) form.set(k, v)
    return connecting(
      new Request('https://yaks.app/manage/connections?space=ada'),
      p.env,
      space,
      { person, role: 'owner' },
      form,
    )
  }

  // The stand-in Gateway: each socket opened, what was sent on it, and its
  // events to fire.
  type Wire = {
    sent: { op: number; d?: { token?: string } & Record<string, unknown> }[]
    fire: Record<string, Parameters<Socket['addEventListener']>[1]>
    onSend?: (frame: Wire['sent'][number]) => void
    closed?: number
  }
  let wires: Wire[] = []
  let attempts: string[] = []
  let upgrade: typeof fetch = (input, init) => {
    let url = String(input)
    assertEquals(new Headers(init?.headers).get('upgrade'), 'websocket')
    attempts.push(url)
    let status = refused?.(url)
    if (status) return Promise.resolve(new Response(null, { status }))
    let w: Wire = { sent: [], fire: {} }
    let webSocket: Socket & { accept(): void } = {
      accept: () => wires.push(w),
      send: (t) => {
        let frame = JSON.parse(t)
        w.sent.push(frame)
        w.onSend?.(frame)
      },
      close: (code) => w.closed = code,
      addEventListener: (type, fn) => w.fire[type] = fn,
    }
    let response = Object.assign(new Response(null), { webSocket })
    Object.defineProperty(response, 'status', { value: 101 })
    return Promise.resolve(response)
  }
  let frame = (f: unknown) =>
    Promise.resolve(wires.at(-1)!.fire.message({ data: JSON.stringify(f) }))

  // Each bot's object, by name, with what it keeps and when it wakes next.
  type Held = {
    object: Listening
    kept: Map<string, unknown>
    alarm: number | null
  }
  let objects = new Map<string, Held>()
  let objectAt = (name: string) => {
    let had = objects.get(name)
    if (had) return had
    let kept = new Map<string, unknown>()
    let o = { kept, alarm: null } as unknown as Held
    o.object = new Listening(
      {
        storage: {
          get: <T>(k: string) => Promise.resolve(kept.get(k) as T),
          put: (k, v) => Promise.resolve(void kept.set(k, v)),
          setAlarm: (t) => Promise.resolve(void (o.alarm = t)),
          deleteAlarm: () => Promise.resolve(void (o.alarm = null)),
          deleteAll: () => Promise.resolve(kept.clear()),
        },
      },
      p.env,
      (url) => upgraded(url, upgrade),
      time,
    )
    objects.set(name, o)
    return o
  }
  // A call into an object, as the runtime enters one
  // (facets/kernel-worker.ts `Chats`).
  let call = <T>(run: () => Promise<T>) => within(p.env, {}, run, time)
  p.env.CHATS = {
    idFromName: (name) => name,
    get: (name) => {
      let { object } = objectAt(name as string)
      return {
        listen: (bot) => call(() => object.listen(bot)),
        stop: () => call(() => object.stop()),
        voice: (ask) => call(() => object.voice(ask)),
        voiced: (server, account) => call(() => object.voiced(server, account)),
      }
    },
  }

  // What the space's object is asked, and what the tracker is told.
  let asked: { space: string | null; body: Record<string, unknown> }[] = []
  p.env.BUILDER = {
    idFromName: (name: string) => name,
    get: () => ({
      fetch: async (req: Request) => {
        asked.push({
          space: req.headers.get('x-space-eid'),
          body: await req.json(),
        })
        return new Response(null, { status: 202 })
      },
    }),
  } as never
  let told: string[] = []
  p.env.ERRORS = {
    send: (rows: Bundle[]) =>
      Promise.resolve(void told.push(JSON.stringify(rows))),
  } as never
  let said = await post({
    do: 'add',
    integration: 'discord-bot',
    key: TOKEN,
  })
  let [c] = await at.query('.connection.integration=discord-bot')
  let connection = c.entity.eid
  let held = objectAt(`connection:${connection}`)
  return {
    p,
    at,
    person,
    space,
    post,
    said,
    connection,
    held,
    wires,
    attempts,
    time,
    frame,
    asked,
    told,
    call,
  }
}

// The failures the tracker was told of, and those of a service that did not
// answer. The rest of what it is told is when each service last answered.
type Failure = { level?: string; hits?: number }
let failures = (told: string[]) =>
  told.flatMap((t) => JSON.parse(t) as Bundle[]).filter((row) => row.error)
let unanswered = (told: string[]) =>
  failures(told).filter((row) => row.unanswered)
    .map((row) => row.error as Failure)

test('the Chats alarm retries a Gateway 503 and delivers the message replayed on resume', async () => {
  let down = false
  let s = await setup(() => down ? 503 : undefined)
  let alarm = () => s.call(() => s.held.object.alarm())
  try {
    await alarm()
    await s.frame({ op: 10, d: { heartbeat_interval: 45_000 } })
    await s.frame({
      op: 0,
      t: 'READY',
      s: 42,
      d: {
        session_id: 'before-gap',
        resume_gateway_url: 'wss://resume.test',
        user: { id: ME, username: 'Kit' },
      },
    })
    down = true
    s.wires[0].fire.close({ code: 1006 })
    await s.time.advance(1000)
    assertEquals(s.attempts.length, 2)
    assertEquals(unanswered(s.told).length, 1)

    down = false
    await alarm()
    assertEquals(s.attempts.length, 2)
    await s.time.advance(1000)
    assertEquals(s.attempts.slice(1), [
      'https://resume.test/?v=10&encoding=json',
      'https://resume.test/?v=10&encoding=json',
    ])
    await s.frame({ op: 10, d: { heartbeat_interval: 45_000 } })
    assertEquals(s.wires[1].sent[0], {
      op: 6,
      d: { token: TOKEN, session_id: 'before-gap', seq: 42 },
    })
    await s.frame({
      op: 0,
      t: 'MESSAGE_CREATE',
      s: 43,
      d: {
        id: '1310000000000000001',
        channel_id: '1310000000000000777',
        guild_id: '81384788765712384',
        author: { id: '4242', username: 'ann' },
        content: `<@${ME}> said during the gap`,
        timestamp: '2026-11-20T05:40:00.000Z',
        mentions: [{ id: ME }],
      },
    })
    await s.frame({ op: 0, t: 'RESUMED', s: 44, d: {} })
    assertEquals(
      s.asked.map(({ body }) => (body.said as { text: string }).text),
      [
        'said during the gap',
      ],
    )
    assertEquals(unanswered(s.told).length, 1)
  } finally {
    await s.call(() => s.held.object.stop())
  }
})

test('each socket a Gateway outage refuses is counted for the tracker, and it keeps trying', async () => {
  let down = true
  let s = await setup(() => down ? 503 : undefined)
  try {
    await s.call(() => s.held.object.alarm())
    await s.time.advance(180_000)
    assert(s.attempts.length > 2)
    // Repeats within a few seconds are sent as one, with how many they were.
    // The tracker opens the bug once these have lasted `report_after`.
    let counted = unanswered(s.told)
    assertEquals(
      counted.reduce((n, e) => n + (e.hits ?? 1), 0),
      s.attempts.length,
    )
    assert(counted.every((e) => e.level == 'warning'), s.told.join('\n'))
    assertEquals(failures(s.told).length, counted.length)
    assert(s.told[0].includes('"report_after":120000'), s.told[0])

    down = false
    await s.time.advance(60_000)
    assertEquals(s.wires.length, 1)
    assertEquals(await s.call(() => s.held.object.alarm()), {
      open: true,
    })
  } finally {
    await s.call(() => s.held.object.stop())
  }
})

test('a pasted bot listens with its own token, and what it hears is its space’s', async () => {
  let s = await setup()
  assertEquals(s.said, {
    say: 'Saved. The key is kept safe and never shown again.',
    no: false,
  })
  assertEquals(Object.fromEntries(s.held.kept), {
    via: 'discord',
    connection: s.connection,
  })
  assert(s.held.alarm != null)
  await s.call(() => s.held.object.alarm())
  s.frame({ op: 10, d: { heartbeat_interval: 3_600_000 } })
  s.frame({
    op: 0,
    t: 'READY',
    s: 1,
    d: {
      session_id: 'session',
      resume_gateway_url: 'wss://resume.test',
      user: { id: ME, username: 'Kit' },
    },
  })
  s.frame({
    op: 0,
    t: 'MESSAGE_CREATE',
    s: 2,
    d: {
      id: '1310000000000000001',
      channel_id: '1310000000000000777',
      guild_id: '81384788765712384',
      author: { id: '4242', username: 'ann' },
      content: `<@${ME}> when does the barn open?`,
      timestamp: '2026-11-20T05:40:00.000Z',
      mentions: [{ id: ME }],
    },
  })
  await until(() => s.asked.length > 0, { label: 'the Operator request' })
  assertEquals(s.wires[0].sent[0].d?.token, TOKEN)
  let [one] = s.asked
  assertEquals(one.space, s.space.eid)
  assertEquals(
    [
      one.body.via,
      one.body.connection,
      (one.body.said as { text: string }).text,
    ],
    ['discord', s.connection, 'when does the barn open?'],
  )
  // Disconnected, it closes its socket and forgets itself.
  await s.post({ do: 'disconnect', connection: s.connection })
  assertEquals(
    [s.wires[0].closed, s.held.kept.size, s.held.alarm],
    [4000, 0, null],
  )
})

test('a final close reaches the tracker in Discord’s words, and pasting the key again tries again', async () => {
  let s = await setup()
  await s.call(() => s.held.object.alarm())
  // Refused its privileged intents, it asks for the needed ones alone;
  // refused those too, it stops.
  s.wires[0].fire.close({ code: 4014 })
  await s.time.advance(1000)
  s.wires[1].fire.close({ code: 4014 })
  await until(() => s.told.some((t) => t.includes('Message Content')), {
    label: 'the tracker report',
  })
  assert(
    s.told.some((t) => t.includes('Turn on Message Content Intent')),
    s.told.join('\n'),
  )
  await s.call(() => s.held.object.alarm())
  assertEquals(s.wires.length, 2)
  await s.post({ do: 'key', connection: s.connection, key: TOKEN })
  await s.call(() => s.held.object.alarm())
  assertEquals(s.wires.length, 3)
  await s.call(() => s.held.object.stop())
})

test('a pasted bot whose connection is deleted stops at its next alarm', async () => {
  let s = await setup()
  await s.call(() => s.held.object.alarm())
  await s.at.apply([{ entity: { eid: s.connection }, tombstone: {} }], KERNEL)
  await s.call(() => s.held.object.alarm())
  assertEquals(
    [s.wires[0].closed, s.held.kept.size, s.held.alarm],
    [4000, 0, null],
  )
})

// Discord's REST as a pasted bot sees it: each server's one text channel,
// and the nicknames it is given, noted.
let nicknames: string[] = []
let channels: typeof fetch = (input, init) => {
  let url = String(input)
  let [, server] = url.match(/guilds\/(\w+)\/channels$/) ?? []
  let [, named] = url.match(/guilds\/(\w+)\/members\/@me$/) ?? []
  if (named) {
    let h = init?.headers as Record<string, string>
    nicknames.push(`${named} ${h.authorization} ${init?.body}`)
    return Promise.resolve(Response.json({}))
  }
  return Promise.resolve(
    server
      ? Response.json([{ id: `${server}-general`, name: 'general', type: 0 }])
      : new Response('no network', { status: 599 }),
  )
}

// In each server it is in, a pasted bot goes by its Operator's name, keeping
// its own everywhere else; the one it joins later too.
test('the servers a pasted bot is in are kept on its connection, named for its Operator, and its space chooses a room among them to hear in full', async () => {
  let s = await setup()
  let was = globalThis.fetch
  globalThis.fetch = channels
  try {
    await s.call(() => s.held.object.alarm())
    s.frame({ op: 10, d: { heartbeat_interval: 3_600_000 } })
    s.frame({
      op: 0,
      t: 'READY',
      s: 1,
      d: {
        session_id: 'session',
        resume_gateway_url: 'wss://resume.test',
        user: { id: ME, username: 'Kit' },
        guilds: [{ id: 'barn', unavailable: true }],
      },
    })
    s.frame({ op: 0, t: 'GUILD_CREATE', s: 2, d: { id: 'mill' } })
    let kept = async () => {
      let [c] = await s.at.query(line`.entity.eid=${s.connection}&*`)
      return serves(c)
    }
    let roster = await until(async () => {
      let rows = await kept()
      return rows.length >= 2 ? rows : null
    }, { label: 'both Discord servers' })
    assertEquals(roster, ['barn', 'mill'])
    await until(() => nicknames.length > 1, { label: 'both nicknames' })
    let nick = `Bot ${TOKEN} {"nick":"${s.space.operator}"}`
    assertEquals(nicknames, [`barn ${nick}`, `mill ${nick}`])

    let [{ servers }] = await offers(s.p.env, s.space.eid)
    assertEquals(
      servers.map((v) => [v.connection, v.own, v.rooms?.map((r) => r.id)]),
      [[s.connection, true, ['barn-general', 'mill-general']]],
    )
    await choose(
      s.p.env,
      { person: s.person, role: 'owner' },
      s.space.eid,
      s.connection,
      'mill-general',
    )
    s.frame({
      op: 0,
      t: 'MESSAGE_CREATE',
      s: 3,
      d: {
        id: '1310000000000000002',
        channel_id: 'mill-general',
        guild_id: 'mill',
        author: { id: '4242', username: 'ann' },
        content: 'the mill is quiet today',
        timestamp: '2026-11-20T05:41:00.000Z',
      },
    })
    await until(() => s.asked.length > 0, { label: 'the Operator request' })
    assertEquals(
      s.asked.map((a) => [a.space, (a.body.said as { text: string }).text]),
      [[s.space.eid, 'the mill is quiet today']],
    )
    assert(s.asked[0].body.writer)
    await s.call(() => s.held.object.stop())
  } finally {
    globalThis.fetch = was
  }
})

test('a connection serves the server yaks.app’s bot was added to, or every one a pasted bot is in', () => {
  let c = (connection: object, more = {}) =>
    ({ entity: { eid: 'c' }, connection, ...more }) as Bundle
  assertEquals(
    [
      serves(c({ account: 'barn' })),
      serves(c({}, { chat_serves: { servers: ['barn', 'mill'] } })),
      serves(c({})),
    ],
    [['barn'], ['barn', 'mill'], []],
  )
})

// In a voice room, the bot's object joins on its own Gateway, hands the relay
// (@yaks/discord-voice) the session Discord gave it, and leaves once only
// bots are left (chat.ts `Listening.voice`, @yaks/chat/voice).
test('the bot joins the voice room someone is in, the relay is handed its session, and it leaves once the room empties', async () => {
  let s = await setup()
  Object.assign(s.p.env, {
    VOICE_RELAY: 'https://relay.test',
    VOICE_RELAY_KEY: 'relay-key',
  })
  let relayed: { path: string; auth: string | null; body: unknown }[] = []
  let naming = Promise.withResolvers<void>()
  let named = Promise.withResolvers<Response>()
  let was = globalThis.fetch
  globalThis.fetch = async (input, init) => {
    let req = new Request(input, init)
    let { host, pathname } = new URL(req.url)
    if (host != 'relay.test') {
      if (
        req.method == 'PATCH' && pathname.endsWith('/guilds/mill/members/@me')
      ) {
        naming.resolve()
        return named.promise
      }
      assert(
        req.method == 'GET' && pathname.endsWith('/guilds/mill'),
        `Unexpected request: ${req.method} ${req.url}`,
      )
      return Response.json({ name: 'Mill' })
    }
    relayed.push({
      path: pathname,
      auth: req.headers.get('authorization'),
      body: await req.json(),
    })
    return Response.json({})
  }
  try {
    await s.call(() => s.held.object.alarm())
    await s.frame({ op: 10, d: { heartbeat_interval: 3_600_000 } })
    await s.frame({
      op: 0,
      t: 'READY',
      s: 1,
      d: {
        session_id: 'session',
        resume_gateway_url: 'wss://resume.test',
        user: { id: ME, username: 'Kit' },
      },
    })
    let state = (user: string, room: string | null, session: string) => ({
      op: 0,
      t: 'VOICE_STATE_UPDATE',
      s: 3,
      d: {
        guild_id: 'mill',
        channel_id: room,
        user_id: user,
        session_id: session,
      },
    })
    let guild = s.frame({
      op: 0,
      t: 'GUILD_CREATE',
      s: 2,
      d: {
        id: 'mill',
        voice_states: [{ channel_id: 'loft', user_id: 'ann', session_id: 'a' }],
      },
    })
    let o = s.held.object
    try {
      // The Gateway already said who is in the room while REST is still busy.
      assert(
        await Promise.race([
          naming.promise.then(() => true),
          guild.then(() => false),
        ]),
        'Discord nickname request was not sent',
      )
      assertEquals(await s.call(() => o.voiced('mill', 'ann')), 'loft')
      assertEquals(await s.call(() => o.voiced('mill', 'bo')), null)
    } finally {
      named.resolve(Response.json({}))
      await guild
    }
    let stream = 'wss://yaks.app/discord/stream?call=sealed'
    let sent = Promise.withResolvers<void>()
    s.wires[0].onSend = (frame) => {
      if (frame.op == 4) sent.resolve()
    }
    let joining = s.call(() =>
      o.voice({ server: 'mill', room: 'loft', stream })
    )
    assertEquals(await Promise.race([sent.promise, joining]), undefined)
    await s.frame(state(ME, 'loft', 'mine'))
    await s.frame({
      op: 0,
      t: 'VOICE_SERVER_UPDATE',
      s: 4,
      d: { guild_id: 'mill', token: 'vt', endpoint: 'c.discord.media' },
    })
    assertEquals(await joining, 'joined')
    await s.frame(state('ann', null, 'a'))
    assertEquals(
      s.wires[0].sent.filter((f) => f.op == 4).map((f) => f.d),
      [
        {
          guild_id: 'mill',
          channel_id: 'loft',
          self_mute: false,
          self_deaf: false,
        },
        {
          guild_id: 'mill',
          channel_id: null,
          self_mute: false,
          self_deaf: false,
        },
      ],
    )
    assertEquals(relayed, [
      {
        path: '/join',
        auth: 'Bearer relay-key',
        body: {
          server: 'mill',
          room: 'loft',
          me: ME,
          session: 'mine',
          endpoint: 'c.discord.media',
          token: 'vt',
          stream,
        },
      },
      { path: '/leave', auth: 'Bearer relay-key', body: { server: 'mill' } },
    ])
    assertEquals(failures(s.told), [])
  } finally {
    globalThis.fetch = was
    await s.call(() => s.held.object.stop())
  }
})

// Asked in so many words to join, the bot is in before the turn that answers
// the message calls voice_join, which hears how that one join went.
test('a message asking only to join voice joins at once, and the turn that answers it joins no second time', async () => {
  let s = await setup()
  Object.assign(s.p.env, {
    VOICE_RELAY: 'https://relay.test',
    VOICE_RELAY_KEY: 'relay-key',
    SESSION_SECRET: 'a probe secret',
  })
  let relayed: string[] = []
  let was = globalThis.fetch
  globalThis.fetch = (input, init) => {
    let { host, pathname } = new URL(new Request(input, init).url)
    if (host == 'relay.test') relayed.push(pathname)
    return Promise.resolve(Response.json({ name: 'Mill' }))
  }
  let o = s.held.object
  let joins = () => s.wires[0].sent.filter((f) => f.op == 4).length
  let says = (id: string, user: string, content: string) =>
    s.frame({
      op: 0,
      t: 'MESSAGE_CREATE',
      s: 3,
      d: {
        id,
        channel_id: '777',
        guild_id: 'mill',
        author: { id: user, username: user },
        content: `<@${ME}> ${content}`,
        timestamp: '2026-11-20T05:40:00.000Z',
        mentions: [{ id: ME }],
      },
    })
  try {
    await s.call(() => o.alarm())
    await s.frame({ op: 10, d: { heartbeat_interval: 3_600_000 } })
    await s.frame({
      op: 0,
      t: 'READY',
      s: 1,
      d: {
        session_id: 'session',
        resume_gateway_url: 'wss://resume.test',
        user: { id: ME, username: 'Kit' },
      },
    })
    await s.frame({
      op: 0,
      t: 'GUILD_CREATE',
      s: 2,
      d: {
        id: 'mill',
        voice_states: [{ channel_id: 'loft', user_id: 'ann', session_id: 'a' }],
      },
    })
    // Bo is in no voice room, and Ann's second message asks something else.
    await says('1', 'bo', 'join voice')
    await says('2', 'ann', 'should I join the guild?')
    assertEquals(joins(), 0)

    let sent = Promise.withResolvers<void>()
    s.wires[0].onSend = (f) => {
      if (f.op == 4) sent.resolve()
    }
    let asking = says('3', 'ann', 'join us')
    assertEquals(
      await Promise.race([
        sent.promise.then(() => 'sent'),
        asking.then(() => 'answered'),
      ]),
      'sent',
    )
    // The turn's own voice_join, for the same message, while it is joining.
    let turn = s.call(() =>
      o.voice({
        server: 'mill',
        room: 'loft',
        stream: 'wss://yaks.app/discord/stream?call=later',
        message: '3',
      })
    )
    await s.frame({
      op: 0,
      t: 'VOICE_STATE_UPDATE',
      s: 4,
      d: {
        guild_id: 'mill',
        channel_id: 'loft',
        user_id: ME,
        session_id: 'mine',
      },
    })
    await s.frame({
      op: 0,
      t: 'VOICE_SERVER_UPDATE',
      s: 5,
      d: { guild_id: 'mill', token: 'vt', endpoint: 'c.discord.media' },
    })
    await asking
    assertEquals(await turn, 'joined')
    assertEquals([joins(), relayed], [1, ['/join']])
    // Every message still reached the Operator.
    assertEquals(s.asked.length, 3)
    assertEquals(failures(s.told), [])
  } finally {
    globalThis.fetch = was
    await s.call(() => o.stop())
  }
})
