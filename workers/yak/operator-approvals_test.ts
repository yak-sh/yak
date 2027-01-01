import { approvalAsking } from './operator-lent.ts'
import { needed } from './tools.ts'
// A member's escalating act, where someone else's words may be asking for
// it (T-3155), waits for their tap on every channel: on a link texted to
// their number (T-1864), or given in the answer where only they, signed in,
// open it. A call with no transcript is asked, as most cases here are. The link is spent once, never lapses, and is
// bound to the one act and its arguments.
import { equal, match, test, throws } from '@yaks/testing'
import { assertRejects } from '@std/assert'
import type { Bundle } from '@yaks/graph'
import { Refused } from '@yaks/graph/errors'
import { CallError } from '@yaks/tools/errors'
import { line } from '@yaks/query'
import type { Tool, ToolContext } from '@yaks/session'
import { hostedOperatorMemory } from './testing.ts'
import { opened } from '@yaks/platform/seal'
import {
  acquainted,
  agreed,
  confirming,
  type Spending,
  type Turn,
} from '@yaks/operator/operator-approval-policy'
import { answered, approvals } from '@yaks/operator/operator-approval-answer'
import {
  type Approval,
  digestOf,
  SETTLED,
} from '@yaks/operator/operator-approval-card'
import {
  asker,
  askOf,
  type At,
  waiting,
} from '@yaks/operator/operator-approval-ask'
import { seenBy } from '@yaks/operator/operator-access'
import { approvalCard } from '@yaks/operator/views'
import { settle, waitingFor } from '@yaks/operator/operator-settle'
import type { Member } from '@yaks/operator/operator-route'
import { updatesOf } from '@yaks/operator/operator-updates'
import { updating } from './testing.ts'
import { renderToStaticMarkup as renderToString } from 'react-dom/server'
import type { Env } from './env.ts'
import type { OperatorStore } from '@yaks/operator/operator-store'
import type { Role, Space } from '@yaks/platform/directory-types'

let operatorMemory = await hostedOperatorMemory()

let SECRET = 'secret'
let place = crypto.randomUUID()
let env = { SESSION_SECRET: SECRET } as Env
let store = operatorMemory()
let person = crypto.randomUUID(), session = crypto.randomUUID()
let NUMBER = '+12695550142'
await store.g.apply([{ entity: { eid: session }, session: {} }], {
  trusted: true,
})
let texts: { to: string; words: string }[] = []
let ask = asker(
  approvalAsking(env),
  store,
  { eid: crypto.randomUUID() } as Space,
  { person, session, number: NUMBER },
  (to, words) => Promise.resolve(texts.push({ to, words })),
)

// What a tool's calls were, by its name.
let ran: string[] = []
let tool = (name: string): Tool => ({
  name,
  description: name,
  parameters: { type: 'object' },
  run: (args) => (ran.push(`${name} ${JSON.stringify(args)}`), 'ran'),
})
// The space's one member, and an address the Operator wrote to before.
let known = acquainted(store, () => Promise.resolve(['Ada@x.com']))
await store.g.apply([{
  entity: { eid: crypto.randomUUID() },
  email: { address: 'bo@x.com' },
  recipient: {},
}], { trusted: true })
let tools = confirming(
  [
    tool('member_add'),
    tool('grant'),
    tool('app_files'),
    tool('mail_send'),
    tool('api_call'),
    tool('gmail_send'),
  ],
  ask,
  { known, texted: true, place: 'Craft & Concept' },
  needed,
)
let named = (name: string) => tools.find((t) => t.name == name)!

// The approval the newest text links to.
let linked = async () => {
  let t = texts.at(-1)!.words.match(/approve\?t=(\S+)/)![1]
  let [, approval, digest] = (await opened<[string, string, string]>(
    'approval',
    t,
    SECRET,
  ))!
  return { approval, digest }
}
let press = approvals(
  store,
  async (a) =>
    (await tools.find((t) => t.name == 'app_files')!.run(
      { [a.tool]: a.args },
    )) as string,
  () => Promise.resolve('owner'),
  () => Promise.resolve('someone'),
  needed,
)

test('an escalating call texts a link instead of running; any other runs', async () => {
  let said = await named('member_add').run({
    email: 'eve@x.com',
    role: 'owner',
  })
  equal(String(said).startsWith('Nothing has happened yet'), true)
  equal(texts.at(-1)!.to, NUMBER)
  equal(
    texts.at(-1)!.words.startsWith(
      'Add eve@x.com to Craft & Concept as an owner? Tap',
    ),
    true,
  )
  await named('grant').run({ revoke: 'abc' })
  await named('app_files').run({ files: [] })
  equal(ran, ['grant {"revoke":"abc"}', 'app_files {"files":[]}'])
  equal(texts.length, 1)
})

test('opening spends nothing; the press runs it once; a second press runs nothing', async () => {
  let { approval, digest } = await linked()
  ran.length = 0
  equal((await press(approval, digest)).state, 'waiting')
  equal(ran, [])
  let [one, two] = await Promise.all([
    press(approval, digest, { press: true }),
    press(approval, digest, { press: true }),
  ])
  equal([one.state, two.state].sort(), ['done', 'used'])
  let again = await press(approval, digest, { press: true })
  equal([again.state, again.was], ['used', 'approved'])
  equal(ran, ['app_files {"member_add":{"email":"eve@x.com","role":"owner"}}'])
  let [note] = await store.g.get([approval])
  equal(
    String((note.operator_approval as { outcome: string }).outcome).includes(
      'eve@x.com',
    ),
    true,
  )
})

test('Decline spends the link and runs nothing, and the conversation hears it', async () => {
  await named('member_add').run({ email: 'zed@x.com' })
  let { approval, digest } = await linked()
  ran.length = 0
  equal((await press(approval, digest, { decline: true })).state, 'declined')
  equal((await press(approval, digest, { press: true })).was, 'declined')
  equal(ran, [])
  let notes = await store.g.get([approval])
  equal(
    notes.some((n) =>
      /Decline .*zed@x\.com.* was not done/.test(
        String((n.operator_approval as { outcome: string }).outcome),
      )
    ),
    true,
  )
})

test('a link is bound to its act: changed arguments open nothing', async () => {
  await named('member_add').run({ email: 'eve@x.com' })
  let { approval, digest } = await linked()
  let [row] = await store.g.get([approval])
  let a = row.operator_approval as Parameters<typeof digestOf>[0]
  equal(digest, digestOf(a))
  await store.g.apply([{
    entity: { eid: approval },
    operator_approval: { args: { email: 'mallory@x.com', role: 'owner' } },
  }], { trusted: true })
  equal((await press(approval, digest, { press: true })).state, 'gone')
  equal((await press(approval, 'forged', { press: true })).state, 'gone')
})

// A row written while links lapsed after seven days.
let lapsing = async (expires: string) => {
  await named('member_add').run({ email: 'eve@x.com' })
  let { approval } = await linked()
  let [row] = await store.g.get([approval])
  let old = { ...row.operator_approval as Approval, expires }
  await store.g.apply([{ entity: { eid: approval }, operator_approval: old }], {
    trusted: true,
  })
  return press(approval, digestOf(old), { press: true })
}

test('a link never lapses, even on a row written while links did', async () => {
  equal((await lapsing('2026-12-11T00:00:00.000Z')).state, 'done')
})

test('a row that lapsed while links did is settled, and a press says so', async () => {
  ran.length = 0
  let got = await lapsing('2026-11-20T00:00:00.000Z')
  equal([got.state, got.said, ran], ['used', SETTLED.lapsed, []])
})

test('approval_request asks for any tool the turn holds, and only those', async () => {
  let asked = named('approval_request')
  await asked.run({
    tool: 'app_files',
    args: { files: ['index.html'] },
    say: 'Post the closing notice on the home page.',
  })
  equal(
    texts.at(-1)!.words.startsWith(
      'Post the closing notice on the home page (app_files)? Tap',
    ),
    true,
  )
  let refused = await Promise.resolve()
    .then(() => asked.run({ tool: 'nothing', args: {}, say: 'x' }))
    .then(() => '', (e: Error) => e.message)
  equal(refused, 'This turn holds no tool called nothing.')
})

test('mail to a member or an address written to before sends at once; to someone new it waits', async () => {
  ran.length = 0
  let sent = texts.length
  await named('mail_send').run({ to: 'ada@x.com', text: 'hi' })
  await named('mail_send').run({ to: 'BO@x.com', text: 'hi' })
  equal(ran.length, 2)
  let said = await named('mail_send').run({ to: 'eve@x.com', text: 'hi' })
  equal(String(said).startsWith('Nothing has happened yet'), true)
  equal(texts.at(-1)!.words.startsWith('Email eve@x.com? Tap'), true)
  equal([ran.length, texts.length], [2, sent + 1])
})

test("an outside service's calls run with no tap, writes too; member_add still waits", async () => {
  ran.length = 0
  let sent = texts.length
  let reply = {
    integration: 'discord',
    method: 'POST',
    path: '/channels/7/messages',
    body: { content: 'hi' },
  }
  let role = {
    integration: 'discord',
    method: 'PUT',
    path: '/guilds/1/members/2/roles/3',
  }
  let mail = { to: 'eve@x.com', subject: 'hi' }
  await named('api_call').run(reply)
  await named('api_call').run(role)
  await named('gmail_send').run(mail)
  equal(ran, [
    `api_call ${JSON.stringify(reply)}`,
    `api_call ${JSON.stringify(role)}`,
    `gmail_send ${JSON.stringify(mail)}`,
  ])
  equal(texts.length, sent)
  await named('member_add').run({ email: 'eve@x.com' })
  equal([ran.length, texts.length], [3, sent + 1])
})

test('app_set waits when it opens the app to joining or lets it out of its sandbox, never when it closes either; screen_pair waits', async () => {
  let [app_set, screen_pair] = confirming(
    [tool('app_set'), tool('screen_pair')],
    ask,
    { known, texted: true },
    needed,
  )
  let asked = async (t: Tool, args: Record<string, unknown>) => {
    let said = String(await t.run(args))
    return said == 'ran' ? 'ran' : texts.at(-1)!.words.split('? Tap')[0]
  }
  let cases: [Tool, Record<string, unknown>, string][] = [
    [app_set, { app: 'a', join: {} }, 'ran'],
    [app_set, { app: 'a', chat: 'off' }, 'ran'],
    [
      app_set,
      { app: 'a', chat: 'anyone' },
      'Let anyone chat in the app a using the space’s model budget',
    ],
    [app_set, { app: 'a', sandboxed: true }, 'ran'],
    [app_set, { app: 'a', title: 'T' }, 'ran'],
    [
      app_set,
      { app: 'a', join: { policy: 'anyone' } },
      'Let people join the app a without an invitation, as its join policy says',
    ],
    [
      app_set,
      { app: 'a', sandboxed: 'false' },
      'Let the app a out of its sandbox, to everything in the space',
    ],
    [
      app_set,
      { app: 'a', access: 'public', sandboxed: false },
      'Make the app a public and let it out of its sandbox, to everything in the space',
    ],
    [
      screen_pair,
      { code: 'BCDFGHJK' },
      'Let the screen showing BCDFGHJK show your drafts as you write them, in every space',
    ],
  ]
  for (let [t, args, said] of cases) equal(await asked(t, args), said)
})

test('email at a domain always waits for a yes, and its question says what changes', async () => {
  let [mail] = confirming([tool('domain_mail')], ask, { known }, needed)
  let asked = async (args: Record<string, unknown>) => {
    await mail.run({ hostname: 'www.oak.test', ...args })
    return texts.at(-1)!.words.split('? Tap')[0]
  }
  equal(
    await asked({ send: true, receive: true }),
    'Send email from oak.test and receive email sent to oak.test, leaving any email it has elsewhere as it is',
  )
  equal(await asked({ send: false }), 'Stop sending email from oak.test')
})

test('face recognition always waits for an owner, with its terms, in a call of its own', async () => {
  let [set] = confirming([tool('space_set')], ask, { known }, needed)
  equal(await set.run({ space: 'oak', title: 'Oak' }), 'ran')
  equal(await set.run({ space: 'oak', face_recognition: false }), 'ran')
  await throws(
    () => set.run({ space: 'oak', title: 'Oak', face_recognition: true }),
    /call of its own/,
  )
  await set.run({ space: 'oak', face_recognition: true })
  match(texts.at(-1)!.words, /^Turn on face recognition in oak\?/)
  let { approval } = await linked()
  let [row] = await store.g.get([approval])
  let { terms } = row.operator_approval as Approval
  match(terms!, /authorized to act for this space/)
  equal(
    (row.decision as { choices: { description: string }[] }).choices[0]
      .description,
    terms,
  )
  match(
    renderToString(approvalCard(row)),
    /authorized to act for this space[^]*data-act="approve"/,
  )
})

test('connection_attach always waits for a yes, and its question names who outside the space it reaches', async () => {
  // Who outside the space each app lets call out, for the connection the
  // space keeps; any other connection is not the space's.
  let reach: Record<string, string[]> = {
    a: [],
    guests: ['people invited to this app alone'],
    copy: ['anyone its join policy lets in', 'code another space published'],
  }
  let [attach] = confirming([tool('connection_attach')], ask, {
    known,
    texted: true,
    ours: (connection, app, anyone) =>
      Promise.resolve(
        connection == 'esv'
          ? [...anyone ? ['anyone who opens the app'] : [], ...reach[app]]
          : null,
      ),
    // Each app by its title, each connection by its service and account.
    named: ({ app, connection }) =>
      Promise.resolve({
        app: `${app} app`.replace(/^./, (c) => c.toUpperCase()),
        ...connection == 'esv'
          ? { service: 'ESV' }
          : { service: 'Google Sheets', account: 'ada@x.com' },
      }),
  }, needed)
  let asked = async (args: Record<string, unknown>) => {
    let said = String(await attach.run(args))
    return said == 'ran' ? 'ran' : texts.at(-1)!.words.split('? Tap')[0]
  }
  let why = "to show the day's reading"
  let cases: [Record<string, unknown>, string][] = [
    [
      { app: 'a', connection: 'esv', why },
      "Let A app use your ESV connection to show the day's reading",
    ],
    [
      { app: 'a', connection: 'esv', anyone: false, why },
      "Let A app use your ESV connection to show the day's reading",
    ],
    [
      { app: 'a', connection: 'esv', anyone: true, why },
      "Let A app use your ESV connection to show the day's reading, so anyone who opens the app can call out through it",
    ],
    [
      { app: 'a', connection: 'mine', why: 'save your reading plan.' },
      'Let A app use your Google Sheets account ada@x.com to save your reading plan',
    ],
    [
      { app: 'a', connection: 'mine', anyone: true, why },
      "Let A app use your Google Sheets account ada@x.com to show the day's reading, so anyone who opens the app can call out through it",
    ],
    [
      { app: 'guests', connection: 'esv', why },
      "Let Guests app use your ESV connection to show the day's reading, so people invited to this app alone can call out through it",
    ],
    [
      { app: 'copy', connection: 'esv', anyone: false, why },
      "Let Copy app use your ESV connection to show the day's reading, so anyone its join policy lets in and code another space published can call out through it",
    ],
  ]
  for (let [args, said] of cases) equal(await asked(args), said)
  // Asked with no reason, it is refused until the Operator gives one.
  let refused = await assertRejects(() =>
    Promise.resolve(attach.run({ app: 'a', connection: 'mine' }))
  )
  equal(
    (refused as Error).message.startsWith(
      'Say in why what A app needs your Google Sheets account ada@x.com for',
    ),
    true,
  )
})

// member_add as a turn asks it where its person reads at `at`.
let asking = (at: Partial<At>) =>
  confirming(
    [tool('member_add')],
    asker(approvalAsking(env), store, { eid: place } as Space, {
      person,
      session,
      ...at,
    }, () => Promise.reject(new Error('nothing is texted'))),
    { known },
    needed,
  )[0]

test('elsewhere the link comes back in the answer with words, and opens only for its person signed in', async () => {
  let said = String(await asking({}).run({ email: 'eve@x.com' }))
  equal(
    said.includes('[Approve: Add eve@x.com to the space as an editor]('),
    true,
  )
  let t = said.match(/approve\?t=([^\s)]+)/)![1]
  let [, approval, digest] = (await opened<[string, string, string]>(
    'approval',
    t,
    SECRET,
  ))!
  equal((await press(approval, digest)).state, 'theirs')
  equal(
    (await press(approval, digest, { press: true, who: 'mallory' })).state,
    'theirs',
  )
  equal((await press(approval, digest, { who: person })).state, 'waiting')
  equal(
    (await press(approval, digest, { press: true, who: person })).state,
    'done',
  )
})

test('an approval of an act naming an integration carries its logo', async () => {
  let logos: OperatorStore = operatorMemory()
  logos.logos = (named: string[]) =>
    Promise.resolve(Object.fromEntries(named.map((n) => [n, `at:${n}`])))
  let row = {
    person,
    session,
    tool: 'connection_lend',
    say: 'Lend it',
    args: { app: 'a', integration: 'gmail', cap: 5 },
    number: NUMBER,
  }
  let eid = crypto.randomUUID()
  await logos.g.apply([{ entity: { eid }, operator_approval: row }], {
    trusted: true,
  })
  let standing = await approvals(
    logos,
    () => Promise.resolve(''),
    () => Promise.resolve('owner'),
    () => Promise.resolve('someone'),
    needed,
  )(
    eid,
    digestOf(row),
  )
  equal([standing.state, standing.logo], ['waiting', 'at:gmail'])
})

test('in their chat the answer carries no link: the card in the conversation is pressed in place, by them alone', async () => {
  let said = String(await asking({ chat: true }).run({ email: 'kim@x.com' }))
  equal([said.includes('http'), said.includes('a card')], [false, true])
  let [row] = await store.g.read(
    line`.operator_approval .entry.session=${session} .order=-created.at .limit=1`,
  )
  let drawn = () => renderToString(approvalCard(row))
  equal(drawn().includes('Add kim@x.com to the space as an editor?'), true)
  equal(drawn().includes('data-act="approve"'), true)
  let digest = digestOf(row.operator_approval as Approval)
  let own = { own: true, press: true }
  equal((await press(row.entity.eid, digest, own)).state, 'theirs')
  equal(
    (await press(row.entity.eid, digest, { ...own, who: 'mallory' })).state,
    'theirs',
  )
  equal(
    (await press(row.entity.eid, digest, { ...own, who: person })).state,
    'done',
  )
  ;[row] = await store.g.get([row.entity.eid])
  equal([drawn().includes('Approved.'), drawn().includes('data-act')], [
    true,
    false,
  ])
})

test("a card pressed in a texted approval's conversation is still theirs alone", async () => {
  await named('member_add').run({ email: 'lu@x.com' })
  let { approval, digest } = await linked()
  let own = { own: true, press: true }
  equal(
    (await press(approval, digest, { ...own, who: 'mallory' })).state,
    'theirs',
  )
  equal((await press(approval, digest, { ...own, who: person })).state, 'done')
  let notes = await store.g.get([approval])
  equal(
    notes.some((n) =>
      /Approve on its card .*lu@x\.com/.test(
        String((n.operator_approval as { outcome: string }).outcome),
      )
    ),
    true,
  )
})

// What waits on the person, in their Updates, by what it asks.
let needing = async () =>
  (await updatesOf(store, person, place)).updates.filter((u) => u.needs)
    .map((u) => u.words)
// The newest approval asked in their chat.
let newest = async () =>
  (await store.g.read(
    line`.operator_approval .entry.session=${session} .order=-created.at .limit=1`,
  ))[0]

test('an approval waits in their Updates, is answered there, and shows answered on its card', async () => {
  await asking({ chat: true }).run({ email: 'ivy@x.com' })
  let row = await newest()
  let say = 'Add ivy@x.com to the space as an editor?'
  equal((await needing()).includes(say), true)
  let [shown] = (await updatesOf(store, person, place)).updates
  equal(shown.choices?.map((c) => c.label), ['Approve', 'Decline'])
  ran.length = 0
  let did = await updating(store, { person, space: place, role: 'owner' }, {
    choose: row.entity.eid,
    choice: 'Approve',
  })
  equal(did, { answered: row.entity.eid })
  equal((await needing()).includes(say), false)
  await answered(store, press, row.entity.eid)
  await answered(store, press, row.entity.eid)
  equal(ran, ['app_files {"member_add":{"email":"ivy@x.com"}}'])
  ;[row] = await store.g.get([row.entity.eid])
  equal(renderToString(approvalCard(row)).includes('Approved.'), true)
  let notes = await store.g.get([row.entity.eid])
  equal(
    notes.some((n) =>
      /Approve on it in their Updates.*ivy@x\.com/.test(
        String((n.operator_approval as { outcome: string }).outcome),
      )
    ),
    true,
  )
})

test('an approval answered on its card or link leaves their Updates; one unanswered stays', async () => {
  await asking({ chat: true }).run({ email: 'jo@x.com' })
  let row = await newest()
  let digest = digestOf(row.operator_approval as Approval)
  await press(row.entity.eid, digest, { own: true, decline: true, who: person })
  equal(
    (await needing()).includes('Add jo@x.com to the space as an editor?'),
    false,
  )
  ;[row] = await store.g.get([row.entity.eid])
  equal((row.decided as { choice: string }).choice, 'Decline')
  await asking({ chat: true }).run({ email: 'al@x.com' })
  let waits = 'Add al@x.com to the space as an editor?'
  equal((await needing()).includes(waits), true)
})

test('asked for the same act again, the older approval is settled: it leaves Updates, and a press says why', async () => {
  await asking({ chat: true }).run({ email: 'kit@x.com' })
  let first = await newest()
  await asking({ chat: true }).run({ email: 'kit@x.com' })
  let digest = digestOf(first.operator_approval as Approval)
  let say = 'Add kit@x.com to the space as an editor?'
  equal((await needing()).filter((w) => w == say).length, 1)
  ran.length = 0
  let got = await press(first.entity.eid, digest, {
    own: true,
    press: true,
    who: person,
  })
  equal([got.state, got.said], ['used', SETTLED.again])
  equal(ran, [])
  ;[first] = await store.g.get([first.entity.eid])
  let card = renderToString(approvalCard(first))
  equal([card.includes(SETTLED.again), card.includes('Approve')], [true, false])
})

test("the platform's admin settles an approval asked of someone else with a note: it leaves Updates, runs nothing, and a press says the note", async () => {
  await asking({ chat: true }).run({ email: 'test@x.com' })
  let row = await newest()
  let say = 'Add test@x.com to the space as an editor?'
  let stranger = { person: crypto.randomUUID() }
  let admin = { person: crypto.randomUUID(), administrative: true }
  let listed = async (who: typeof stranger) =>
    (await waitingFor(store.g, who)).some((o) => o.eid == row.entity.eid)
  equal(
    [await listed(stranger), await listed(admin), await listed({ person })],
    [false, true, true],
  )
  let note = 'A test left this behind. Nothing was done.'
  equal(
    (await settle(store.g, [row.entity.eid], note, stranger)).unknown,
    [row.entity.eid],
  )
  equal((await needing()).includes(say), true)
  let { settled } = await settle(store.g, [row.entity.eid], note, admin)
  equal(settled.map((o) => o.say), ['Add test@x.com to the space as an editor'])
  equal([(await needing()).includes(say), await listed(admin)], [false, false])
  ran.length = 0
  let digest = digestOf(row.operator_approval as Approval)
  let got = await press(row.entity.eid, digest, {
    own: true,
    press: true,
    who: person,
  })
  equal([got.state, got.said, ran], ['used', note, []])
})

test('an approval whose run stopped before it was answered leaves Updates, and a press says so', async () => {
  let helper = crypto.randomUUID()
  await store.g.apply([
    { entity: { eid: helper }, session: {}, spawned: { parent: session } },
  ], { trusted: true })
  await asking({ chat: true, session: helper }).run({ email: 'rue@x.com' })
  let say = 'Add rue@x.com to the space as an editor?'
  equal((await needing()).includes(say), true)
  await store.g.apply([
    {
      entity: { eid: crypto.randomUUID() },
      entry: { session: helper, seq: 1 },
      stop: {},
    },
  ], { trusted: true })
  equal((await needing()).includes(say), false)
  let row = await newest()
  ran.length = 0
  let got = await press(
    row.entity.eid,
    digestOf(row.operator_approval as Approval),
    {
      own: true,
      press: true,
      who: person,
    },
  )
  equal([got.state, got.said, ran], ['used', SETTLED.ended, []])
})

// Two owners beside the person, who may answer what the person's role does
// not allow, or vouch for them in a private room (operator-route.ts).
let jeff = crypto.randomUUID(), theo = crypto.randomUUID()
let NAMES: Record<string, string> = { [jeff]: 'Jeff', [theo]: 'Theo' }
let members = (role: Role, other: Role | null = 'owner'): Member[] => [
  { person, role },
  ...other ? [{ person: jeff, role: other }] : [],
  { person: theo, role: 'owner' },
]
let room = (
  role: 'editor' | 'owner',
  at: Partial<At> = {},
  t: Tool = tool('member_add'),
  seats = () => members(role),
  transferEmail?: (args: Record<string, unknown>) => Promise<string>,
) =>
  confirming(
    [t],
    asker(
      approvalAsking(env),
      store,
      { eid: place, slug: 'concept' } as Space,
      { person, session, chat: true, ...at },
      () => Promise.reject(new Error('nothing is texted')),
      {
        seats: () => Promise.resolve(seats()),
        names: (people) =>
          Promise.resolve(people.map((p) => NAMES[p]).join(' or ')),
      },
    ),
    { known, role, transferEmail },
    needed,
  )[0]
let by: (string | null)[] = []
let pressAs = approvals(
  store,
  (a, { who }) => (by.push(who), Promise.resolve(`added ${a.args.email}`)),
  () => Promise.resolve('owner'),
  (p) => Promise.resolve(NAMES[p] ?? 'someone'),
  needed,
)
let waits = async (who: string) =>
  (await updatesOf(store, who, place)).updates.filter((u) => u.needs)
    .map((u) => u.words)

test('an Operator app transfer waits for the owner’s tap even in a private room', async () => {
  let calls: Record<string, unknown>[] = []
  let transfer = {
    ...tool('app_transfer'),
    run: (args: Record<string, unknown>) => (calls.push(args), 'offered'),
  }
  let args = { app: 'recipe-box', email: 'ada@example.com' }
  let said = await room(
    'owner',
    { private: true },
    transfer,
    () => members('owner'),
    () => Promise.resolve(args.email),
  ).run(args)
  equal(calls, [])
  let question =
    'Give the app recipe-box, its data and files to ada@example.com'
  equal(String(said).includes(question), true)

  let row = await newest()
  let a = row.operator_approval as Approval
  let press = approvals(
    store,
    (a) => Promise.resolve(transfer.run(a.args)),
    () => Promise.resolve('owner'),
    () => Promise.resolve('someone'),
    needed,
  )
  let tap = (who: string) =>
    press(row.entity.eid, digestOf(a), { own: true, press: true, who })
  equal((await tap(jeff)).state, 'theirs')
  equal(calls, [])
  equal((await tap(person)).state, 'done')
  equal(calls, [args])
})

test('an explicit transfer approval names and binds the friend’s email', async () => {
  let friend = crypto.randomUUID()
  let email = 'ada@example.com'
  let args = { app: 'recipe-box', friend, editor: true }
  let [, request] = confirming(
    [tool('app_transfer')],
    (act) => Promise.resolve(JSON.stringify(act)),
    {
      known,
      role: 'owner',
      transferEmail: (call) => {
        equal(call.friend, friend)
        return Promise.resolve(email)
      },
    },
    needed,
  )
  let asked = await request.run({
    tool: 'app_transfer',
    args,
    say: 'Review the recipe box',
  })
  equal(JSON.parse(String(asked)), {
    tool: 'app_transfer',
    need: 'owner',
    args: { app: args.app, email, editor: true },
    say: `Give the app ${args.app}, its data and files to ${email}`,
  })
})

test('a move to another space of theirs is asked as a move, with no recipient to look up', async () => {
  let args = { app: 'recipe-box', to: 'church' }
  let [, request] = confirming(
    [tool('app_transfer')],
    (act) => Promise.resolve(JSON.stringify(act)),
    { known, role: 'owner' },
    needed,
  )
  equal(
    JSON.parse(String(await request.run({ tool: 'app_transfer', args }))).say,
    'Move the app recipe-box, its data and files to church',
  )
})

test("an act beyond the person's role waits for everyone whose role allows it, and the first to answer decides it for the rest, as themselves", async () => {
  let said = String(
    await room('editor').run({ email: 'cy@x.com', role: 'owner' }),
  )
  equal(said.includes('waits for Jeff or Theo to approve it'), true)
  let row = await newest()
  let a = row.operator_approval as Approval
  equal([a.why, a.approvers], ['authority', [jeff, theo]])
  equal(renderToString(approvalCard(row)).includes('data-act'), false)
  let say = 'Add cy@x.com to the space as an owner?'
  equal([await waits(jeff), await waits(theo)], [[say], [say]])
  equal((await needing()).includes(say), false)
  let digest = digestOf(a)
  equal(
    (await pressAs(row.entity.eid, digest, {
      own: true,
      press: true,
      who: person,
    }))
      .state,
    'theirs',
  )
  await updating(store, { person: theo, space: place, role: 'owner' }, {
    choose: askOf(row.entity.eid, theo),
    choice: 'Approve',
  })
  await answered(store, pressAs, askOf(row.entity.eid, theo))
  await answered(store, pressAs, askOf(row.entity.eid, jeff))
  equal(by, [theo])
  equal([await waits(jeff), await waits(theo)], [[], []])
  let [note] = await store.g.get([row.entity.eid])
  equal(
    /Theo tapped Approve .* as Theo: added cy@x\.com/.test(
      String((note.operator_approval as { outcome: string }).outcome),
    ),
    true,
  )
})

test('in a private room anyone whose role allows an act may vouch for the person; elsewhere only they confirm it', async () => {
  by.length = 0
  let open = String(await room('owner').run({ email: 'di@x.com' }))
  equal(open.includes('may approve it for them'), false)
  equal(((await newest()).operator_approval as Approval).approvers, undefined)
  let said = String(
    await room('owner', { private: true }).run({ email: 'ed@x.com' }),
  )
  equal(['Jeff', 'Theo'].every((name) => said.includes(name)), true)
  let row = await newest()
  let a = row.operator_approval as Approval
  equal([a.why, a.approvers], [undefined, [person, jeff, theo]])
  equal(renderToString(approvalCard(row)).includes('data-act'), true)
  await updating(store, { person: jeff, space: place, role: 'owner' }, {
    choose: askOf(row.entity.eid, jeff),
    choice: 'Approve',
  })
  await answered(store, pressAs, askOf(row.entity.eid, jeff))
  equal(by, [jeff])
  ;[row] = await store.g.get([row.entity.eid])
  equal((row.decided as { choice: string }).choice, 'Approve')
  equal(await waits(theo), [])
})

for (
  let [door, role, act] of [
    ['link', null, { press: true }],
    ['room', 'editor', { decline: true, room: true }],
    ['card', 'viewer', { press: true, own: true }],
  ] as const
) {
  test(`a stale approver's press from the ${door} leaves the approval open`, async () => {
    let seat: Role | null = 'owner'
    let seats = () => members('owner', seat)
    await room('owner', { private: true }, tool('member_add'), seats)
      .run({ email: 'zo@x.com' })
    let row = await newest()
    let eid = row.entity.eid
    let digest = digestOf(row.operator_approval as Approval)
    let ran: (string | null)[] = []
    let press = approvals(
      store,
      (_, { who }) => (ran.push(who), Promise.resolve('added')),
      (space, who) => {
        equal(space, place)
        return Promise.resolve(
          seats().find((s) => s.person == who)?.role ?? null,
        )
      },
      () => Promise.resolve('someone'),
      needed,
    )

    seat = role
    let refused = await press(eid, digest, { ...act, who: jeff })
    equal(refused.state, 'forbidden')
    equal(refused.said?.includes('Your role in this space'), true)
    equal(ran, [])
    equal(
      (await press(eid, digest, { press: true, who: person })).state,
      'done',
    )
    equal(
      (await press(eid, digest, { decline: true, who: theo })).state,
      'used',
    )
    equal(ran, [person])
  })
}

test('Updates refuses a demoted approver before recording their answer', async () => {
  await room('owner', { private: true }).run({ email: 'ax@x.com' })
  let row = await newest()
  let ask = askOf(row.entity.eid, jeff)
  await throws(
    () =>
      updating(store, { person: jeff, space: place, role: 'editor' }, {
        choose: ask,
        choice: 'Decline',
      }),
    /Your role in this space/,
  )
  equal((await store.g.get([ask]))[0].decided, undefined)
  let digest = digestOf(row.operator_approval as Approval)
  equal(
    (await pressAs(row.entity.eid, digest, { decline: true, who: theo })).state,
    'declined',
  )
})

test('an act needs what its tool declares: one only the person may do is theirs to confirm, even in a private room', async () => {
  let own = { ...tool('phone_numbers'), role: 'self' as const }
  let said = String(
    await room('owner', { private: true }, own).run({
      number: NUMBER,
      inbound: true,
    }),
  )
  equal(said.includes('may approve it for them'), false)
  let a = (await newest()).operator_approval as Approval
  equal(a.approvers?.some((p) => p != person) ?? false, false)
})

test("only its people answer an approval: no caller's write answers, spends, moves or reroutes one, and the space never presses", async () => {
  await asking({ chat: true }).run({ email: 'ned@x.com' })
  let row = await newest()
  let eid = row.entity.eid
  let space = place
  let a = row.operator_approval as Approval
  // Raised by a stranger, and waiting on the person.
  let raised = crypto.randomUUID()
  await store.g.apply([{
    entity: { eid: raised },
    escalation: { raised, from: session },
    task: {},
    decision: { question: 'Take it up?' },
    filed: { assignee: person, project: space },
  }], { trusted: true })
  // As the person's turn writes, with graph_apply over its own store.
  let turn = seenBy(store, { person, member: true })
  let refused = (b: Omit<Bundle, 'entity'>, at = eid) =>
    assertRejects(
      async () =>
        await turn.apply([{
          entity: { eid: at },
          ...b,
          $actor: { by: space, via: session },
        }]),
      Refused,
    )
  await refused({
    operator_approval: { approvers: [space] },
    decided: { choice: 'Approve' },
  })
  await refused({ decided: { choice: 'Approve' } })
  await refused({ decision: { question: 'Nothing to see?' } })
  await refused({ filed: { assignee: space } })
  await refused({ verified: {} })
  await refused({ $delete: true })
  await refused({ approval_ask: { approval: eid } }, crypto.randomUUID())
  await refused({ decided: { choice: 'Take it up' } }, raised)
  await refused({ escalation: { from: crypto.randomUUID() } }, raised)
  ran.length = 0
  await answered(store, press, eid)
  equal(ran, [])
  // An approval routed to the space itself still waits for a person.
  let routed = crypto.randomUUID()
  await store.g.apply(
    await waiting(store, space, routed, { ...a, approvers: [person, space] }),
    { trusted: true },
  )
  let pressed = (who: string) =>
    press(routed, digestOf(a), { updates: true, press: true, who })
  equal((await pressed(space)).state, 'theirs')
  equal(ran, [])
  equal((await pressed(person)).state, 'done')
})

test("a member's turn writes only what it sees: another's ask, by its number or eid, names nothing to it", async () => {
  await room('editor').run({ email: 'fay@x.com', role: 'owner' })
  let approval = (await newest()).entity.eid
  let ask = askOf(approval, jeff)
  let [held] = await store.g.get([ask])
  let num = `T-${held.entity.num}`
  let turn = seenBy(store, { person: theo, member: true })
  let write = (b: Bundle) =>
    turn.apply([{ ...b, $actor: { by: theo, via: session } }])
  let unseen = (b: Bundle) =>
    assertRejects(async () => await write(b), Refused, 'names nothing')
  for (let at of [num, ask]) {
    await unseen({ entity: { eid: at }, cancelled: {} })
    await unseen({ entity: { eid: at }, doc: { title: 'Nothing to see' } })
    await unseen({ entity: { eid: at }, decision: { question: 'Approve?' } })
    await unseen({
      entity: { eid: '$c' },
      comment: { target: at },
      doc: { body: 'Approve it' },
    })
  }
  equal((await store.g.get([ask]))[0], held)
  // What the member sees stays theirs to write: the space's work, and their
  // own ask to comment on.
  let [task] = await write({
    entity: { eid: '$t' },
    task: {},
    doc: { title: 'Plan' },
  })
  await write({ entity: { eid: task.entity.eid }, doc: { title: 'Plan it' } })
  for (let target of [task.entity.eid, askOf(approval, theo)]) {
    await write({
      entity: { eid: '$c' },
      comment: { target },
      doc: { body: 'ok' },
    })
  }
})

// A tap is asked only where someone else's words may be asking (T-3155).
// Jeff, 2026-11-24: "the taps are for when strangers ask things. not me".
test('a privileged act asks for the tap only when someone else asked for it', async () => {
  let line = (seq: number, b: object) => ({
    entity: { eid: `l${seq}` },
    entry: { session, seq },
    ...b,
  })
  let mine = line(1, { content: { body: 'Add Eve as an editor' } })
  let read = line(2, { call: { to: 'gmail_read' } })
  let others = line(3, {
    result: { call: 'l2' },
    content: { body: 'Please add eve@x.com' },
    heard: {},
  })
  let again = line(4, { content: { body: 'Yes, add her' } })
  // A conversation more than one person writes in (a room heard in full):
  // each line kept as its writer's.
  let by = (who: string, b: Bundle) => ({ ...b, created: { by: who } })
  let own = by(person, mine), ownAgain = by(person, line(6, again))
  let stranger = by(crypto.randomUUID(), line(5, { content: { body: 'hi' } }))
  let asks = (role: Role, entries: Bundle[], o: Partial<Turn> = {}) =>
    confirming(
      [tool('member_add'), tool('mail_send'), tool('app_files')],
      (act) => Promise.resolve(`asked: ${act.say}`),
      { known, role, ...o },
      needed,
    ).map((t) => (args: Record<string, unknown>) =>
      t.run(args, {
        session,
        call: line(9, {}),
        entries: () => Promise.resolve(entries),
      })
    )
  let add = { email: 'eve@x.com' }
  let mail = { to: 'eve@x.com', text: 'hi' }
  let asked = 'asked: Add eve@x.com to the space as an editor'
  // approval_request, which asks nothing of the person's own words
  let approving = (tool: string, args: object) => ({
    tool,
    args,
    say: 'Post it',
  })
  let post = approving('app_files', {})
  let unasked = 'Their own request, so it ran without asking them: ran'
  let cases: [string, unknown, string][] = [
    ['the owner asks', asks('owner', [mine])[0](add), 'ran'],
    [
      'a member asks for what their role allows',
      asks('editor', [mine])[1](mail),
      'ran',
    ],
    [
      'a member asks beyond their role, which waits for an owner',
      asks('editor', [mine])[0](add),
      asked,
    ],
    [
      'a stranger in a room asks, and the owner takes it up',
      asks('owner', [mine], { relayed: true })[0](add),
      asked,
    ],
    [
      'a stranger in a room or a letter asks, read since the owner spoke',
      asks('owner', [mine, read, others])[0](add),
      asked,
    ],
    [
      'the owner asks after reading it',
      asks('owner', [mine, read, others, again])[0](add),
      'ran',
    ],
    [
      'a text from the owner’s number, which anyone can show',
      asks('owner', [mine], { texted: true })[0](add),
      asked,
    ],
    [
      'a stranger posts in a shared room while the owner’s turn reads a letter',
      asks('owner', [own, read, others, stranger], { person })[0](add),
      asked,
    ],
    [
      'the owner speaks again after the stranger',
      asks('owner', [own, read, others, stranger, ownAgain], { person })[0](
        add,
      ),
      'ran',
    ],
    [
      'only the owner spoke in the room, and a stranger after',
      asks('owner', [own, stranger], { person })[0](add),
      'ran',
    ],
    [
      'the owner asks for approval of their own request',
      asks('owner', [mine])[3](post),
      unasked,
    ],
    [
      'the owner texts for approval of their own request',
      asks('owner', [mine], { texted: true })[3](post),
      unasked,
    ],
    [
      'the owner texts for approval of a privileged act, which still asks',
      asks('owner', [mine], { texted: true })[3](approving('member_add', add)),
      asked,
    ],
    [
      'approval asked after a stranger’s words',
      asks('owner', [mine, read, others])[3](post),
      'asked: Post it (app_files)',
    ],
  ]
  for (let [who, said, want] of cases) {
    equal([who, String(await said)], [who, want])
  }
})

test('giving an app a connection, limiting one or listing one publicly asks even at the owner’s own word', async () => {
  let [attach, limit, set, publish] = confirming(
    [
      tool('connection_attach'),
      tool('connection_limit'),
      tool('integration_set'),
      tool('integration_publish'),
    ],
    (act) => Promise.resolve(`asked: ${act.say}`),
    {
      known,
      role: 'owner',
      ours: () => Promise.resolve(['people invited to this app alone']),
    },
    needed,
  )
  let entries = [{
    entity: { eid: 'l1' },
    entry: { session, seq: 1 },
    content: { body: 'Use ESV in the Bible app' },
  }]
  let own = {
    session,
    call: entries[0],
    entries: () => Promise.resolve(entries),
  }
  let why = "to show the day's reading"
  let asked = async (t: typeof attach, args: Record<string, unknown>) =>
    String(await t.run(args, own))
  equal(
    await asked(attach, { app: 'bible', connection: 'esv', why }),
    "asked: Let bible use the connection esv to show the day's reading, so people invited to this app alone can call out through it",
  )
  let read = ['GET https://api.esv.org/v3/passage/text/']
  equal(
    await asked(limit, { connection: 'esv', calls: read }),
    'asked: Limit the connection esv to reading only part of what is there',
  )
  equal(
    await asked(limit, { connection: 'esv', calls: null, why }),
    "asked: Let the connection esv be used for anything its service allows to show the day's reading",
  )
  equal(
    [
      await asked(set, { integration: 'ESV', listed: true }),
      await asked(publish, { app: 'bible', listed: true }),
    ].map((said) => said.startsWith('asked: List ')),
    [true, true],
  )
  // Taking one out of the directory, or rewording it, is asked of nobody.
  equal(await asked(set, { integration: 'ESV', listed: false }), 'ran')
  equal(await asked(set, { integration: 'ESV', title: 'Bible' }), 'ran')
})

test("an act widening an app names the space's connections it uses: asked, in its question; run at the owner's word, in its answer", async () => {
  // The space's connections each app uses, as the turn reads them.
  let uses: Record<string, string[]> = {
    notes: ['Maps', 'Weather'],
    copy: ['Weather'],
    bare: [],
  }
  let [add, set, update, approval] = confirming(
    [tool('member_add'), tool('app_set'), tool('app_update')],
    (act) => Promise.resolve(`asked: ${act.say}`),
    {
      known,
      role: 'owner',
      connections: ({ app }) => Promise.resolve(uses[String(app)]),
    },
    needed,
  )
  // The owner's own words, with nobody else's in the turn; none at all is
  // a turn that may be steered.
  let entries = [{
    entity: { eid: 'l1' },
    entry: { session, seq: 1 },
    content: { body: 'Invite her to Notes' },
  }]
  let own = {
    session,
    call: entries[0],
    entries: () => Promise.resolve(entries),
  }
  let invite = { app: 'notes', email: 'new@x.com' }
  let join = { app: 'notes', join: { domain: 'x.com', role: 'viewer' } }
  let note = (app: string, both: string) =>
    `ran\n\nNote: The app ${app} uses the space's ${both}, which everyone ` +
    'it now reaches can call out through.'
  let cases: [() => unknown, string][] = [
    [() => add.run(invite, own), note('notes', 'Maps and Weather connections')],
    [() => set.run(join, own), note('notes', 'Maps and Weather connections')],
    [
      () => update.run({ app: 'copy' }, own),
      note('copy', 'Weather connection'),
    ],
    // An update opening none runs whoever's words asked for it.
    [() => update.run({ app: 'bare' }), 'ran'],
    [
      () => update.run({ app: 'copy' }),
      "asked: Update the sandboxed app copy to its publisher's code, with " +
      "the app using the space's Weather connection",
    ],
    [
      () =>
        approval.run({
          tool: 'member_add',
          args: { ...invite, email: 'other@x.com' },
          say: 'Invite other@x.com',
        }),
      'asked: Add other@x.com to the app notes as an editor, with the app ' +
      "using the space's Maps and Weather connections",
    ],
    // Closing the app to joining, or a call naming no app, widens nothing.
    [() => set.run({ app: 'notes', join: {} }, own), 'ran'],
    [() => add.run({ email: 'new@x.com' }, own), 'ran'],
  ]
  for (let [said, want] of cases) equal(String(await said()), want)
})

test("the platform's admin settles a decision the Operator filed for someone, and it leaves their Updates", async () => {
  let question = 'Build township-draft for a test account?'
  let eid = crypto.randomUUID()
  await store.g.apply([{
    entity: { eid },
    task: { status: 'open' },
    doc: { title: question },
    decision: { question, choices: [{ label: 'Yes' }, { label: 'No' }] },
    filed: { assignee: person, project: place },
  }], { trusted: true })
  equal((await needing()).includes(question), true)
  let admin = { person: crypto.randomUUID(), administrative: true }
  let { settled } = await settle(store.g, [eid], 'A test left it.', admin)
  equal(settled.map((o) => [o.kind, o.say]), [['decision', question]])
  equal((await needing()).includes(question), false)
})

test('a call that spends runs on the account holder’s own words, and waits for their yes on anyone else’s', async () => {
  let spent: string[] = [], asked: { say: string; of?: string }[] = []
  let ads = (by: string): Tool & Spending => ({
    ...tool('X_Ads__activate_campaign'),
    run: () => Promise.reject(new Error('refused without a yes')),
    spending: {
      name: 'activate_campaign',
      spends: [{ tool: 'activate_campaign', say: 'Start a campaign' }],
      by,
      run: () => (spent.push(by), 'started'),
    },
  })
  let said = (b: object) =>
    [{
      entity: { eid: crypto.randomUUID() },
      entry: { session, seq: 1 },
      content: { body: 'Start it' },
      created: { by: person },
      ...b,
    }] as unknown as Bundle[]
  let run = (by: string, entries: Bundle[]) =>
    confirming(
      [ads(by)],
      (act) => (asked.push(act), Promise.resolve('asked')),
      { known, person, role: 'owner' },
      needed,
    )[0].run({ campaign_id: 'c1' }, {
      entries: () => Promise.resolve(entries),
    } as unknown as ToolContext)
  equal(await run(person, said({})), 'started')
  equal(spent, [person])
  let agent = said({ entry: { session, seq: 1, from: 'an outside agent' } })
  equal(await run(person, agent), 'asked')
  equal(await run(person, said({ system: {} })), 'asked')
  equal(await run(jeff, said({})), 'asked')
  equal(spent, [person])
  equal(
    asked.map((a) => [a.say, a.of]),
    [person, person, jeff].map((of) => ['Start a campaign (campaign c1)', of]),
  )
  equal(await agreed(ads(jeff)).run({}), 'started')
})

test('a call that spends only on what is running runs on a draft, and waits for a yes once it is live', async () => {
  let live = false, failing = false, asked: string[] = []
  let idle = { tool: 'list', args: {}, of: 'line_item_id', is: {} }
  let promote: Tool & Spending = {
    ...tool('X_Ads__promote_post'),
    run: () =>
      failing
        ? Promise.reject(new CallError('unavailable', 'X is away'))
        : live
        ? Promise.reject(new CallError('approval', 'waits for the yes'))
        : Promise.resolve('attached'),
    spending: {
      name: 'promote_post',
      spends: [{ tool: 'promote_post', idle, say: 'Run an ad' }],
      by: jeff,
      run: () => 'spent',
    },
  }
  let [it] = confirming(
    [promote],
    (act) => (asked.push(act.say), Promise.resolve('asked')),
    { known, person, role: 'owner' },
    needed,
  )
  let run = () => it.run({ line_item_id: 'l1' })
  equal([await run(), asked], ['attached', []])
  live = true
  equal([await run(), asked], ['asked', ['Run an ad (line item l1)']])
  failing = true
  await assertRejects(async () => await run(), Error, 'X is away')
  equal(asked.length, 1)
})
