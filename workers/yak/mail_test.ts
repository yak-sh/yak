/// <reference lib="deno.ns" />
// An app's mailbox, end to end (T-33686): the address derivation both ways,
// and a letter written into a real Store over the workerd stand-in, sent
// through a fake Email Sending binding.
//
// Nothing is stubbed between the batch and the send but the binding itself:
// the vocabulary is loaded, the tables are planted, @yaks/graph's apply()
// runs the guard and the effects, and what the transport was handed is what
// @yaks/mail composed out of the rows.
//
// The meter is here too (T-33688), and for the same reason: the second store
// in these tests is the directory — the same class, woken on the platform's own
// vocabulary because of the name it is given — so a letter counted against a
// space is counted through the wire that counts it in life.
import { line } from '@yaks/query'
import type { Binding } from '@yaks/cloudflare-mail'
import { Undeliverable } from '@yaks/mail'
import { test, until } from '@yaks/testing'
import { assert, assertEquals } from '@std/assert'
import type { Frame } from '@yaks/api'
import { connect, need } from '@yaks/connections'
import type { D1Like } from '@yaks/d1'
import type { Bundle } from '@yaks/graph'
import { d1 } from '../../packages/d1/testing.ts'
import { platform as runtime, state } from './testing.ts'
import { storeOf } from './speaks.ts'
import { type Namespace } from '@yaks/durable-object/door'
import { PLATFORM_STORE } from '@yaks/platform/names'
import { bounce, FROM, mail, mailable, REPLY_TO } from './mail.ts'
import { posts } from './config.ts'
import { setMailSender } from './mail-sender.ts'
import { directoryOf } from './directory.ts'
import { operatorPost } from './metered.ts'
import { letterRows as operatorLetter } from './operator-channels.ts'
import type { Env } from './env.ts'
import { ctxOf } from './connections.ts'
import { Store } from './graph.ts'
import { KERNEL, type Meta, metaOf } from '@yaks/platform/meta'
import { monthOf } from '@yaks/platform/meter'
import {
  addressed,
  heldBy,
  mailedTo,
  outgoing,
  type Reads,
  transport,
} from './post.ts'
import { mailFrom } from '@yaks/platform/host'
import { type Host, seeding } from './directory.ts'
import type { App, Space } from '@yaks/platform/directory-types'

test('an app writes from a local part at the apex, or at its mail domain', () => {
  assertEquals(mailFrom('ada', 'cookbook'), 'ada.cookbook@yaks.app')
  assertEquals(mailFrom('ada', null), 'ada@yaks.app')
  assertEquals(
    mailFrom('ada', 'cookbook', {}, 'ada.example'),
    'cookbook@ada.example',
  )
  assertEquals(mailFrom('ada', null, {}, 'ada.example'), 'ada@ada.example')
})

test('an address spells a place before the directory is asked', () => {
  assertEquals(addressed('Ada.Cookbook@yaks.app'), {
    space: 'ada',
    app: 'cookbook',
  })
  assertEquals(addressed('Clerk@Ada.Yaks.App'), {
    space: 'ada',
    local: 'clerk',
  })
  assertEquals(addressed('clerk@mail.ada.example'), {
    host: 'mail.ada.example',
    local: 'clerk',
  })
  for (
    let nobody of [
      'a.b.c@yaks.app',
      'ada.@yaks.app',
      'Ada_Lovelace@yaks.app',
      'x@a.b.yaks.app',
      'nope',
    ]
  ) assertEquals(addressed(nobody), null, nobody)
})

// A directory of one space, ada (once lovelace), with a front page, a
// cookbook (once recipes), an app in the trash, a domain aimed at the space
// and one aimed at the cookbook.
let AT_ADA = { eid: 'ada', slug: 'ada' } as unknown as Space
let APPS: Record<string, App> = {
  home: { eid: 'home', slug: 'home', home: true } as unknown as App,
  cookbook: { eid: 'cookbook', slug: 'cookbook' } as unknown as App,
  gone: { eid: 'gone', slug: 'gone', trashed: '2026-11-01' } as unknown as App,
}
let FORMER: Record<string, string> = { recipes: 'cookbook' }
let AIMED: Record<string, App | null> = {
  'ada.example': null,
  'cook.example': APPS.cookbook,
}
let dir: Reads = {
  answering: (slug) =>
    Promise.resolve(['ada', 'lovelace'].includes(slug) ? AT_ADA : null),
  answeringApp: (_, slug) =>
    Promise.resolve(APPS[FORMER[slug] ?? slug] ?? null),
  serves: (host) =>
    Promise.resolve(
      host in AIMED
        ? { space: AT_ADA, app: AIMED[host], host: {} as unknown as Host }
        : null,
    ),
  home: () => Promise.resolve(APPS.home),
}

test('an address lands where its hostname does on the web', async () => {
  // The app's eid, `ada` for the space's own mailbox, null for nobody's.
  let cases: [string, string | null][] = [
    ['ada.cookbook@yaks.app', 'cookbook'],
    ['cookbook@ada.yaks.app', 'cookbook'],
    ['cookbook@ada.example', 'cookbook'],
    ['cookbook@mail.ada.example', 'cookbook'],
    ['Ada@Yaks.App', 'ada'],
    ['clerk@ada.yaks.app', 'ada'],
    ['clerk@ada.example', 'ada'],
    ['clerk@mail.ada.example', 'ada'],
    ['john.doe@ada.example', 'ada'],
    // Every address at a hostname aimed at one app is that app.
    ['clerk@cook.example', 'cookbook'],
    ['anything@mail.cook.example', 'cookbook'],
    // A former slug answers, at the apex and on the subdomain.
    ['lovelace.recipes@yaks.app', 'cookbook'],
    ['recipes@lovelace.yaks.app', 'cookbook'],
    ['clerk@lovelace.yaks.app', 'ada'],
    // An app the apex names that the space has not got, or in the trash.
    ['ada.nothere@yaks.app', null],
    ['ada.gone@yaks.app', null],
    ['gone@ada.yaks.app', null],
    ['gone@ada.example', null],
    // Nobody's space, and a hostname nobody attached.
    ['clerk@bob.yaks.app', null],
    ['ana@example.com', null],
    ['ana@mail.example.com', null],
  ]
  for (let [address, held] of cases) {
    let box = await mailedTo(address, dir)
    assertEquals(box ? (box.app?.eid ?? box.space.eid) : null, held, address)
  }
})

test('every address an app writes from is one it can be written to', async () => {
  for (let domain of [null, 'ada.example', 'cook.example']) {
    let to = mailFrom('ada', 'cookbook', {}, domain)
    assertEquals(await heldBy(to, 'cookbook', dir), true, to)
  }
  for (let domain of [null, 'ada.example']) {
    let to = mailFrom('ada', null, {}, domain)
    assertEquals(await heldBy(to, 'home', dir), true, to)
    assertEquals(await heldBy(to, 'cookbook', dir), false, to)
  }
})

// A deploy can send when it has the local adapter, or a token and an account;
// the account may be the Worker's own (CF_ACCOUNT), so the token is the one
// secret a deploy must set. Staging with only the Connect secret cannot.
test('mailable: the token is the one secret a deploy needs', async () => {
  assertEquals(await mailable({}), false)
  assertEquals(await mailable({ MAIL_DEV: '1' }), true)
  assertEquals(await mailable({ MAIL_TOKEN: 't' }), false)
  assertEquals(await mailable({ MAIL_TOKEN: 't', CF_ACCOUNT: 'acct' }), true)
})

test('platform mail: the Worker account carries the send', async () => {
  let urls: string[] = []
  let real = globalThis.fetch
  globalThis.fetch = ((url: string) => {
    urls.push(url)
    return Promise.resolve(Response.json({ success: true }))
  }) as unknown as typeof fetch
  try {
    let { sender } = await transport({
      MAIL_TOKEN: 't',
      CF_ACCOUNT: 'acct',
      MAIL_API: 'https://api.test',
    }, posts.platform)
    await sender!.send({
      from: FROM,
      to: 'a@b.c',
      subject: 's',
      text: 'b',
      html: '<p>b</p>',
    })
  } finally {
    globalThis.fetch = real
  }
  assertEquals(urls, ['https://api.test/accounts/acct/email/sending/send'])
})

// The binding, faked: what it was handed, and a refusal on demand — the
// provider failure a letter has to come to rest on rather than disappear into.
//
// It holds the payload to the contract the runtime publishes for `send()` —
// Email Sending's Workers API takes `{from, to, subject, text?, html?}` — so a
// fake can never accept a shape the binding would refuse. The runtime's own
// binding is held once, end to end, at the bottom of this file.
let outbox = (refuse?: string) => {
  let sent: Record<string, unknown>[] = []
  return {
    sent,
    send: (l: Record<string, unknown>) => {
      if (refuse) return Promise.reject(new Error(refuse))
      for (let k of ['from', 'to', 'subject']) {
        if (!l[k] || typeof l[k] != 'string') {
          return Promise.reject(new Error(`send: ${k} is required`))
        }
      }
      sent.push(l)
      return Promise.resolve({ messageId: `<m${sent.length}@yaks.app>` })
    },
  }
}

// A hibernatable socket, faked: what it was sent, in order. It was opened by
// the caller `v` vouches for, and holds what the handshake attaches to a
// page's socket (@yaks/durable-object `accept`): who reads, and who writes.
let wire = (v: Vouch, received = (_frame: Frame) => {}) => {
  let sent: Frame[] = []
  let held: unknown = {
    read: { person: v.person, level: v.role },
    writer: { actor: { by: v.person } },
  }
  return {
    sent,
    readyState: 1,
    send: (data: string) => {
      let frame = JSON.parse(data) as Frame
      sent.push(frame)
      received(frame)
    },
    serializeAttachment: (v: unknown) => {
      held = JSON.parse(JSON.stringify(v))
    },
    deserializeAttachment: () => held,
  }
}

let APP = 'a0000000-0000-4000-8000-000000000001'
let ADA = 'b0000000-0000-4000-8000-000000000002'
let ANA = 'c0000000-0000-4000-8000-000000000003'
let NOTE = 'd0000000-0000-4000-8000-000000000004'

type Vouch = {
  person?: string
  role?: string
  access?: string
  kernel?: boolean
  policy?: number
  bcc?: string
}

let headers = (v: Vouch = {}): Record<string, string> => ({
  'x-store': 'ada/cookbook',
  'x-yak-app': APP,
  'x-yak-mail': 'ada.cookbook@yaks.app',
  'x-yak-access': v.access ?? 'private',
  ...(v.person ? { 'x-yak-person': v.person } : {}),
  ...(v.role ? { 'x-yak-role': v.role } : {}),
  ...(v.kernel ? { 'x-yak-kernel': '1' } : {}),
  ...(v.policy != null ? { 'x-yak-policy': String(v.policy) } : {}),
  ...(v.bcc != null ? { 'x-yak-bcc': v.bcc } : {}),
})

let owner: Vouch = { person: ADA, role: 'owner' }

let post = (store: Store, path: string, body: unknown, v?: Vouch) =>
  store.fetch(
    new Request(`http://store${path}`, {
      method: 'POST',
      headers: headers(v),
      body: JSON.stringify(body),
    }),
  )

// The directory, as a namespace with one object in it: the Store class again,
// woken on the platform's vocabulary because `storeOf` names it `yak/platform`.
// This is what a letter's meter is written through (metered.ts `metering`), so
// nothing about the count is stubbed either.
let SPACE = 'e0000000-0000-4000-8000-000000000005'

let hosted = (
  ctx = state(),
  bindings: ConstructorParameters<typeof Store>[1] = {},
) => {
  let p = runtime('mail fixture')
  return p.register('mail store', ctx, () => new Store(ctx, bindings))
}

let platform = async (
  meter?: Record<string, unknown>,
  members: Bundle[] = [],
) => {
  let dir = hosted(state(PLATFORM_STORE))
  let ns: Namespace = {
    idFromName: (name: string) => name,
    get: () => ({ fetch: (req: Request) => dir.fetch(req) }),
  }
  let store = metaOf(storeOf(ns, PLATFORM_STORE))
  await store.apply([{
    entity: { eid: SPACE },
    space: { slug: 'ada', store: 'ada' },
    doc: { title: 'Ada' },
    ...(meter ? { meter: { month: monthOf(new Date()), ...meter } } : {}),
  }, {
    entity: { eid: APP },
    app: { slug: 'cookbook', space: SPACE, access: 'private' },
  }, ...members], KERNEL)
  // What the space has spent this month, as the directory holds it.
  let spent = async () => {
    let [row] = await store.query(line`.entity.eid=${SPACE}&?meter`)
    return (row?.meter ?? {}) as { emails?: number }
  }
  return { ns, spent }
}

// A store holding the cookbook, with a post room bound to `mail` and, unless a
// test says otherwise, a directory to meter against.
let cookbook = async (
  mail = outbox(),
  v = owner,
  ctx = state(),
  ns?: Namespace,
) => {
  let store = hosted(ctx, { MAIL: mail, ...(ns ? { STORE: ns } : {}) })
  assertEquals((await post(store, '/vocab', {}, v)).status, 200)
  return { store, mail, ctx }
}

// The letter as an app writes one: the recipient as an entity wearing an
// address, and the letter itself — a `doc` for the words, `mail` for the
// envelope, `deliver` for the ask.
let letter = (body = 'Bring a dish.') => [
  { entity: { eid: ANA }, email: { address: 'ana@example.com' } },
  {
    entity: { eid: NOTE },
    doc: { title: 'Potluck Friday', body },
    mail: {},
    deliver: { to: ANA },
  },
]

// One row, whole: `*` is the listing's word for "every component", which is
// what a test asserting on an outcome stamped by an effect wants.
let read = async (store: Store, eid: string, v = owner): Promise<Bundle> => {
  let q = encodeURIComponent(`.entity.eid=${eid}&*`)
  let r = await store.fetch(
    new Request(`http://store/query?q=${q}`, { headers: headers(v) }),
  )
  return (await r.json() as Bundle[])[0]
}

// Delivery is a recorded effect outcome, separate from the write accepting
// the letter. Read through the same page door that observes that outcome.
let settled = (store: Store, eid = NOTE) =>
  until(async () => {
    let row = await read(store, eid)
    return row?.delivered || row?.bounced
  })

// The receipt beside a sale is written by the platform through the kernel's
// door (sell.ts `asApp`), and it leaves from the app like any other letter.
test("the platform's receipt leaves from the app's own address", async () => {
  let { store, mail } = await cookbook()
  let platform: Vouch = { person: APP, role: 'editor', kernel: true }
  assertEquals((await post(store, '/apply', letter(), platform)).status, 200)
  await settled(store)
  assertEquals(mail.sent[0]?.from, 'ada.cookbook@yaks.app')
})

// A store merge writes another app's rows as they are (@yaks/platform/store-merge-tool): a
// letter that already left keeps the address and connection it left by, and
// is not sent again.
test('a letter written as it is keeps its sender and is not sent again', async () => {
  let { store, mail } = await cookbook()
  let kernel: Vouch = { person: APP, role: 'editor', kernel: true }
  let [ana, note] = letter()
  let envelope = {
    from: 'ada.give@yaks.app',
    connection: SPACE,
    to: 'ana@example.com',
    message_id: 'm9@yaks.app',
  }
  let carried = {
    ...note,
    mail: envelope,
    delivered: { at: '2026-01-02T03:04:05.000Z' },
  }
  assertEquals(
    (await post(store, '/apply?stamp=0', [ana, carried], kernel)).status,
    200,
  )
  let kept = async () => {
    let row = (await read(store, NOTE)).mail as Record<string, unknown>
    return Object.fromEntries(
      Object.keys(envelope).map((name) => [name, row[name]]),
    )
  }
  assertEquals(await kept(), envelope)
  // A letter written after it has left by the time the first would have.
  let later = crypto.randomUUID()
  let next = { ...note, entity: { eid: later } }
  assertEquals((await post(store, '/apply', [next], owner)).status, 200)
  await settled(store, later)
  assertEquals(mail.sent.length, 1)
  assertEquals(await kept(), envelope)
})

test("a member's letter leaves from the app's own address", async () => {
  let { store, mail } = await cookbook()
  assertEquals((await post(store, '/apply', letter(), owner)).status, 200)
  await settled(store)
  assertEquals(mail.sent.length, 1)
  let [sent] = mail.sent
  assertEquals(sent.from, 'ada.cookbook@yaks.app')
  assertEquals(sent.to, 'ana@example.com')
  assertEquals(sent.subject, 'Potluck Friday')
  assertEquals(sent.text, 'Bring a dish.')
  assert(String(sent.html).includes('<p>Bring a dish.</p>'))
  // And what became of it is a row, not a log line.
  let row = await read(store, NOTE)
  assert(row.delivered)
  let envelope = row.mail as { to?: string; message_id?: string }
  assertEquals(envelope.to, 'ana@example.com')
  // The Message-ID it left with, which is what a reply to it threads on.
  assertEquals(envelope.message_id, 'm1@yaks.app')
  assertEquals(row.bounced, undefined)
})

// The whole point of writing the outcome through apply() rather than straight
// through storage (T-34044): a page watching the letter is told it left, in the
// same second, instead of finding out on its next query.
test('a page watching the letter is told it left', async () => {
  let ctx = state()
  let { ns } = await platform(undefined, [
    { entity: { eid: ADA }, person: {} },
    {
      entity: { eid: crypto.randomUUID() },
      member: { space: SPACE, person: ADA, role: 'owner' },
    },
  ])
  let sender = { ...owner, policy: 0 }
  let { store, mail } = await cookbook(outbox(), sender, ctx, ns)
  let bundles = (f: Frame) => (f.bundles ?? []) as Bundle[]
  let heard = new Set<string>()
  let ws = wire(sender, (frame) => {
    if (bundles(frame).some((b) => b.entity.eid == NOTE && b.delivered)) {
      heard.add(frame.id)
    }
  })
  ctx.live.push(ws)
  // The raw feed carries batches exactly as applied, so a `delivered` bundle in
  // one can only have come from the effect's own apply().
  await store.webSocketMessage(
    ws,
    JSON.stringify({ subscribe: true, id: 'all' }),
  )
  // And the page-shaped ask: the letters that have left.
  await store.webSocketMessage(
    ws,
    JSON.stringify({ subscribe: '.delivered', id: 'note' }),
  )
  await until(() => ws.sent.length > 0)
  assertEquals(ws.sent.length, 1) // the raw feed opens with no set at all
  assertEquals((ws.sent[0] as { id: string }).id, 'note')

  assertEquals((await post(store, '/apply', letter(), sender)).status, 200)
  await until(() => heard.has('all') && heard.has('note'))
  assertEquals(mail.sent.length, 1)

  let cast = ws.sent.filter((f) =>
    bundles(f).some((b) => b.entity.eid == NOTE && b.delivered)
  )
  // Both subscriptions heard it: the raw feed as the batch the effect wrote,
  // the query as a letter that now matches.
  assertEquals([...new Set(cast.map((f) => f.id))].sort(), ['all', 'note'])
  let raw = bundles(cast.find((f) => f.id == 'all')!)
  assertEquals(
    (raw.find((b) => b.delivered)!.mail as { message_id?: string }).message_id,
    'm1@yaks.app',
  )
})

test("the from address is the platform's word, never the batch's", async () => {
  let { store, mail } = await cookbook()
  let forged = letter()
  forged[1].mail = { from: 'billing@stripe.com' }
  assertEquals((await post(store, '/apply', forged, owner)).status, 200)
  await settled(store)
  assertEquals(mail.sent[0].from, 'ada.cookbook@yaks.app')
})

test('app and Operator letters use the verified custom domain and its scoped sender', async () => {
  let { ns } = await platform()
  let meta = metaOf(storeOf(ns, PLATFORM_STORE))
  let domain = 'mail.ada.example'
  await meta.apply([{
    entity: { eid: crypto.randomUUID() },
    hostname: {
      name: 'ada.example',
      stage: 'active',
      serves: SPACE,
      at: new Date().toISOString(),
    },
    mail_domain: { name: domain, via: 'resend' },
  }], KERNEL)
  let sent = new Map<string, string | null>()
  let env = {
    STORE: ns,
    MAIL_VIA: 'resend',
    RESEND_TOKEN: 'platform-key',
    VAULT: d1() as unknown as D1Like,
    VAULT_KEY: btoa(String.fromCharCode(...new Uint8Array(32).fill(17))),
    MAIL_FETCH: (_url: string, init: RequestInit) => {
      sent.set(
        JSON.parse(String(init.body)).from,
        new Headers(init.headers).get('authorization'),
      )
      return Promise.resolve(Response.json({ id: 'accepted' }))
    },
  }
  let store = hosted(state(), env)
  let put = (path: string, rows: unknown) =>
    store.fetch(
      new Request(`http://store${path}`, {
        method: 'POST',
        headers: {
          ...headers(owner),
          'x-yak-space': SPACE,
          'x-yak-at': 'ada/cookbook',
        },
        body: JSON.stringify(rows),
      }),
    )
  let send = async () => {
    let rows = letter()
    let eid = rows[1].entity.eid = crypto.randomUUID()
    assertEquals((await put('/apply', rows)).status, 200)
    await settled(store, eid)
    return (await read(store, eid)).mail
  }
  assertEquals((await put('/vocab', {})).status, 200)
  await setMailSender(env, domain, false, 'scoped-key')
  let standard = await send() as { from: string }
  assertEquals(standard.from, 'ada.cookbook@yaks.app')
  await setMailSender(env, domain, true)
  let custom = await send() as { from: string }
  assertEquals(custom.from, `cookbook@${domain}`)
  let space = (await directoryOf(ns).at(SPACE))!
  let [, operator] = await operatorLetter(env as Env, space, {
    eid: crypto.randomUUID(),
    to: 'ana@example.com',
    title: 'An Operator letter',
    body: 'Hello',
  })
  let from = (operator.mail as { from: string }).from
  assertEquals(from, `ada@${domain}`)
  await operatorPost(env).send({
    from,
    to: 'ana@example.com',
    subject: 'An Operator letter',
    text: 'Hello',
    html: '<p>Hello</p>',
  })
  let authorizations = new Map([...sent].map(([from, auth]) => [
    from.match(/<([^>]+)>/)?.[1] ?? from,
    auth,
  ]))
  assertEquals(
    authorizations,
    new Map([
      ['ada.cookbook@yaks.app', 'Bearer platform-key'],
      [`cookbook@${domain}`, 'Bearer scoped-key'],
      [`ada@${domain}`, 'Bearer scoped-key'],
    ]),
  )
})

test("a letter leaves from the app's own address it names, at a domain the account sends from", async () => {
  let { ns } = await platform()
  let meta = metaOf(storeOf(ns, PLATFORM_STORE))
  let domain = 'books.example'
  await meta.apply([{
    entity: { eid: crypto.randomUUID() },
    hostname: {
      name: domain,
      stage: 'active',
      serves: SPACE,
      at: new Date().toISOString(),
    },
    mail_domain: { name: domain, via: 'binding' },
  }], KERNEL)
  let bound: string[] = [], resent: string[] = []
  let env = {
    STORE: ns,
    MAIL_VIA: 'resend',
    RESEND_TOKEN: 'platform-key',
    MAIL: {
      send: (m: { from: string | { email: string } }) => {
        bound.push(typeof m.from == 'string' ? m.from : m.from.email)
        return Promise.resolve({ messageId: '<b1@books.example>' })
      },
    },
    MAIL_FETCH: (_url: string, init: RequestInit) => {
      resent.push(JSON.parse(String(init.body)).from)
      return Promise.resolve(Response.json({ id: 'accepted' }))
    },
  }
  let store = hosted(state(), env)
  let put = (path: string, rows: unknown) =>
    store.fetch(
      new Request(`http://store${path}`, {
        method: 'POST',
        headers: {
          ...headers(owner),
          'x-yak-space': SPACE,
          'x-yak-at': 'ada/cookbook',
        },
        body: JSON.stringify(rows),
      }),
    )
  let send = async (from: string) => {
    let rows = letter()
    let eid = rows[1].entity.eid = crypto.randomUUID()
    rows[1].mail = { from }
    assertEquals((await put('/apply', rows)).status, 200)
    await settled(store, eid)
    return ((await read(store, eid)).mail as { from: string }).from
  }
  assertEquals((await put('/vocab', {})).status, 200)
  assertEquals(await send(`cookbook@${domain}`), `cookbook@${domain}`)
  assertEquals(
    await send('cookbook@elsewhere.example'),
    'ada.cookbook@yaks.app',
  )
  assertEquals(bound, [`cookbook@${domain}`])
  assertEquals(resent, ['ada.cookbook@yaks.app'])
})

test('an anonymous visitor to an open app may not send', async () => {
  let { store, mail } = await cookbook()
  // Open: @yaks/member admits the write, and the post room refuses the ask.
  let anyone: Vouch = { access: 'open' }
  let r = await post(store, '/apply', letter(), anyone)
  assertEquals(r.status, 403)
  assertEquals((await r.json() as { error?: string }).error, 'Denied')
  assertEquals(mail.sent.length, 0)
  // The batch was refused whole: the letter is not in the store either.
  assertEquals(await read(store, NOTE), undefined)
})

test('an open app still takes an anonymous write that is not a letter', async () => {
  let { store } = await cookbook()
  let r = await post(store, '/apply', [{
    entity: { eid: NOTE },
    doc: { title: 'Signed the guestbook' },
  }], { access: 'open' })
  assertEquals(r.status, 200)
})

test('a provider failure comes to rest on the letter', async () => {
  let { store } = await cookbook(outbox('550 mailbox unavailable'))
  assertEquals((await post(store, '/apply', letter(), owner)).status, 200)
  await settled(store)
  let row = await read(store, NOTE)
  assertEquals(
    (row.bounced as { reason?: string }).reason,
    'The letter did not leave: the mail service did not accept it.',
  )
  assertEquals(row.delivered, undefined)
})

test('a deploy with no binding bounces rather than swallows', async () => {
  let store = hosted()
  assertEquals((await post(store, '/vocab', {}, owner)).status, 200)
  assertEquals((await post(store, '/apply', letter(), owner)).status, 200)
  await settled(store)
  let row = await read(store, NOTE)
  assertEquals(
    (row.bounced as { reason?: string }).reason,
    'The letter did not leave: the mail service did not accept it.',
  )
})

test('the same letter written twice is sent once', async () => {
  let { store, mail } = await cookbook()
  assertEquals((await post(store, '/apply', letter(), owner)).status, 200)
  await settled(store)
  // The replay: the same bundles, the same eids. `mail` and `deliver` are
  // already there, so nothing is created and no handler wakes; a handler that
  // did wake would find the `delivered` and leave the letter alone.
  assertEquals((await post(store, '/apply', letter(), owner)).status, 200)
  await settled(store)
  assertEquals(mail.sent.length, 1)
})

// The owner's copy is the directory's word on the app (`bcc`), said on every
// request: each letter to somebody else leaves Bcc'd to it, a reply to one is
// copied there, and once it is taken away nobody is copied.
test("an app's letters copy the owner the directory names", async () => {
  let { store, mail } = await cookbook()
  let copied = { ...owner, bcc: 'jeff@yak.sh' }
  assertEquals((await post(store, '/apply', letter(), copied)).status, 200)
  await settled(store)
  assertEquals(mail.sent[0].bcc, ['jeff@yak.sh'])
  let reply = crypto.randomUUID()
  let answer = [{
    entity: { eid: reply },
    doc: { title: 'Re: Potluck Friday', body: 'I will bring soup.' },
    mail: {
      from: 'ana@example.com',
      to: 'ada.cookbook@yaks.app',
      reply_to: NOTE,
    },
  }]
  assertEquals((await post(store, '/apply', answer, copied)).status, 200)
  await until(() => mail.sent.length == 2)
  assertEquals(mail.sent[1].to, 'jeff@yak.sh')
  assert(String(mail.sent[1].text).includes('I will bring soup.'))
  let later = crypto.randomUUID()
  let again = [{
    entity: { eid: later },
    doc: { title: 'Dessert', body: 'Pie.' },
    mail: {},
    deliver: { to: ANA },
  }]
  let off = { ...owner, bcc: '' }
  assertEquals((await post(store, '/apply', again, off)).status, 200)
  await settled(store, later)
  assertEquals(mail.sent[2].bcc, undefined)
})

test('a letter with no ask to send is kept, not sent', async () => {
  let { store, mail } = await cookbook()
  let draft = [{
    entity: { eid: NOTE },
    doc: { title: 'Potluck Friday', body: 'Bring a dish.' },
    mail: {},
  }]
  assertEquals((await post(store, '/apply', draft, owner)).status, 200)
  assertEquals(mail.sent.length, 0)
  // And it goes the moment it gains one.
  assertEquals(
    (await post(store, '/apply', [
      { entity: { eid: ANA }, email: { address: 'ana@example.com' } },
      { entity: { eid: NOTE }, deliver: { to: ANA } },
    ], owner)).status,
    200,
  )
  await settled(store)
  assertEquals(mail.sent.length, 1)
})

// ---- the meter (T-33688) ----------------------------------------------------

test('a letter delivered is one letter on the month', async () => {
  let { ns, spent } = await platform()
  let { store, mail } = await cookbook(outbox(), owner, state(), ns)
  assertEquals((await post(store, '/apply', letter(), owner)).status, 200)
  await settled(store)
  assertEquals(mail.sent.length, 1)
  assertEquals((await spent()).emails, 1)
  // And the count is per letter, not per batch or per boot.
  assertEquals(
    (await post(store, '/apply', [
      { entity: { eid: ANA }, email: { address: 'ana@example.com' } },
      {
        entity: { eid: 'd0000000-0000-4000-8000-000000000009' },
        doc: { title: 'Second' },
        mail: {},
        deliver: { to: ANA },
      },
    ], owner)).status,
    200,
  )
  await settled(store, 'd0000000-0000-4000-8000-000000000009')
  assertEquals((await spent()).emails, 2)
})

test('a letter that bounced costs the space nothing', async () => {
  let { ns, spent } = await platform()
  let { store } = await cookbook(
    outbox('550 mailbox unavailable'),
    owner,
    state(),
    ns,
  )
  assertEquals((await post(store, '/apply', letter(), owner)).status, 200)
  await settled(store)
  assertEquals(
    ((await read(store, NOTE)).bounced as { reason?: string }).reason,
    'The letter did not leave: the mail service did not accept it.',
  )
  // An attempt is not a letter: nothing left, so nothing is counted.
  assertEquals((await spent()).emails ?? 0, 0)
})

test('past the month allowance a send bounces naming the ceiling', async () => {
  let { ns, spent } = await platform({ emails: 100 })
  let { store, mail } = await cookbook(outbox(), owner, state(), ns)
  assertEquals((await post(store, '/apply', letter(), owner)).status, 200)
  await settled(store)
  // The transport is never reached, and the refusal is data on the letter.
  assertEquals(mail.sent.length, 0)
  let why = String(
    ((await read(store, NOTE)).bounced as { reason: string })
      .reason,
  )
  assert(why.includes('100 emails per month'), why)
  assert(why.includes('still arrive'), why)
  // Nothing went, so nothing was counted on top of the hundred.
  assertEquals((await spent()).emails, 100)
})

test('no binding, no letter: the sender that refuses says why', async () => {
  let refused = await outgoing({}).send({
    from: 'ada@yaks.app',
    to: 'ana@example.com',
    subject: 'x',
    text: 'x',
    html: '<p>x</p>',
  }).then(() => null, (e: Error) => e.message)
  assertEquals(refused, 'this deploy has no mail binding')
})

// ---- the binding itself (T-34179) -------------------------------------------

test('platform mail uses the selected Resend sender without the Cloudflare account', async () => {
  let sent: Record<string, unknown>[] = []
  let env = {
    MAIL_VIA: 'resend',
    RESEND_PLATFORM_TOKEN: 'sending-only',
    MAIL_FETCH: (url: string, init: RequestInit) => {
      assertEquals(url, 'https://api.resend.com/emails')
      sent.push(JSON.parse(String(init.body)))
      return Promise.resolve(Response.json({ id: 'provider-id' }))
    },
  }
  assertEquals(
    await mailable({ MAIL_VIA: 'resend', RESEND_TOKEN: 'app-only' }),
    false,
  )
  assert(await mailable(env))
  let { at, store } = directory(env)
  for (let eid of await mail(at)(two)) await left(store, eid)
  assertEquals(sent.map((m) => m.to).sort(), [['jeff@example.com'], [
    'other@example.com',
  ]])
  assertEquals(sent[0].from, `yaks.app <${FROM}>`)
  assertEquals(sent[0].reply_to, REPLY_TO)
  assertEquals(
    await mailable({ MAIL_VIA: 'resend', MAIL_TOKEN: 'cf', CF_ACCOUNT: 'cf' }),
    false,
  )
})

// ---- the platform's own letters (mail.ts) -----------------------------------
//
// A platform letter is rows in the directory, a letter for each reader, which
// the directory's pool sends from the bot address (the only one Email Sending
// signs for), answered at REPLY_TO unless the letter says otherwise.

let ANSWER = 'ann@example.com'
let two = {
  to: ['jeff@example.com', 'other@example.com'],
  subject: 's',
  body: 'b',
}

// The directory alone, sending through `bindings`; `at` is the env a caller
// writes a platform letter from.
let directory = (bindings: ConstructorParameters<typeof Store>[1]) => {
  let dir = hosted(state(PLATFORM_STORE), bindings)
  let ns: Namespace = {
    idFromName: (name: string) => name,
    get: () => ({ fetch: (req: Request) => dir.fetch(req) }),
  }
  return { at: { STORE: ns }, store: metaOf(storeOf(ns, PLATFORM_STORE)) }
}

// A letter's outcome, once the pool has written one.
let left = (store: Meta, eid: string) =>
  until(async () => {
    let [row] = await store.query(
      line`.entity.eid=${eid}&.mail ?delivered ?bounced`,
    )
    return row?.delivered || row?.bounced
  })

let authorizations = new Map<string, string | null>()
let resend = {
  MAIL_VIA: 'resend',
  VAULT: d1() as unknown as D1Like,
  VAULT_KEY: btoa(String.fromCharCode(...new Uint8Array(32).fill(17))),
  MAIL_FETCH: (_url: string, init: RequestInit) => {
    let { from } = JSON.parse(String(init.body))
    authorizations.set(from, new Headers(init.headers).get('authorization'))
    return Promise.resolve(Response.json({ id: 'accepted' }))
  },
}
let connectedMail = directory({
  ...resend,
  STORE: {
    idFromName: (name) => name,
    get: () => {
      throw new Error('The directory called its own stub')
    },
  },
})
let mailEnv = { ...resend, ...connectedMail.at }
let mailConnections = ctxOf(mailEnv)
await seeding(connectedMail.store)
let [mailApp] = await mailConnections.graph.read(
  line`.app.store=${PLATFORM_STORE}`,
)
for (
  let [integration, binding, key] of [
    ['resend-bot', 'RESEND_PLATFORM_TOKEN', 'bot-key'],
    ['resend-app', 'RESEND_TOKEN', 'app-key'],
  ]
) {
  let rows = await mailConnections.graph.apply(
    await need(mailConnections.graph.read, {
      app: mailApp.entity.eid,
      owner: String((mailApp.app as { space: string }).space),
      integration,
      binding,
      hosts: ['api.resend.com'],
    }),
  )
  await connect(mailConnections, rows.find((b) => b.connection)!.entity.eid, {
    key,
  })
}

test('the directory sends from both domains using its own connections', async () => {
  assert(await mailable(mailEnv))
  for (let from of [FROM, 'ada@yaks.app']) {
    let [eid] = await mail(mailEnv)({
      to: 'ana@example.com',
      subject: 'Hello',
      body: 'Hello',
      from,
    })
    assert(await left(connectedMail.store, eid))
  }
  assertEquals(
    authorizations,
    new Map([
      [`yaks.app <${FROM}>`, 'Bearer bot-key'],
      ['yaks.app <ada@yaks.app>', 'Bearer app-key'],
    ]),
  )
})

// What a binding was handed, refusing every address at `refused.example`.
let binding = () => {
  let sent: Parameters<Binding['send']>[0][] = []
  return {
    sent,
    MAIL_VIA: 'binding',
    MAIL: {
      send: (m) =>
        [m.to].flat().some((to) => to.endsWith('@refused.example'))
          ? Promise.reject(new Undeliverable(`refused ${m.to}`))
          : Promise.resolve(void sent.push(m)).then(() => ({})),
    } satisfies Binding,
  }
}

test('a platform letter is a directory row for each reader, sent by its pool', async () => {
  let { sent, ...bindings } = binding()
  let { at, store } = directory(bindings)
  let eids = await mail(at)(two)
  let [answered] = await mail(at)({ ...two, to: REPLY_TO, replyTo: ANSWER })
  for (let eid of [...eids, answered]) await left(store, eid)
  assertEquals(
    sent.map((m) => [m.to, m.replyTo, m.from]),
    [
      ['jeff@example.com', REPLY_TO, { name: 'yaks.app', email: FROM }],
      ['other@example.com', REPLY_TO, { name: 'yaks.app', email: FROM }],
      [REPLY_TO, ANSWER, { name: 'yaks.app', email: FROM }],
    ],
  )
})

// What the sign-in door reads back: the bounce, and whether it was the
// address's own, or nothing for a letter that left.
test('a bounce is read back, naming a refused address', async () => {
  let { at, store } = directory(binding())
  let [gone] = await mail(at)({ ...two, to: 'ann@example.com' })
  let [refused] = await mail(at)({ ...two, to: 'ann@refused.example' })
  assertEquals(await bounce(store, gone), null)
  assertEquals(await bounce(store, refused), {
    reason: 'refused ann@refused.example',
    refused: true,
  })
})
