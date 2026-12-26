// yaks.app's chat platforms (chat.ts) at a space's Operator settings: Discord
// is offered once yaks.app keeps its Discord bot, and each button posts to
// the connections page that sends its owner on to Discord. And a space's
// apps hear and answer on its Discord connection.

import { assertEquals, assertRejects, assertStringIncludes } from '@std/assert'
import { test } from '@yaks/testing'
import { createElement as h } from 'react'
import { renderToStaticMarkup as renderToString } from 'react-dom/server'
import { parseHTML } from 'linkedom'
import { accountEid, messageEid, posting, roomEid, type Said } from '@yaks/chat'
import { holds, registration, seeds } from '@yaks/connections'
import { enabling, integrationLogo } from '@yaks/platform/routes'
import { link } from '@yaks/edge'
import type { Bundle } from '@yaks/graph'
import { type Line, line } from '@yaks/query'
import type { D1Like } from '@yaks/d1'
import { d1 } from '../../packages/d1/testing.ts'
import { platform } from './directory-rows-probe.ts'
import {
  ai,
  heldConnection,
  heldEid,
  modelPage,
  platform as hosted,
} from './testing.ts'
import { staff } from './staff-probe.ts'
import { appStore, directory, over } from './directory.ts'
import type { App } from '@yaks/platform/directory-types'
import { KERNEL, metaOf } from '@yaks/store/meta'
import { meta } from './speaks.ts'
import {
  apiRead,
  arrived,
  choose,
  connected,
  directTo,
  linked,
  offers,
  PLATFORMS,
  reached,
  recent,
  renamed,
  sayDirect,
} from './chat.ts'
import { guestId } from '@yaks/chat/people'
import { type Server } from '@yaks/chat/places'
import { ChatCard, type ChatOffer } from '@yaks/chat/ui'
import { chatRows } from './connections.ts'
import { personRows } from './side.ts'
import { CHAT_LINKS, chatLinksOf } from '@yaks/dashboard/account-rows'
import { peopleIn, toMention } from './operator-rooms.ts'
import { operatorMemory } from './operator-testing.ts'
import { builderOf, SPACE as SPACE_HEADER } from './build-door.ts'

let OWNER = crypto.randomUUID()

let KEY = btoa(String.fromCharCode(...new Uint8Array(32).fill(7)))
let SPACE = crypto.randomUUID()
let AT = '/manage/ana/operator'
let { env } = platform('a probe secret', {
  VAULT: d1() as unknown as D1Like,
  VAULT_KEY: KEY,
})
let names = async () =>
  (await offers(env, SPACE)).map((
    o,
  ) => [o.platform.name, o.bot.name, o.user?.name, o.servers])

let botless = await names()
await meta(env).apply(
  [registration('discord', { id: 'app', secret: 's', bot: 'BOT' })],
  KERNEL,
)
let kept = await names()
let cardOf = (offer: ChatOffer) =>
  renderToString(h(ChatCard, {
    name: 'Kit',
    offer,
    adds: (i) => enabling('/manage/ana/connections', i.testing ? [i.name] : []),
    back: AT,
    hears: `${AT}?chat=1`,
  }))
let card = cardOf((await offers(env, SPACE))[0])

test('Discord is offered once yaks.app keeps its bot, with the account a person links there', () => {
  assertEquals(botless, [])
  assertEquals(kept, [['discord', 'discord', 'discord-account', []]])
})

test('before adding the bot, the only action posts the bot integration to Connections', () => {
  let { document } = parseHTML(card)
  assertEquals(
    [...document.querySelectorAll('form[method=post]')].map((form) =>
      form.getAttribute('action')
    ),
    ['/manage/ana/connections?enable=discord'],
  )
  assertStringIncludes(card, 'name="integration" value="discord"')
  assertStringIncludes(card, 'Add to Discord')
  assertEquals(card.includes('Connect my Discord account'), false)
  assertStringIncludes(card, `name="back" value="${AT}"`)
  assertEquals(card.includes('?chat=1'), false)
})

// A server the space added the bot to, as `offers` gives it.
let server = (rooms: [string, string][] | null, hears?: string): Server => ({
  connection: 'c1',
  rooms: rooms?.map(([id, name]) => ({
    id,
    name,
    eid: roomEid('discord', id),
  })) ?? null,
  ...hears ? { hears: roomEid('discord', hears) } : {},
})
let drawn = async (...servers: Server[]) =>
  cardOf({ ...(await offers(env, SPACE))[0], servers })

test("each server's channels are offered to hear in full, the chosen one picked", async () => {
  let card = await drawn(server([['1', 'general'], ['2', 'barn']], '2'))
  let { document } = parseHTML(card)
  let form = document.querySelector(`form[method=post][action="${AT}?chat=1"]`)
  assertEquals(
    document.querySelector(
      'form[action="/manage/ana/connections?enable=discord-account"] button',
    )?.textContent,
    'Connect my Discord account',
  )
  assertEquals(
    form?.querySelector('input[name=connection]')?.getAttribute('value'),
    'c1',
  )
  assertEquals(
    [...form!.querySelectorAll('option')].map((option) => [
      option.getAttribute('value'),
      option.textContent,
      option.hasAttribute('selected'),
    ]),
    [
      ['', 'Only messages addressed to Kit', false],
      ['1', '#general', false],
      ['2', '#barn', true],
    ],
  )
  assertStringIncludes(
    parseHTML(await drawn(server(null))).document.documentElement.textContent!,
    "Discord did not list this server's channels just now.",
  )
})

test('a server the bot is no longer in says so, with a button that adds it again', async () => {
  let away = await drawn({ ...server(null), away: true })
  assertStringIncludes(away, 'Add to Discord again')
  assertEquals(away.includes('?chat=1'), false)
  assertEquals(away.includes('Connect my Discord account'), false)
  assertStringIncludes(
    await drawn({ ...server(null), away: true, own: true }),
    'Your own Discord bot is no longer in this server.',
  )
})

// Two spaces and the Discord connections they hold, yaks.app's own bot added
// to the barn, on a platform that keeps its bot.
let spaces = async () => {
  let p = hosted('a probe secret', {
    VAULT: d1() as unknown as D1Like,
    VAULT_KEY: KEY,
  })
  let at = meta(p.env)
  let dir = directory({ fetch: over(at) })
  await at.apply([
    registration('discord', { id: 'app', secret: 's', bot: 'BOT' }),
    { entity: { eid: '$a' }, space: { slug: 'ada', store: 'ada' } },
    { entity: { eid: '$b' }, space: { slug: 'bo', store: 'bo' } },
  ], KERNEL)
  let [ada, bo] = [(await dir.space('ada'))!, (await dir.space('bo'))!]
  let held = async (space: { eid: string }, account: string) =>
    (await at.apply([
      heldConnection({ integration: 'discord', owner: space.eid, account }),
    ], KERNEL))[0].entity.eid
  let status = async (eid: string) => {
    let [c] = await at.query(line`.entity.eid=${eid}&.connection&*`)
    return c ? holds(c) ? 'connected' : 'needed' : 'gone'
  }
  return { p, ada, bo, held, status }
}

test('a server the bot was removed from is offered again, not reported', async () => {
  let { p, ada, held } = await spaces()
  let eid = await held(ada, 'barn')
  let was = globalThis.fetch
  globalThis.fetch = () =>
    Promise.resolve(Response.json({ message: 'Missing Access', code: 50001 }, {
      status: 403,
    }))
  try {
    let [{ servers }] = await offers(p.env, ada.eid)
    assertEquals(servers.map((s) => [s.connection, s.rooms, s.away]), [
      [eid, null, true],
    ])
  } finally {
    globalThis.fetch = was
  }
})

test('a space is reached in each server its bot serves, named and in the room it hears as kept when they were set, asking Discord nothing on the way; one with none offers Discord', async () => {
  let { p, ada, bo, held } = await spaces()
  let barn = await held(ada, 'barn'), mill = await held(ada, 'mill')
  let answers: Record<string, unknown> = {
    'guilds/barn': { name: 'Barn' },
    'guilds/barn/channels': [{ id: 'c1', name: 'general', type: 0 }],
    'channels/c1': { guild_id: 'barn' },
  }
  let was = globalThis.fetch
  globalThis.fetch = (input) => {
    let path = String(input).replace('https://discord.com/api/v10/', '')
    return Promise.resolve(
      path in answers
        ? Response.json(answers[path])
        : Response.json({ message: 'Missing Access' }, { status: 403 }),
    )
  }
  let rows = (space: { eid: string }) =>
    chatRows(directory({ fetch: over(meta(p.env)) }), space.eid)
  try {
    await connected(p.env, barn)
    await connected(p.env, mill)
    await choose(p.env, { person: OWNER, role: 'owner' }, ada.eid, barn, 'c1')
    globalThis.fetch = (input) =>
      Promise.reject(new Error(`Discord was asked: ${input}`))
    // Each wears its integration's logo.
    let logo = integrationLogo(seeds().find((i) => i.name == 'discord')!)
    assertEquals(await reached(p.env, await rows(ada)), {
      places: [{
        platform: 'Discord',
        logo,
        server: 'Barn',
        room: 'general',
        href: 'https://discord.com/channels/barn/c1',
      }, {
        platform: 'Discord',
        logo,
        href: 'https://discord.com/channels/mill',
      }],
      unset: [],
    })
    assertEquals(await reached(p.env, await rows(bo)), {
      places: [],
      unset: [{
        platform: 'Discord',
        integration: 'discord',
        logo,
        testing: true,
      }],
    })
  } finally {
    globalThis.fetch = was
  }
})

// Where words heard in a server go (`arrived`), the space's Operator object
// standing in by what it is handed. In the room the space chose to hear in
// full, everything said goes to the room's one conversation, kept as its
// writer's, a linked account's as its person's; nothing once the choice is
// taken back. Elsewhere only words addressed to the bot or naming the
// Operator as a word go, each to its writer's own conversation, and an edit
// only where it is addressed so.
test("the room a space hears in full goes to the room's conversation as each writer's; elsewhere only what is said to the Operator", async () => {
  let { p, ada } = await spaces()
  let at = meta(p.env)
  let ann = crypto.randomUUID()
  let barn = await at.apply([
    { entity: { eid: ann }, person: {} },
    {
      ...heldConnection({
        integration: 'discord',
        owner: ada.eid,
        account: 'farm',
      }),
      chat_hears: {
        room: roomEid('discord', 'barn'),
        server: 'farm',
        id: 'barn',
      },
    },
    heldConnection({
      integration: 'discord-account',
      owner: ann,
      account: 'ann',
    }),
  ], KERNEL).then(([, c]) => c.entity.eid)
  let took: unknown[] = []
  p.env.BUILDER = {
    idFromName: (name) => name,
    get: () => ({
      fetch: async (req: Request) => {
        let { said, writer, linked } = await req.json()
        took.push([
          req.headers.get('x-yak-person'),
          said.text,
          said.addressed ?? null,
          writer ?? null,
          linked ?? false,
        ])
        return Response.json({}, { status: 202 })
      },
    }),
  }
  let n = 0
  let say = (room: string, who: string, text: string, more = {}) =>
    arrived(p.env, PLATFORMS.get('discord')!, {
      id: `m${more && 'edited' in more ? n : ++n}`,
      room,
      server: 'farm',
      author: { id: who, name: who },
      text,
      at: '2026-11-20T05:40:00.000Z',
      ...more,
    })
  let name = ada.operator
  await say('barn', 'ann', 'does anyone know when the barn opens?')
  await say('barn', 'bo', 'who is bringing pie?')
  await say('loft', 'cy', 'when does the barn open?')
  await say('loft', 'cy', `${name.toLowerCase()}s are hot`)
  await say('loft', 'cy', `${name} can join now`)
  await say('loft', 'cy', 'and pie?', { edited: true })
  await say('loft', 'cy', 'and pie?', { edited: true, addressed: 'mention' })
  await choose(p.env, { person: OWNER, role: 'owner' }, ada.eid, barn, null)
  await say('barn', 'di', 'hello?')
  let room = guestId('discord', 'room:barn')
  let guest = (id: string) => guestId('discord', id)
  assertEquals(took, [
    [room, 'does anyone know when the barn opens?', null, ann, true],
    [room, 'who is bringing pie?', null, guest('bo'), false],
    [guest('cy'), `${name} can join now`, 'mention', null, false],
    [guest('cy'), 'and pie?', 'mention', null, false],
  ])
})

test("yaks.app's bot added to a server from another space moves it there whole", async () => {
  let { p, ada, bo, held, status } = await spaces()
  let mine = await held(ada, 'barn'), mill = await held(ada, 'mill')
  let theirs = await held(bo, 'barn')
  await connected(p.env, theirs)
  assertEquals(
    await Promise.all([mine, mill, theirs].map(status)),
    ['gone', 'connected', 'connected'],
  )
})

test('a space chooses a room only on a chat connection it holds', async () => {
  await assertRejects(
    () =>
      choose(
        env,
        { person: crypto.randomUUID(), role: 'owner' },
        SPACE,
        crypto.randomUUID(),
        '1',
      ),
    Error,
    'This space holds no such chat connection.',
  )
})

// Discord as the bot sees it: `general` is a room of the barn, `lobby` of
// the mill, and every call made is noted.
let discordApi = (asked: string[]): typeof fetch => (input, init) => {
  let url = String(input instanceof Request ? input.url : input)
  let path = url.replace('https://discord.com/api/v10/', '')
  if (path == url) return Promise.reject(new Error(`no network: ${url}`))
  asked.push(`${init?.method ?? 'GET'} ${path}`)
  if (path == 'users/@me/channels') {
    let { recipient_id } = JSON.parse(String(init?.body))
    return Promise.resolve(Response.json({ id: `dm-${recipient_id}` }))
  }
  let room = path.split('/')[1]
  if (path.includes('/messages?')) {
    return Promise.resolve(Response.json([{
      id: 'm0',
      channel_id: room,
      author: { id: 'bo', username: 'Bo' },
      content: 'pie at nine',
      timestamp: '2026-11-20T05:39:00.000Z',
    }]))
  }
  return Promise.resolve(Response.json(
    path.endsWith('/messages')
      ? { id: 'p1' }
      : { id: room, guild_id: room == 'lobby' ? 'mill' : 'barn' },
  ))
}

test('platform DMs reach the chosen Operator and a message sent before linking is answered once linked', async () => {
  let model = ai([
    { text: 'Home here.' },
    { text: 'Other here.' },
    { text: 'Welcome.' },
    {
      calls: [{
        name: 'chat_send',
        arguments: { room: 'dm-ann', message: 'm1', text: 'From the web.' },
      }],
    },
    { text: 'Replied in Discord.' },
  ])
  let p = hosted('a probe secret', {
    VAULT: d1() as unknown as D1Like,
    VAULT_KEY: KEY,
    AI: model as never,
    MODEL_FETCH: () => Promise.resolve(modelPage(0.15, 0.5)),
  })
  staff(p)
  let at = meta(p.env)
  let [person, stranger, home, other] = Array.from(
    { length: 4 },
    () => crypto.randomUUID(),
  )
  let linkAccount = (owner: string, account: string) =>
    heldConnection({ integration: 'discord-account', owner, account })
  await at.apply([
    registration('discord', { id: 'app', secret: 's', bot: 'BOT' }),
    { entity: { eid: person }, person: {} },
    { entity: { eid: stranger }, person: {} },
    { entity: { eid: home }, space: { slug: 'home', store: 'home' } },
    { entity: { eid: other }, space: { slug: 'other', store: 'other' } },
    {
      entity: { eid: '$seat' },
      member: { space: home, person, role: 'owner', own: true },
    },
    {
      entity: { eid: '$other' },
      member: { space: other, person, role: 'owner' },
    },
    {
      entity: { eid: '$guest' },
      member: { space: home, person: stranger, role: 'owner', own: true },
    },
    linkAccount(person, 'ann'),
  ], KERNEL)
  await p.settled()
  let sent: { text: string; reply: string; token: string | null }[] = []
  let typing: string[] = []
  let was = globalThis.fetch
  globalThis.fetch = (input, init) => {
    let url = new URL(String(input instanceof Request ? input.url : input))
    if (url.host != 'discord.com') return was(input, init)
    if (url.pathname.endsWith('/typing')) {
      typing.push(url.pathname.split('/').at(-2)!)
      return Promise.resolve(new Response(null, { status: 204 }))
    }
    let data = JSON.parse(String(init?.body))
    sent.push({
      text: data.content,
      reply: data.message_reference.message_id,
      token: new Headers(init?.headers).get('authorization'),
    })
    return Promise.resolve(Response.json({ id: String(sent.length) }))
  }
  let dm = (id: string, account: string, text: string) =>
    arrived(
      p.env,
      PLATFORMS.get('discord')!,
      {
        id,
        room: `dm-${account}`,
        author: { id: account, name: account },
        text,
        at: '2026-11-23T16:57:00Z',
        addressed: 'direct',
      },
    )
  try {
    await dm('m1', 'ann', 'Hello home')
    await p.settled()
    await dm('m2', 'ann', '!space other Hello other')
    await p.settled()
    let queuedAt = Date.now()
    await dm('m3', 'guest', 'Hello after linking')
    await p.settled()
    let [held] = await at.query(
      line`.entity.eid=${messageEid('discord', 'm3')}&.chat_dm`,
    )
    let until = Date.parse(String((held.chat_dm as { until?: string }).until))
    assertEquals(until >= queuedAt + 7 * 86_400_000, true)
    assertEquals(until <= Date.now() + 7 * 86_400_000, true)
    assertEquals(model.asked.length, 2)
    assertStringIncludes(
      sent[2].text,
      '/manage/account/profile?link=discord-account',
    )
    await at.apply([linkAccount(stranger, 'guest')], KERNEL)
    await p.settled()
    await dm('m3', 'guest', 'Hello after linking')
    await p.settled()
    assertEquals(model.asked.length, 3)
    assertEquals(
      sent.map((s) => [s.reply, s.token]),
      ['m1', 'm2', 'm3', 'm3'].map((id) => [id, 'Bot BOT']),
    )
    assertEquals(sent.filter((_, i) => i != 2).map((s) => s.text), [
      'Home here.',
      'Other here.',
      'Welcome.',
    ])
    assertEquals([...new Set(typing)].sort(), ['dm-ann', 'dm-guest'])
    let [receipt] = await at.query(
      line`.entity.eid=${messageEid('discord', 'm2')}&.chat_dm`,
    )
    assertEquals(
      (receipt.chat_dm as { space: string; said?: Said }).space,
      other,
    )
    assertEquals((receipt.chat_dm as { said?: Said }).said, undefined)

    let web = await builderOf(p.env, home)(() =>
      new Request('https://builder/operator/receive', {
        method: 'POST',
        headers: {
          [SPACE_HEADER]: home,
          'x-yak-kernel': '1',
          'x-yak-person': person,
        },
        body: JSON.stringify({
          say: 'Follow up on my first DM.',
          request: { channel: 'chat' },
        }),
      })
    )
    assertEquals(web.ok, true)
    await web.body?.cancel()
    await p.settled()
    assertEquals(sent[4], {
      text: 'From the web.',
      reply: 'm1',
      token: 'Bot BOT',
    })
  } finally {
    globalThis.fetch = was
  }
})

// A space's apps on its Discord connection (chat.ts `arrived`,
// `appChatters`): what the bot hears in the connection's server lands in each
// app that uses it, and what an app writes to a room is posted by that bot
// into that server alone, whatever the app's own rows say of a room.
test('an app that uses the connection hears its server, and answers only into it', async () => {
  let p = hosted('a probe secret', {
    VAULT: d1() as unknown as D1Like,
    VAULT_KEY: KEY,
  })
  let at = meta(p.env)
  let dir = directory({ fetch: over(at) })
  await at.apply([
    registration('discord', { id: 'app', secret: 's', bot: 'BOT' }),
    { entity: { eid: '$space' }, space: { slug: 'ada', store: 'ada' } },
  ], KERNEL)
  let space = (await dir.space('ada'))!
  let app = (slug: string) => ({
    entity: { eid: `$${slug}` },
    app: { slug, space: space.eid, version: 0, access: 'public' },
  })
  let ours = heldEid('connection:ours'),
    another = heldEid('connection:another')
  let connection = (eid: string, owner: string) =>
    heldConnection(
      { integration: 'discord', owner, account: 'barn' },
      eid == ours ? 'connection:ours' : 'connection:another',
    )
  await at.apply([app('notes'), app('quiet')], KERNEL)
  let notes = (await dir.app(space, 'notes'))!
  let quiet = (await dir.app(space, 'quiet'))!
  await at.apply([
    connection(ours, space.eid),
    connection(another, crypto.randomUUID()),
    link(notes.eid, 'uses', ours),
  ] as Bundle[], KERNEL)
  let store = (of: App) =>
    metaOf(appStore(p.env.STORE, space, of, p.env), KERNEL)
  let rows = (of: App, q: Line) => store(of).query(q, { trusted: true })
  let said = (id: string, server: string): Said => ({
    id,
    room: 'general',
    server,
    author: { id: 'ann', name: 'Ann' },
    text: 'the barn opens at nine',
    at: '2026-11-20T05:40:00.000Z',
  })
  let discord = PLATFORMS.get('discord')!
  await arrived(p.env, discord, said('m1', 'barn'))
  await arrived(p.env, discord, said('m2', 'mill'))
  let heard = await rows(notes, line`.chat_message&*`)
  assertEquals(heard.map((b) => [b.chat_message, b.doc]), [[{
    via: 'discord',
    room: roomEid('discord', 'general'),
    author: accountEid('discord', 'ann'),
    message_id: 'm1',
    at: '2026-11-20T05:40:00.000Z',
    connection: ours,
  }, { body: 'the barn opens at nine' }]])
  assertEquals(await rows(quiet, line`.chat_message`), [])

  let asked: string[] = []
  let was = globalThis.fetch
  globalThis.fetch = discordApi(asked)
  try {
    let lobby = roomEid('discord', 'lobby')
    let reply = (to: string, via = ours) => ({
      entity: { eid: crypto.randomUUID() },
      chat_message: { via: 'discord', connection: via, reply_to: 'm1' },
      doc: { body: 'See you there.' },
      deliver: { to },
    })
    let general = roomEid('discord', 'general')
    let posted = reply(general), elsewhere = reply(lobby)
    let borrowed = reply(general, another)
    await store(notes).apply([
      // The app's own row says the lobby is in the barn: Discord decides.
      {
        entity: { eid: lobby },
        chat_room: { via: 'discord', id: 'lobby', server: 'barn' },
      },
      posted,
      elsewhere,
      borrowed,
    ])
    await p.settled()
    let outcome = async (b: Bundle) => {
      let [row] = await rows(notes, line`.entity.eid=${b.entity.eid}&*`)
      return row.delivered
        ? 'delivered'
        : String((row.bounced as { reason: string }).reason)
    }
    assertEquals(
      await Promise.all([posted, elsewhere, borrowed].map(outcome)),
      [
        'delivered',
        "room lobby is not in its connection's servers",
        `connection ${another} posts into no server here`,
      ],
    )
    assertEquals(asked.sort(), [
      'GET channels/general',
      'GET channels/lobby',
      'POST channels/general/messages',
    ])
  } finally {
    globalThis.fetch = was
  }
})

// The Operator writes to one of its people alone (chat.ts `directTo`,
// `sayDirect`): to the Discord account they linked, by the bot of the
// space's own connection there.
test("a person is written to directly at the account they linked, by their space's bot", async () => {
  let p = hosted('a probe secret', {
    VAULT: d1() as unknown as D1Like,
    VAULT_KEY: KEY,
  })
  let space = crypto.randomUUID(), ann = crypto.randomUUID()
  let bot = heldEid('connection:bot')
  let connection = (integration: string, owner: string, account: string) =>
    heldConnection(
      { integration, owner, account },
      integration == 'discord' ? 'connection:bot' : undefined,
    )
  await meta(p.env).apply([
    registration('discord', { id: 'app', secret: 's', bot: 'BOT' }),
    connection('discord', space, 'barn'),
    connection('discord-account', ann, 'ann-on-discord'),
  ], KERNEL)
  let to = await directTo(p.env, 'discord', space, ann)
  assertEquals(to, {
    via: 'discord',
    connection: bot,
    account: 'ann-on-discord',
  })
  assertEquals(
    await directTo(p.env, 'discord', space, crypto.randomUUID()),
    undefined,
  )
  assertEquals(
    await directTo(p.env, 'discord', crypto.randomUUID(), ann),
    undefined,
  )
  let asked: string[] = []
  let was = globalThis.fetch
  globalThis.fetch = discordApi(asked)
  try {
    assertEquals(await sayDirect(p.env, to!, 'Your report is ready.'), {
      id: 'p1',
    })
    assertEquals(asked, [
      'POST users/@me/channels',
      'POST channels/dm-ann-on-discord/messages',
    ])
  } finally {
    globalThis.fetch = was
  }
})

// Whose words a Discord account's are (chat.ts `linked`): the person who
// linked it, whatever space they linked it from. A space's connection stands
// for nobody, even its one owner, so a second owner joining changes nothing.
test('a linked Discord account is its person’s, and a space’s link is nobody’s', async () => {
  let p = hosted('a probe secret', {
    VAULT: d1() as unknown as D1Like,
    VAULT_KEY: KEY,
  })
  let ann = crypto.randomUUID(), barn = crypto.randomUUID()
  let link = (owner: string, account: string) =>
    heldConnection({ integration: 'discord-account', owner, account })
  await meta(p.env).apply([
    { entity: { eid: ann }, person: {} },
    { entity: { eid: barn }, space: { slug: 'barn', store: 'barn' } },
    {
      entity: { eid: crypto.randomUUID() },
      member: { person: ann, space: barn, role: 'owner' },
    },
    link(ann, 'ann-on-discord'),
    link(barn, 'barn-on-discord'),
  ], KERNEL)
  let discord = PLATFORMS.get('discord')!
  assertEquals(await linked(p.env, discord, 'ann-on-discord'), ann)
  assertEquals(await linked(p.env, discord, 'barn-on-discord'), undefined)
})

// Whom the Operator's reply in a room notifies (T-2379): someone who spoke
// there can be mentioned by their Discord name or their linked name here.
test('a room reply resolves explicit mentions by Discord or linked name', async () => {
  let p = hosted('a probe secret', {
    VAULT: d1() as unknown as D1Like,
    VAULT_KEY: KEY,
  })
  let matt = crypto.randomUUID()
  await meta(p.env).apply([
    {
      entity: { eid: matt },
      person: {},
      doc: { title: 'Matthew' },
      email: { address: 'matt@example.com' },
    },
    heldConnection({
      integration: 'discord-account',
      owner: matt,
      account: '700',
    }),
  ], KERNEL)
  let store = operatorMemory()
  let room = roomEid('discord', 'general')
  let said = (who: string, name: string) => [{
    entity: { eid: accountEid('discord', who) },
    chat_account: { via: 'discord', id: who, name },
  }, {
    entity: { eid: crypto.randomUUID() },
    chat_message: {
      via: 'discord',
      room,
      author: accountEid('discord', who),
      at: new Date().toISOString(),
    },
    doc: { body: 'hi' },
  }]
  await store.g.apply([
    { entity: { eid: room }, chat_room: { via: 'discord', id: 'general' } },
    ...said('700', 'mattp'),
    ...said('800', 'Ember'),
    ...said('106256068165799936', 'yaks'),
  ], { trusted: true })
  let eid = crypto.randomUUID()
  let [row] = posting(PLATFORMS.get('discord'), {
    entity: { eid },
    chat_message: { room, connection: 'c1' },
  }, {
    eid,
    text:
      '@Matthew, it is live on yaks.app. Ember says thanks. @Ember, @Bob, hi.',
  }, await peopleIn(p.env, store.g, room))
  assertEquals(row.doc, {
    body:
      '<@700>, it is live on yaks.app. Ember says thanks. <@800>, @Bob, hi.',
  })
  // The Operator is told those names, one account's together.
  assertStringIncludes(
    await toMention(p.env, store.g, room),
    '@mattp or @Matthew',
  )
})

// What the Operator reads back of a room (chat.ts `recent`): by the bot that
// speaks for the connection, and only in a server that connection serves.
test("a room is read back by its connection's bot, only in the servers it serves", async () => {
  let p = hosted('a probe secret', {
    VAULT: d1() as unknown as D1Like,
    VAULT_KEY: KEY,
  })
  // `gone` holds no credential: an ask, never connected.
  let ours = heldEid('connection:ours'), gone = crypto.randomUUID()
  let connection = { integration: 'discord', account: 'barn' }
  await meta(p.env).apply([
    registration('discord', { id: 'app', secret: 's', bot: 'BOT' }),
    heldConnection(
      { ...connection, owner: crypto.randomUUID() },
      'connection:ours',
    ),
    {
      entity: { eid: gone },
      connection: { ...connection, owner: crypto.randomUUID() },
    },
  ], KERNEL)
  let asked: string[] = []
  let was = globalThis.fetch
  globalThis.fetch = discordApi(asked)
  try {
    let page = { before: 'm1', limit: 30 }
    let read = (connection: string, room: string, server?: string) =>
      recent(p.env, 'discord', { connection, room, server }, page)
    assertEquals(
      (await read(ours, 'general', 'barn')).map((s) => [s.id, s.server]),
      [['m0', 'barn']],
    )
    await assertRejects(() => read(ours, 'lobby'), Error, 'not in its')
    await assertRejects(
      () => read(gone, 'general', 'barn'),
      Error,
      'no server',
    )
    assertEquals(asked, [
      'GET channels/general/messages?before=m1&limit=30',
      'GET channels/lobby',
    ])
  } finally {
    globalThis.fetch = was
  }
})

// `api_call` on Discord (chat.ts `apiRead`): one GET of anything a member of
// a room the Operator was addressed in sees there, as the room's bot, in its
// own server alone: never a room only some members see that nobody talking
// was in, nor a path its API does not read.
test("Discord's API is read as the bot, for what a member of the room sees, in its own server alone", async () => {
  let p = hosted('a probe secret', {
    VAULT: d1() as unknown as D1Like,
    VAULT_KEY: KEY,
  })
  let ours = heldEid('connection:barn-api')
  await meta(p.env).apply([
    registration('discord', { id: 'app', secret: 's', bot: 'BOT' }),
    heldConnection(
      { integration: 'discord', account: 'barn', owner: crypto.randomUUID() },
      'connection:barn-api',
    ),
  ], KERNEL)
  let view = String(1 << 10)
  let everyone = { id: 'barn', name: '@everyone', permissions: view }
  let api: Record<string, unknown> = {
    'channels/general': { id: 'general', type: 0, guild_id: 'barn' },
    'channels/loft': {
      id: 'loft',
      type: 0,
      guild_id: 'barn',
      permission_overwrites: [{ id: 'barn', allow: '0', deny: view }],
    },
    'channels/general/messages/pins': [{ content: 'Pinned: bring chairs' }],
    'guilds/barn': { id: 'barn', name: 'Barn Folk', roles: [everyone] },
    'guilds/barn/roles': [everyone],
  }
  let asked: string[] = []
  let was = globalThis.fetch
  globalThis.fetch = (input) => {
    let path = String(input instanceof Request ? input.url : input)
      .replace('https://discord.com/api/v10/', '')
    asked.push(path)
    return Promise.resolve(Response.json(api[path] ?? {}))
  }
  let read = (path: string) =>
    apiRead(p.env, 'discord', { connection: ours, rooms: ['general'] }, path)
      .then((r) => r.body, (e: Error) => e.message)
  try {
    assertStringIncludes(
      await read('/channels/general/messages/pins'),
      'Pinned: bring chairs',
    )
    assertStringIncludes(await read('/guilds/barn/roles'), '@everyone')
    assertEquals(
      await read('/channels/loft/messages'),
      'Room loft is one only some members see, and nobody talking to you was in it.',
    )
    assertStringIncludes(
      await read('/users/@me/guilds'),
      "Discord's API reads only",
    )
    assertEquals(
      await read('/guilds/999/roles'),
      "Server 999 is not one this space's Discord bot serves.",
    )
  } finally {
    globalThis.fetch = was
  }
  assertEquals(
    asked.filter((a) =>
      !a.startsWith('channels/') && !a.startsWith('guilds/barn')
    ),
    [],
  )
  assertEquals(asked.includes('channels/loft/messages'), false)
})

// yaks.app's bot goes by the Operator's name in each server a space added it
// to (chat.ts `connected`, `renamed`): its nickname there, set by the bot
// that speaks for the connection, and set again when the Operator is
// renamed; a connection that is not connected names nothing.
test("yaks.app's bot goes by its space's Operator's name in the server it was added to, and again once renamed", async () => {
  let p = hosted('a probe secret', {
    VAULT: d1() as unknown as D1Like,
    VAULT_KEY: KEY,
  })
  let at = meta(p.env)
  let dir = directory({ fetch: over(at) })
  await at.apply([
    registration('discord', { id: 'app', secret: 's', bot: 'BOT' }),
    {
      entity: { eid: '$space' },
      space: { slug: 'ada', store: 'ada' },
      operator: { name: 'Pip' },
    },
  ], KERNEL)
  let space = (await dir.space('ada'))!
  // `gone` holds no credential: an ask, never connected.
  let ours = heldEid('connection:ours'), gone = crypto.randomUUID()
  let connection = (account: string) => ({
    integration: 'discord',
    owner: space.eid,
    account,
  })
  await at.apply([
    heldConnection(connection('barn'), 'connection:ours'),
    { entity: { eid: gone }, connection: connection('mill') },
  ], KERNEL)
  let asked: string[] = []
  let was = globalThis.fetch
  globalThis.fetch = (input, init) => {
    let h = init?.headers as Record<string, string>
    asked.push(
      `${init?.method} ${String(input)} ${h.authorization} ${init?.body}`,
    )
    return Promise.resolve(Response.json({}))
  }
  try {
    await connected(p.env, ours)
    await connected(p.env, gone)
    await at.apply([{
      entity: { eid: space.eid },
      operator: { name: 'Wren' },
    }])
    await renamed(p.env, space.eid)
    let patch =
      'PATCH https://discord.com/api/v10/guilds/barn/members/@me Bot BOT'
    assertEquals(asked.filter((a) => a.startsWith('PATCH')), [
      `${patch} {"nick":"Pip"}`,
      `${patch} {"nick":"Wren"}`,
    ])
  } finally {
    globalThis.fetch = was
  }
})

// Profile's Connect Discord, the person's `chatLink` rows (side.ts
// `personRows`): any member links their own Discord account, offered once
// yaks.app keeps its bot, and named by what Discord calls them once linked.
test('Profile offers each person their own Discord link, and names the accounts they linked', async () => {
  let p = hosted('a probe secret', {
    VAULT: d1() as unknown as D1Like,
    VAULT_KEY: KEY,
  })
  let ann = crypto.randomUUID(), bob = crypto.randomUUID()
  let links = async (person: string) =>
    chatLinksOf(
      await personRows(
        directory({ fetch: over(meta(p.env)) }),
        person,
        CHAT_LINKS,
        p.env,
      ),
    )
  assertEquals(await links(ann), [])
  await meta(p.env).apply([
    registration('discord', { id: 'app', secret: 's', bot: 'BOT' }),
    heldConnection({
      integration: 'discord-account',
      owner: ann,
      account: '4242',
      title: 'Ann',
    }),
  ], KERNEL)
  let offer = { platform: 'Discord', integration: 'discord-account' }
  assertEquals(await links(ann), [{ ...offer, accounts: ['Ann'] }])
  assertEquals(await links(bob), [{ ...offer, accounts: [] }])
})
