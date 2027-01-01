// Support threads (@yaks/feedback/support): feedback opens one, its person reads and adds
// to it, Shep answers it through the platform's door, and every message
// from the thread's side owes a letter that waits out a mail outage.
import { callNow } from '@yaks/connector/tool-by-name'
import { cleanup, equal, ok, test, until } from '@yaks/testing'
import { assertRejects, assertStringIncludes } from '@std/assert'
import { meta as directoryMeta } from './speaks.ts'
import { ai, preparedPlatform as platform } from './testing.ts'
import { entitle } from './support-title.ts'
import {
  answering,
  type Asking,
  open,
  opening,
  opens,
  read,
  relayed,
  saying,
  sending,
} from '@yaks/feedback/support'
import type { Thread } from '@yaks/feedback/thread'
import { markOf } from '@yaks/mail/sent'
import {
  bearerFor,
  connector,
  endpoint,
  fresh,
  type Kernel,
  kernel,
  meta,
  seed,
  signIn,
  unique,
} from './probe.ts'
import { letters } from '../../packages/cloudflare-mail/testing.ts'
import type { Env } from './env.ts'
import { carrying } from '@yaks/operator/support-reply'
import { START, talkPath } from '@yaks/platform/routes'
import { parseHTML } from 'linkedom'
import { short } from '@yaks/id'
import { type FeedbackInput, sendFeedback } from '@yaks/feedback/browser'
import { mint } from '@yaks/graph'
import { line } from '@yaks/query'
import { valueIn } from '@yaks/tools/value'

// ---- who reads a thread ----------------------------------------------------

let thread = (person: string | null, space: string | null): Thread => ({
  eid: 't',
  title: '',
  words: '',
  person,
  session: null,
  call: null,
  agent: null,
  space,
  app: null,
  version: null,
  release: null,
  yak: null,
  at: null,
  completed: null,
  messages: [],
})
let asking = (
  person: string,
  { narrowed = null as string | null, seats = [] as string[], admin = false } =
    {},
): Asking => ({
  person,
  narrowed,
  member: (space) => Promise.resolve(seats.includes(space)),
  admin: () => Promise.resolve(admin),
})

test('a thread opens to its person, its space and the platform, within a credential', async () => {
  let cases: [string, Thread, Asking, boolean][] = [
    ['its person', thread('ada', 's'), asking('ada'), true],
    [
      'a member of its space',
      thread('ada', 's'),
      asking('bo', { seats: ['s'] }),
      true,
    ],
    [
      'somebody else',
      thread('ada', 's'),
      asking('bo', { seats: ['x'] }),
      false,
    ],
    ['nobody signed in', thread(null, 's'), asking(''), false],
    [
      'the platform',
      thread('ada', 's'),
      asking('admin', { admin: true }),
      true,
    ],
    [
      'the platform, on a signed-out thread',
      thread(null, null),
      asking('admin', { admin: true }),
      true,
    ],
    [
      'anybody else, on a signed-out thread',
      thread(null, null),
      asking('bo'),
      false,
    ],
    [
      'its person, narrowed to its space',
      thread('ada', 's'),
      asking('ada', { narrowed: 's' }),
      true,
    ],
    [
      'its person, narrowed elsewhere',
      thread('ada', 's'),
      asking('ada', { narrowed: 'x' }),
      false,
    ],
    [
      'the platform, narrowed elsewhere',
      thread('ada', 's'),
      asking('admin', { narrowed: 'x', admin: true }),
      false,
    ],
    [
      'a narrowed credential, on a thread of no space',
      thread('ada', null),
      asking('ada', { narrowed: 'x' }),
      false,
    ],
  ]
  for (let [name, t, a, want] of cases) equal(await opens(t, a), want, name)
})

// ---- the rows ---------------------------------------------------------------

let where = { release: 'r', at: '2026-11-10T00:00:00.000Z' }
let letter = { subject: 'feedback: x', lines: ['someone'] }

test('the same call opens the same thread and owes the same letter', () => {
  let said = { words: 'The board scrolls', call: 'call-1' }
  let once = opening(said, where, letter.lines)
  equal(opening(said, where, letter.lines), once)
  equal(once.length, 3)
  equal(once[2].mail, { from: 'hello@bot.yak.sh', target: once[0].entity.eid })
  // Addressed only with its title, which the thread waits for.
  equal(once[2].deliver, undefined)
  let sent = sending(once[0].entity.eid, 'Board scrolls')
  equal(sent.map((b) => b.entity), [once[0].entity, once[2].entity])
  equal(sent[1].doc, { title: 'feedback: Board scrolls' })
  equal(sent[1].deliver, { to: once[1].entity.eid })
  ok(opening({ words: 'x' }, where, null).length == 1)
  ok(
    opening({ words: 'x' }, where, null)[0].entity.eid !=
      opening({ words: 'x' }, where, null)[0].entity.eid,
  )
  let more = saying('thread', { words: 'And', call: 'call-2' }, letter)
  equal(saying('thread', { words: 'And', call: 'call-2' }, letter), more)
  equal(more[0].comment, { target: 'thread' })
  equal(more[1], { entity: { eid: 'thread' }, completed: null }, 'reopens')
  equal((more[3].mail as { target: string }).target, more[0].entity.eid)
})

test('an answer to the owner is relayed to Shep once, with its words', () => {
  let t = { ...thread('jeff', 's'), title: 'Subscribe to queries' }
  let m = said('m', 'platform', '2026-11-21T00:00:00.000Z')
  let [address, mail] = relayed(
    {},
    t,
    { ...m, words: 'Use subscription_set.' },
    'm',
  )
  equal(address.email, { address: 'shep@bot.yak.sh' })
  equal(relayed({}, t, m, 'm')[1].entity.eid, mail.entity.eid)
  equal(
    (mail.doc as { title: string }).title,
    'answered: Subscribe to queries',
  )
  assertStringIncludes(
    String((mail.doc as { body: string }).body),
    'Use subscription_set.',
  )
  equal(
    (relayed({}, t, undefined, t.eid)[1].doc as { title: string }).title,
    'completed: Subscribe to queries',
  )
})

test("the platform's answer is a message without support, a fix edge and a mark", () => {
  let [message, edge, kept, done] = answering('t', {
    words: 'Fixed.',
    reply_to: 'm',
    fix: { eid: 'f', title: 'Wrap the board' },
    complete: true,
  }, 'a')
  equal(message, {
    entity: { eid: 'a' },
    comment: { target: 't', reply_to: 'm' },
    doc: { body: 'Fixed.' },
  })
  equal([edge.edge, edge.about], [{ from: 'a', to: 'f' }, {}])
  equal(kept, { entity: { eid: 'f' }, doc: { title: 'Wrap the board' } })
  equal(done, { entity: { eid: 't' }, completed: {} })
  equal(answering('t', { complete: true }, 'a'), [done])
  equal(answering('t', {}, 'a'), [])
})

// ---- what an answer owes ---------------------------------------------------

let said = (
  eid: string,
  from: 'person' | 'platform',
  at: string,
): Thread['messages'][number] => ({
  eid,
  words: eid,
  from,
  by: null,
  via: null,
  at,
  reply_to: null,
  person: null,
  session: null,
  call: null,
  fixes: [],
})

test('an answer owes its person what it says, and a bare completion its outcome', () => {
  let t = (done: string | null, ...messages: Thread['messages']) => ({
    ...thread('ada', 's'),
    completed: done ? { at: done, by: null } : null,
    messages,
  })
  let answer = said('a', 'platform', '2')
  let cases: [string, Thread, string, unknown][] = [
    ['an answer', t(null, answer), 'a', { m: answer }],
    ['their own words', t(null, said('p', 'person', '1')), 'p', null],
    ['completed alone', t('3', answer), 't', {}],
    ['completed with an answer', t('2', answer), 't', null],
    ['still open', t(null, answer), 't', null],
    ['signed out', { ...t(null, answer), person: null }, 'a', null],
  ]
  for (let [name, th, eid, want] of cases) {
    equal(carrying(th, eid), want, name)
  }
})

// ---- through the kernel ------------------------------------------------------

let k = await kernel()
// Someone with a space of their own and an app in it, and their agent: each
// case its own, since a person opens three threads an hour.
let helped = async () => {
  let slug = unique('helped')
  let them = await seed(k, [{ slug, apps: ['board'] }])
  return { ...them, slug, agent: connector(k, them.cookie) }
}
let them = await helped()
let agent = them.agent
let ana = await signIn(k)

// A page as a person's browser gets it, and every word a tool's result
// carries, the lines riding beside its answer included.
let opened = async (path: string, cookie?: string) => {
  let r = await k.at(k.host, path, {
    redirect: 'manual',
    headers: cookie ? { cookie } : {},
  })
  return {
    status: r.status,
    location: r.headers.get('location'),
    document: parseHTML(await r.text()).document,
  }
}
let carried = async (who: ReturnType<typeof connector>, name: string) => {
  let out = await who.call('tools/call', { name, arguments: {} })
  return (out.content as { text: string }[]).map((c) => c.text).join('\n')
}

type Value = {
  receipt?: string
  thread: string
  link: string
  completed: unknown
  messages: { message: string; from: string; words: string; fixes: string[] }[]
}
let feedback = async (who: ReturnType<typeof connector>, args: unknown) => {
  let { text, value } = await who.answer('feedback', args)
  return { text, value: value as Value }
}
let support = (fields?: Record<string, string>, cookie = k.owner.cookie) =>
  k.at(k.host, '/api/support', {
    ...(fields
      ? {
        method: 'POST',
        headers: {
          cookie,
          'content-type': 'application/x-www-form-urlencoded',
        },
        body: new URLSearchParams(fields).toString(),
      }
      : { headers: { cookie } }),
  })
let acknowledge = async (args: Record<string, string>) => {
  let first = await support(args)
  let seen = markOf((await first.clone().json()).review)
  return seen ? support({ ...args, seen }) : first
}

// The threads Shep's list names, narrowed by `of`.
let threadIds = async (of: Record<string, string> = {}) =>
  ((await (await k.at(k.host, `/api/support?${new URLSearchParams(of)}`, {
    headers: { cookie: k.owner.cookie },
  })).json()).threads as { eid: string }[]).map((t) => t.eid)
let letterOf = async (about: string, at: Kernel = k) => {
  await at.settled()
  return (await meta(at).query(
    `.mail.target=${about}&?deliver&?delivered&?doc`,
  ))[0] as Record<string, Record<string, unknown>> | undefined
}

test('a thread lookup accepts only an eid before querying the store', async () => {
  let eid = crypto.randomUUID()
  let store = {
    query: () => {
      throw Error('an invalid thread reached the store')
    },
  }
  for (
    let id of [
      '',
      'support',
      `${eid}|.comment`,
      `${eid},${crypto.randomUUID()}`,
      `${eid}&.limit=1`,
      ` ${eid}`,
      `${eid}\n`,
    ]
  ) equal(await read(store, id), null, id)
})

test('the page chat follows one support thread from receipt to progress and a fix, posting no Update', async () => {
  let me = await signIn(k)
  let chat = (input: FeedbackInput) =>
    sendFeedback('', input, (url, init) =>
      k.at(k.host, String(url), {
        ...init,
        headers: {
          ...init?.headers,
          cookie: me.cookie,
          origin: 'https://' + k.host,
        },
      }))
  let text = 'The last entry is hidden.'
  let openedChat = await chat({ text, trail: ['press: Show all'] })
  let { thread } = openedChat
  equal(openedChat.words, text)
  equal(openedChat.messages.map((m) => m.from), ['platform'])
  ok((await letterOf(thread))?.delivered)
  let progress = 'We found a problem with the bottom margin.'
  equal((await acknowledge({ thread, text: progress })).status, 200)
  let following = await chat({ thread })
  equal(following.messages.at(-1)?.words, progress)
  equal(following.completed, null)
  let extra = 'It also happens on a phone.'
  equal((await chat({ thread, text: extra })).messages.at(-1)?.words, extra)
  let done = 'The last entry now scrolls into view.'
  let fix = crypto.randomUUID()
  equal(
    (await acknowledge({ thread, text: done, fix, complete: 'true' })).status,
    200,
  )
  let resolved = await chat({ thread })
  ok(resolved.completed)
  equal(resolved.messages.at(-1)?.fixes, [fix])
  equal(resolved.messages.slice(1).map((m) => m.words), [
    progress,
    extra,
    done,
  ])
  await k.settled()
  let own = await k.dir.own(me.person)
  let updates = await opened(talkPath('updates', own.slug), me.cookie)
  let words = updates.document.body.textContent ?? ''
  for (let reply of [progress, done]) ok(!words.includes(reply))
  ok(!updates.document.querySelector(`a[href$="/support/${thread}"]`))
})

let visitorFeedback = (body: object, host = k.host, base = '/') =>
  k.at(host, base + 'api/feedback', {
    method: 'POST',
    headers: { 'content-type': 'application/json', origin: 'https://' + host },
    body: JSON.stringify(body),
  })

test('a signed-out page keeps a private chat receipt and evidence for support', async () => {
  let trail = ['press: Print', 'page: /settings']
  let bytes = new Uint8Array([255, 216, 255, 224, 255, 217])
  let sent = await visitorFeedback({
    text: 'Printing failed.',
    trail,
    screenshot: 'data:image/jpeg;base64,' + bytes.toBase64(),
    person: ana.person,
    app: 'board',
    space: them.slug,
  })
  equal(sent.status, 200)
  let { receipt, thread } = await sent.json()
  ok(receipt)
  let t = await (await k.at(k.host, `/api/support?thread=${thread}`, {
    headers: { cookie: k.owner.cookie },
  })).json()
  equal([t.person, t.app, t.space], [null, null, null])
  equal(t.page?.trail, trail)
  let path = t.page!.screenshot!
  let sentBody = String((await letterOf(thread))?.doc.body)
  assertStringIncludes(sentBody, trail[0])
  assertStringIncludes(sentBody, path)
  let image = (url: string, cookie: string) =>
    k.at(k.host, url, { headers: { cookie } })
  let adminPath = `/api/support?thread=${thread}&screenshot=1`
  for (let url of [path, adminPath]) {
    let picture = await image(url, k.owner.cookie)
    equal(picture.headers.get('content-type'), 'image/jpeg')
    equal(new Uint8Array(await picture.arrayBuffer()), bytes)
    equal((await image(url, ana.cookie)).status, url == path ? 404 : 403)
  }
  equal((await visitorFeedback({ thread })).status, 403)
  equal(
    (await visitorFeedback(
      { thread: receipt },
      `${them.slug}.yaks.app`,
      '/board/',
    )).status,
    404,
  )
  await acknowledge({ thread, text: 'Which printer?' })
  let poll = await (await visitorFeedback({ thread: receipt })).json()
  equal(poll.messages.at(-1).words, 'Which printer?')
  equal(poll.page, undefined)
  let reply =
    await (await visitorFeedback({ thread: receipt, text: 'The first one.' }))
      .json()
  equal(reply.messages.at(-1).words, 'The first one.')
})

test('a page may only attach a screenshot of its own, never a file reference', async () => {
  for (
    let screenshot of [
      '/support/something/screenshot.jpg',
      'data:image/jpeg;base64,AAAA',
    ]
  ) {
    equal((await visitorFeedback({ text: 'Hi', screenshot })).status, 400)
  }
})

test('a thread is titled by a summary of all its words', async () => {
  let was = k.env.AI
  k.env.AI = ai([{ text: 'Printing cuts off the margin' }]) as Env['AI']
  try {
    let me = await helped()
    let { thread } = (await feedback(me.agent, {
      app: 'board',
      text: 'Hello. Printing from a phone cuts off the bottom margin.',
    })).value
    let sent = await letterOf(thread)
    equal(sent?.doc.title, 'feedback: Printing cuts off the margin')
    ok(sent?.delivered)
    let { text } = await feedback(me.agent, { thread })
    assertStringIncludes(
      text,
      `Thread ${thread}: Printing cuts off the margin`,
    )
  } finally {
    k.env.AI = was
  }
})

test('a thread opens before its title is written, and its letter goes when none can be', async () => {
  let { env } = platform('support-title')
  let store = directoryMeta(env)
  let words = 'Printing cuts off the margin. It is a phone.'
  let eid = await open(
    store,
    { words },
    { release: 'r', at: new Date().toISOString() },
    ['someone, signed out'],
    {},
  )
  let letter = async () =>
    (await store.query(
      line`.mail.target=${eid}&?deliver&?doc`,
    ))[0] as unknown as Record<string, Record<string, unknown>>
  equal((await read(store, eid))?.title, 'Printing cuts off the margin.')
  equal((await letter()).deliver, undefined)
  let dir = {
    platform: () => Promise.reject(new Error('the model is unreachable')),
  }
  // Tried again while a try is left, the letter still waiting.
  let error = await assertRejects(() =>
    entitle(env, store, eid, dir, () => false)
  )
  ok((error as { retry?: unknown }).retry)
  equal((await letter()).deliver, undefined)
  await entitle(env, store, eid, dir, () => true)
  let sent = await letter()
  equal(sent.doc.title, 'feedback: Printing cuts off the margin.')
  assertStringIncludes(String(sent.doc.body), words)
  ok(sent.deliver.to, 'addressed, so the pool sends it')
})

test('a thread is opened, answered and read in the same place', async () => {
  let opened = await feedback(agent, {
    app: 'board',
    text: 'The board scrolls sideways on a phone.',
  })
  let { thread, link } = opened.value
  assertStringIncludes(opened.text, `feedback(thread: '${thread}')`)
  equal(link, `https://yaks.app/support/${thread}`)
  let sent = (await letterOf(thread))!
  ok(sent.delivered, 'the letter went')
  assertStringIncludes(String(sent.doc.body), `thread \`${thread}\``)

  // Shep sees it waiting, and answers it as the platform's admin.
  let listed = await (await support()).json()
  let item = listed.threads.find((t: { eid: string }) => t.eid == thread)
  ok(item)
  assertStringIncludes(item.appAddress, '/board')
  assertStringIncludes(item.text, `app ${item.appAddress}`)
  equal((await support({ thread, text: 'x' }, them.cookie)).status, 403)
  // By the handle the box's graph shows it as, as the letter's answer line
  // reads there.
  let answered = await support({
    thread: short(thread),
    text: 'Fixed: the board wraps now.',
    fix: crypto.randomUUID(),
    complete: 'true',
  })
  equal(answered.status, 200)
  assertStringIncludes((await answered.json()).text, 'yaks.app')

  // Its person reads the answer, the fix and the outcome.
  let read = await feedback(agent, { thread })
  equal(read.value.messages.map((m) => m.from), ['platform'])
  equal(read.value.messages[0].fixes.length, 1)
  ok(read.value.completed)
  assertStringIncludes(read.text, 'Fixed: the board wraps now.')
  // The answer may name a tool this client has not listed.
  assertStringIncludes(read.text, callNow(['command'])!)
  // Completed, it leaves the open list; the whole list, its words and its
  // person still find it.
  ok(!(await threadIds({ open: 'true' })).includes(thread))
  ok((await threadIds()).includes(thread))
  ok((await threadIds({ words: 'scrolls sideways' })).includes(thread))
  ok(!(await threadIds({ words: 'never said' })).includes(thread))
  ok(!(await threadIds({ person: 'nobody@example.com' })).includes(thread))
  assertStringIncludes(read.text, 'Completed')

  // And adds to it, which Shep is told of in a letter of its own, and
  // which puts the thread back among those waiting for an answer.
  let more = await feedback(agent, { thread, text: 'Thank you!' })
  let mine = more.value.messages.at(-1)!
  equal([mine.from, mine.words], ['person', 'Thank you!'])
  let followup = await letterOf(mine.message)
  ok(followup?.delivered)
  assertStringIncludes(String(followup?.doc.body), `app ${item.appAddress}`)
  equal(more.value.completed, null)
  ok((await threadIds({ open: 'true' })).includes(thread), 'reopened')
})

test('a support follow-up shows the previous answers before posting or closing', async () => {
  let me = agent
  let { value: { thread } } = await feedback(me, {
    text: 'Dates are reversed.',
  })
  let ack = 'We are checking the dates.'
  equal((await support({ thread, text: ack })).status, 200)
  let draft = {
    thread,
    text: 'Fixed the order.',
    complete: 'true',
    fix: mint(),
  }
  let { review } = await (await support(draft)).json()
  assertStringIncludes(review, ack)
  assertStringIncludes(review, draft.text)
  let seen = markOf(review)!
  ok(seen)
  let before = (await feedback(me, { thread })).value
  equal(before.messages.map((m) => m.words), [ack])
  equal(before.completed, null)

  let update = 'The fix is on its way.'
  equal((await support({ thread, text: update, seen })).status, 200)
  let stale = await (await support({ ...draft, seen })).json()
  assertStringIncludes(stale.review, update)
  let current = markOf(stale.review)!
  ok(current && current != seen)

  // Both writers can read the same history; only one of their writes posts.
  let results = await Promise.all(
    [0, 1].map(async () => (await support({ ...draft, seen: current })).json()),
  )
  equal(results.filter((r) => r.completed).length, 1)
  equal(results.filter((r) => r.review).length, 1)
  let after = (await feedback(me, { thread })).value
  ok(after.completed)
  equal(after.messages.map((m) => m.words), [ack, update, draft.text])
  equal(after.messages.at(-1)?.fixes, [draft.fix])
})

test('a thread an agent opened is read with what support told its space, and reply_to takes a handle', async () => {
  let { cookie } = await helped()
  let agent = connector(k, undefined, await bearerFor(k, cookie))
  let opened = async (text: string) =>
    (await feedback(agent, { app: 'board', text })).value
  let first = await opened('The moon is upside down.')
  await support({ thread: first.thread, text: 'The moon is turned.' })
  let second = await opened('The sun is square.')
  let at = async (thread: string) =>
    (await k.at(k.host, `/api/support?thread=${thread}`, {
      headers: { cookie: k.owner.cookie },
    })).json()
  let read = await at(second.thread)
  equal(read.seen, null)
  let told = read.earlier.find((m: { thread: string }) =>
    m.thread == first.thread
  )
  equal(told.words, 'The moon is turned.')
  ok(told.title)
  ok(!read.earlier.some((m: { thread: string }) => m.thread == second.thread))
  ok((await at(first.thread)).seen)

  let said = (await feedback(agent, { thread: second.thread, text: 'Still.' }))
    .value.messages.at(-1)!.message
  let handle = said.replaceAll('-', '').slice(0, 10)
  for (let reply_to of [handle, `#${handle}`]) {
    let r = await acknowledge({ thread: second.thread, text: 'Ok.', reply_to })
    equal((await r.json()).messages.at(-1).reply_to, said)
  }
  equal(
    (await support({
      thread: second.thread,
      text: 'No.',
      reply_to: '#ffffffffff',
    }))
      .status,
    400,
  )
})

test('nobody else reads a thread, and nobody writes its owner', async () => {
  let { thread } =
    (await feedback(agent, { app: 'board', text: 'Mine alone.' }))
      .value
  let stranger = connector(k, undefined, undefined, '/mcp?auth=mixed')
  for (let who of [connector(k, ana.cookie), stranger]) {
    await assertRejects(() => who.answer('feedback', { thread }))
    await assertRejects(() =>
      who.answer('feedback', { thread, text: 'Not mine.' })
    )
  }
  let no = await assertRejects(
    () => connector(k, ana.cookie).answer('feedback', { thread }),
    Error,
  )
  assertStringIncludes(no.message, `no thread ${thread} that you can read`)
  // A thread's owner is the credential's, which no graph write can name.
  let forged = await connector(k, k.owner.cookie).answer('graph_apply', {
    app: 'yak/platform',
    entities: [{ entity: { eid: thread }, support: { person: ana.person } }],
  }).catch((e: Error) => e.message)
  assertStringIncludes(String(forged), 'server-owned')
  await assertRejects(() =>
    connector(k, ana.cookie).answer('feedback', { thread })
  )
})

test('a stranger still opens a thread, and cannot read it back', async () => {
  let stranger = connector(k, undefined, undefined, '/mcp?auth=mixed')
  let opened = await feedback(stranger, { text: 'Signed out, and stuck.' })
  assertStringIncludes(opened.text, 'said signed out')
  assertStringIncludes(
    String((await letterOf(opened.value.thread))?.doc.body),
    'someone, signed out',
  )
  let no = await assertRejects(
    () => stranger.answer('feedback', { thread: opened.value.thread }),
    Error,
  )
  assertStringIncludes(no.message, 'signed in')
})

test('a private receipt reads only its signed-out yak support thread', async () => {
  let stranger = connector(k, undefined, undefined, '/mcp?auth=mixed')
  let { value: { thread, receipt } } = await feedback(stranger, {
    text: 'Please make yak feedback available from the terminal.',
    yak_version: '0.2.33',
  })
  ok(receipt)
  assertStringIncludes(
    String((await letterOf(thread))?.doc.body),
    'yak 0.2.33',
  )
  let admin = await (await k.at(k.host, `/api/support?thread=${thread}`, {
    headers: { cookie: k.owner.cookie },
  })).json()
  assertStringIncludes(JSON.stringify(admin), 'yak 0.2.33')
  equal(
    (await support({ thread, text: 'Thanks, it is available now.' })).status,
    200,
  )
  await assertRejects(() => stranger.answer('feedback', { thread }))
  await assertRejects(() =>
    stranger.answer('feedback', { thread: receipt + 'edit' })
  )
  let read = await feedback(stranger, { thread: receipt })
  equal(read.value.thread, thread)
  equal(read.value.messages.at(-1)?.words, 'Thanks, it is available now.')
})

test("an answer rides the agent's next result once, and the thread's page shows its outcome", async () => {
  let me = await helped()
  let { thread } =
    (await feedback(me.agent, { app: 'board', text: 'The chart is blank.' }))
      .value
  let reply = 'Fixed: the chart draws now.'
  let answered = await support({ thread, text: reply, complete: 'true' })
  // The answer names who it went to, for the owner's copy of it.
  equal((await answered.json()).who.email, me.email)
  await k.settled()
  // A read carries it, and the next result does not again.
  assertStringIncludes(await carried(me.agent, 'about'), reply)
  await k.settled()
  ok(!(await carried(me.agent, 'about')).includes(reply), 'carried once')
  ok(!(await carried(agent, 'about')).includes(reply), 'nobody else hears it')

  let updates = await opened(talkPath('updates', me.slug), me.cookie)
  ok(!updates.document.querySelector(`a[href$="/support/${thread}"]`))
  let shown = await opened(`/support/${thread}`, me.cookie)
  equal(shown.status, 200)
  let text = shown.document.body.textContent ?? ''
  for (let words of ['The chart is blank.', reply, 'Marked done']) {
    assertStringIncludes(text, words)
  }
})

test('a free-build visitor can read a support reply but cannot write through the tool', async () => {
  let started = await k.at(k.host, START, {
    method: 'POST',
    redirect: 'manual',
    headers: {
      'content-type': 'application/x-www-form-urlencoded',
      'user-agent':
        'Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36 Chrome/126.0.0.0 Safari/537.36',
      'cf-connecting-ip': '203.0.113.13',
    },
    body: new URLSearchParams({ say: 'A game room' }),
  })
  equal(started.status, 303)
  let cookie = started.headers.getSetCookie().map((set) => set.split(';')[0])
    .join('; ')
  let slug = new URL(started.headers.get('location')!, 'https://' + k.host)
    .pathname.split('/')[1]
  let [person] = await k.dir.owners((await k.dir.space(slug))!)
  ok(await k.dir.newcomer(person))

  let { thread } = await sendFeedback(
    '',
    { text: 'The game room is blank.' },
    (url, init) =>
      k.at(k.host, String(url), {
        ...init,
        headers: { ...init?.headers, cookie, origin: 'https://' + k.host },
      }),
  )
  let reply = 'We can see your report.'
  equal((await support({ thread, text: reply })).status, 200)
  let visitor = connector(k, cookie)
  equal(
    (await feedback(visitor, { thread })).value.messages.at(-1)?.words,
    reply,
  )
  await assertRejects(
    () => connector(k, ana.cookie).answer('feedback', { thread }),
    Error,
    'that you can read',
  )
  for (
    let args of [
      { text: 'A new report' },
      { thread, text: 'An addition' },
      { thread, text: 'An answer', reply: true },
      { thread, text: 'A completion', complete: true },
    ]
  ) {
    await assertRejects(
      () => visitor.answer('feedback', args),
      Error,
      'needs their email first',
    )
  }
})

test('a local session reads and acknowledges its feedback reply through the same notice queue', async () => {
  let me = await helped()
  let token = await bearerFor(k, me.cookie)
  let other = await bearerFor(k, ana.cookie)
  let via = mint(), wrong = mint()
  let ask = (path: string, session: string, body?: unknown, bearer = token) =>
    k.at(k.host, path, {
      method: body ? 'POST' : 'GET',
      headers: {
        ...bearer ? { authorization: `Bearer ${bearer}` } : {},
        'x-via': session,
        'content-type': 'application/json',
      },
      ...body ? { body: JSON.stringify(body) } : {},
    })
  let opened = await (await ask('/mcp', via, {
    jsonrpc: '2.0',
    id: 1,
    method: 'tools/call',
    params: { name: 'feedback', arguments: { text: 'The chart is blank.' } },
  })).json()
  let { thread, watch } = valueIn(opened.result.structuredContent.result) as
    & Value
    & { watch: boolean }
  equal(watch, true)
  let reply = 'I can see the blank chart.'
  equal((await support({ thread, text: reply })).status, 200)
  await k.settled()

  let path = '/mcp?knocks=1'
  let read = async (session: string, bearer = token) =>
    (await (await ask(path, session, undefined, bearer)).json()).knocks as {
      id: string
      line: string
    }[]
  equal((await ask(path, via, undefined, '')).status, 401)
  equal(await read(wrong), [])
  equal(await read(via, other), [])
  let [knock] = await read(via)
  assertStringIncludes(knock.line, reply)
  await ask(path, wrong, { knocks: [knock.id] })
  equal(await read(via), [knock])
  equal((await ask(path, via, { knocks: [knock.id] })).status, 204)
  equal(await read(via), [])
})

test('an answer on a thread said in no space reaches their agent, and no Updates', async () => {
  // Two spaces of theirs and no app named: the thread names no space.
  let me = await helped()
  let { thread } = (await feedback(me.agent, { text: 'Where did it go?' }))
    .value
  let one = async (q: string) =>
    (await meta(k).query(q))[0] as Record<string, Record<string, string>>
  let seat = await one(`.member.person=${me.person}&.member.own=true`)
  let own = await one(`.entity.eid=${seat.member.space}&?space`)
  ok(own.space.slug != me.slug, 'their own space is not the seeded one')
  let reply = 'It is back where it was.'
  equal((await support({ thread, text: reply })).status, 200)
  await k.settled()
  let linked = async (slug: string) =>
    [...(await opened(talkPath('updates', slug), me.cookie)).document
      .querySelectorAll('a')]
      .some((a) =>
        (a.getAttribute('href') ?? '').endsWith(`/support/${thread}`)
      )
  ok(!await linked(own.space.slug), 'nothing posts to their own Updates')
  ok(!await linked(me.slug), 'their other space hears nothing')
  assertStringIncludes(await carried(me.agent, 'about'), reply)
})

test('a commit fix is shown as branch-only, on main, and then live without editing the reply', async () => {
  let me = await helped()
  let { thread } =
    (await feedback(me.agent, { app: 'board', text: 'Dates are wrong.' }))
      .value
  let sha = '82e93df529d08088f62fcb6997f6174fbc3353fa'
  let old = 'a'.repeat(40)
  let main = old, live = old
  let task = crypto.randomUUID(), bare = crypto.randomUUID()
  let letter = crypto.randomUUID()
  let transport = endpoint(async (req) => {
    if (new URL(req.url).pathname.endsWith('/deployments')) {
      return Response.json({
        success: true,
        result: {
          deployments: [{
            created_on: '2026-12-25T12:00:00Z',
            versions: [{ version_id: 'v1', percentage: 100 }],
            annotations: { 'workers/message': live + ' deployed' },
          }],
        },
      })
    }
    let body = await req.text()
    return new Response(
      body.includes('command=ls-refs')
        ? `003d${main} refs/heads/main\n0000`
        : `0049ERR upload-pack: not our ref ${sha}`,
    )
  })
  let { SOURCE_REPO, WORKERS_API } = k.env
  cleanup(() => {
    Object.assign(k.env, { SOURCE_REPO, WORKERS_API })
    return transport.stop()
  })
  Object.assign(k.env, {
    SOURCE_REPO: transport.url + '/source',
    WORKERS_API: transport.url,
  })
  let post = await support({
    thread,
    fix: sha,
    fix_message: 'Dates read in your zone',
    text: 'The reply is kept.',
    complete: 'true',
  })
  equal(post.status, 200)
  let posted = await post.json()
  assertStringIncludes(
    posted.text,
    'Dates read in your zone: not on main, not live',
  )
  ok(posted.completed)
  await k.settled()
  assertStringIncludes(
    await carried(me.agent, 'about'),
    'not on main, not live',
  )
  let here = async () => (await feedback(me.agent, { thread })).text
  main = sha
  assertStringIncludes(await here(), 'on main, not live')
  live = sha
  assertStringIncludes(await here(), 'on main, live now')
  for (
    let fields of [
      { fix: task, fix_title: 'Dates task' },
      { fix: bare },
      {
        fix: letter,
        fix_title: 'Letter from hello@bot.yak.sh: feedback: Dates',
      },
    ] as Record<string, string>[]
  ) {
    equal((await acknowledge({ thread, ...fields })).status, 200)
  }
  let path = `/support/${thread}`
  let page = (await opened(path, me.cookie)).document
  let fixes = [...page.querySelectorAll('.Support_Fix')]
    .filter((p) => p.textContent?.startsWith('Fix:')).map((p) => [
      p.textContent,
      p.querySelector('a')?.getAttribute('href') ?? null,
    ])
  equal(fixes, [
    [
      'Fix: Dates read in your zone (on main, live now)',
      `https://github.com/yak-sh/yak/commit/${sha}`,
    ],
    ['Fix: Dates task', null],
  ])
  live = old
  assertStringIncludes(
    (await opened(path, me.cookie)).document.body.textContent ?? '',
    'on main, not live',
  )
})

test('the person adds to a thread from its page, as the tool does', async () => {
  let me = await helped()
  let { thread } =
    (await feedback(me.agent, { app: 'board', text: 'Buttons overlap.' }))
      .value
  let posted = await k.at(k.host, `/support/${thread}`, {
    method: 'POST',
    redirect: 'manual',
    headers: {
      cookie: me.cookie,
      'content-type': 'application/x-www-form-urlencoded',
    },
    body: new URLSearchParams({ text: 'Only on a phone.' }).toString(),
  })
  equal(posted.status, 303)
  let mine = (await feedback(me.agent, { thread })).value.messages.at(-1)!
  equal([mine.from, mine.words], ['person', 'Only on a phone.'])
  ok((await letterOf(mine.message))?.delivered, 'Shep is told')
  assertStringIncludes(
    (await opened(`/support/${thread}`, me.cookie)).document.body
      .textContent ?? '',
    'Only on a phone.',
  )
})

test("two spaces never read each other's threads, and a signed-out one opens to nobody here", async () => {
  let me = await helped(), you = await helped()
  let mine = (await feedback(me.agent, { app: 'board', text: 'Mine.' })).value
    .thread
  let yours = (await feedback(you.agent, { app: 'board', text: 'Yours.' }))
    .value.thread
  equal((await opened(`/support/${mine}`, me.cookie)).status, 200)
  equal((await opened(`/support/${yours}`, me.cookie)).status, 404)
  equal((await opened(`/support/${mine}`, you.cookie)).status, 404)
  await assertRejects(() => me.agent.answer('feedback', { thread: yours }))
  let stranger = connector(k, undefined, undefined, '/mcp?auth=mixed')
  let unsigned =
    (await feedback(stranger, { text: 'Said signed out.' })).value.thread
  equal((await opened(`/support/${unsigned}`, me.cookie)).status, 404)
  let away = await opened(`/support/${mine}`)
  equal(away.status, 303)
  assertStringIncludes(away.location ?? '', '/login?return=')
})

let injection = await helped(), victim = await helped()
let ownThread = (await feedback(injection.agent, { text: 'My thread.' })).value
  .thread
let victimThread = (await feedback(victim.agent, { text: 'Private thread.' }))
  .value.thread
await support({ thread: victimThread, text: 'Private reply.' })
let splicedThread = `${ownThread}|.comment.target=${victimThread}`

test('a query in a thread id cannot read or write another thread through any support door', async () => {
  equal((await opened(`/support/${ownThread}`, injection.cookie)).status, 200)
  equal(
    (await opened(`/support/${splicedThread}`, injection.cookie)).status,
    404,
  )
  equal(
    (await k.at(k.host, `/support/${splicedThread}`, {
      method: 'POST',
      headers: {
        cookie: injection.cookie,
        'content-type': 'application/x-www-form-urlencoded',
      },
      body: new URLSearchParams({ text: 'Injected.' }).toString(),
    })).status,
    404,
  )
  for (let text of [undefined, 'Injected.']) {
    let no = await assertRejects(
      () => injection.agent.answer('feedback', { thread: splicedThread, text }),
      Error,
    )
    assertStringIncludes(no.message, 'no thread')
  }
  equal(
    (await k.at(
      k.host,
      `/api/support?thread=${encodeURIComponent(splicedThread)}`,
      {
        headers: { cookie: k.owner.cookie },
      },
    )).status,
    404,
  )
  equal(
    (await support({ thread: splicedThread, text: 'Injected.' })).status,
    404,
  )
  equal(
    (await feedback(victim.agent, { thread: victimThread })).value.messages
      .map((m) => m.words),
    ['Private reply.'],
  )
  equal(
    (await feedback(injection.agent, { thread: ownThread })).value.messages,
    [],
  )
})

// The kernel's mail fetch, which this test turns off to stand for an outage:
// the mail API declines with a 429, so the letter is known not to have left.
test('the words stand through a mail outage, and the letter goes once after it', async () => {
  let env!: Env
  let at = await fresh({}, (e) => env = e)
  cleanup(() => at.stop())
  let me = connector(at, (await signIn(at)).cookie)
  let letter = (thread: string) =>
    meta(at).query(`.mail.target=${thread}&?deliver&?delivered`) as Promise<
      Record<string, Record<string, unknown>>[]
    >
  env.MAIL_FETCH = () =>
    Promise.resolve(
      new Response('busy', { status: 429, headers: { 'retry-after': '1' } }),
    )
  let { thread } = (await feedback(me, { text: 'Said in an outage.' })).value
  let held = await until(async () =>
    (await letter(thread)).find((l) => l.deliver?.waiting)
  )
  ok(!held.delivered, 'not marked delivered before it went')
  assertStringIncludes(
    (await feedback(me, { thread })).text,
    'Said in an outage.',
  )
  // The outage ends; the pool tries the same letter again, and only it.
  env.MAIL_FETCH = undefined
  let sent = await until(
    async () => (await letter(thread)).find((l) => l.delivered),
    { timeout: 10_000 },
  )
  equal(sent.entity.eid, held.entity.eid)
  equal(letters(at, 'feedback@bot.yak.sh').length, 1)
})

test('signed-out feedback never looks up a supplied space or app', async () => {
  let { TOOLS } = await import('./tools.ts')
  let { directoryOf } = await import('./directory.ts')
  let env!: Env
  let isolated = await fresh({}, (e) => env = e)
  cleanup(() => isolated.stop())
  let tool = TOOLS.find((t) => t.name == 'feedback')!
  let queried: string[] = []
  let dir = directoryOf(env.STORE)
  let ctx = {
    env,
    person: '',
    source: 'anonymous-feedback',
    dir: {
      ...dir,
      space: (slug: string) => {
        queried.push(slug)
        return dir.space(slug)
      },
    },
  }
  for (let space of [them.slug, 'unknown-private-space']) {
    let out = await tool.run({ ...ctx, source: space }, {
      space,
      app: 'board',
      text: 'The page is blank.',
    })
    ok(!out.text.includes(space))
  }
  equal(queried, [])
})
