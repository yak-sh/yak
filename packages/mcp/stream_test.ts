// One person's log over storage in a Map, reached as a server reaches it:
// through its door. A second log over the same storage is the process or
// object that replaced the first.
import { clock, equal, test, throws } from '@yaks/testing'
import { holder, type Keys, log, remote, resumable } from './stream.ts'

let storage = (seed: Record<string, unknown> = {}): Keys => {
  let held = new Map(Object.entries(seed))
  return {
    get: <T>(key: string) => Promise.resolve(held.get(key) as T | undefined),
    put: (key, value) =>
      Promise.resolve(void held.set(key, structuredClone(value))),
  }
}

let started = (keys = storage(), mark = 'r1') => {
  let time = clock()
  let own = log({ keys, mark, clock: time })
  let far = remote(async (req) =>
    await own.serve(req()) ?? new Response(null, { status: 404 })
  )
  return { own, far, time, keys }
}

// A client's stream, a frame at a time: every send is its own chunk.
let ear = async (
  { far }: ReturnType<typeof started>,
  session: string,
  last?: number,
) => {
  let res = await far.listen(
    new Request('http://shop.test/mcp', {
      headers: {
        ...session ? { 'mcp-session-id': session } : {},
        ...last == null ? {} : { 'last-event-id': String(last) },
      },
    }),
    (e) => {
      throw e
    },
  )
  let reader = res.body!.getReader()
  let bytes = new TextDecoder()
  let read = async () => bytes.decode((await reader.read()).value)
  equal(await read(), ': open\n\n')
  return { read, hangUp: () => reader.cancel() }
}

let sent = (method: string, id?: number) =>
  `${id == null ? '' : `id: ${id}\n`}data: ${
    JSON.stringify({ jsonrpc: '2.0', method })
  }\n\n`

let lists = ['tools', 'resources', 'prompts']
  .map((list) => sent(`notifications/${list}/list_changed`))

test('a reconnect is sent what it missed, from the storage of a log since replaced', async () => {
  let first = started()
  for (let method of ['one', 'two', 'three']) await first.far.tell({ method })
  first.own.close()
  let next = started(first.keys)
  let back = await ear(next, 'a', 1)
  equal([await back.read(), await back.read()], [
    sent('two', 2),
    sent('three', 3),
  ])
  let fresh = await ear(next, 'b')
  await next.far.tell({ method: 'four' })
  equal(await fresh.read(), sent('four', 4), 'no id, nothing replayed')
  next.own.close()
})

test('a notification reaches each session once, on its newest stream', async () => {
  let k = started()
  let old = await ear(k, 'a'), now = await ear(k, 'a')
  let nameless = [await ear(k, ''), await ear(k, '')]
  await k.far.tell({ method: 'news' })
  equal(await now.read(), sent('news', 1))
  for (let each of nameless) equal(await each.read(), sent('news', 1))
  k.own.close()
  equal(await old.read(), '', 'the older stream ended with nothing sent')
})

test('a send made again under its key is one line', async () => {
  let k = started()
  await k.far.tell({ method: 'news' }, 'k')
  await k.far.tell({ method: 'news' }, 'k')
  equal(await k.own.tell({ method: 'next' }), 2)
})

test('a quiet stream says something every half minute', async () => {
  let k = started()
  let quiet = await ear(k, 'a')
  await k.time.advance(30_000)
  equal(await quiet.read(), ': beat\n\n')
  await k.time.advance(30_000)
  equal(await quiet.read(), ': beat\n\n')
  k.own.close()
  equal(k.time.pending(), 0)
})

test('a stream resuming across a release hears its lists moved, once and off the log', async () => {
  let keys = storage({ spoke: { a: 'r1' } })
  let k = started(keys, 'r2')
  let resumed = await ear(k, 'a')
  for (let list of lists) equal(await resumed.read(), list)
  let again = await ear(k, 'a'), fresh = await ear(k, 'new')
  await k.far.tell({ method: 'news' })
  equal(await again.read(), sent('news', 1))
  equal(await fresh.read(), sent('news', 1))
  equal(await keys.get('spoke'), { a: 'r2', new: 'r2' })
  k.own.close()
})

test('a session is told which tools moved until a result carries it', async () => {
  let { far } = started()
  let listed = (names: string[], version = names.join()) => ({
    session: 'a',
    version,
    names,
  })
  equal(await far.roster({ ...listed(['about', 'vocab']), init: true }), {})
  equal(await far.roster(listed(['vocab', 'about'])), {}, 'order is no news')
  let moved = listed(['about', 'mail_send'])
  let { line } = await far.roster(moved)
  equal(line?.includes('new: mail_send; gone: vocab'), true)
  equal(await far.roster(moved), { line, moved: true })
  await far.said(moved)
  equal(await far.roster(moved), {})
  equal(await far.roster({ ...moved, version: 'later' }), {})
  equal(await far.roster({ ...moved, session: 'unseen' }), {})
})

test('a stream open across a change of tools hears it once, until it lists again', async () => {
  let k = started()
  let ask = (session: string, version: string, names: string[]) => ({
    session,
    version,
    names,
  })
  let old = ['about'], now = ['about', 'mail_send'], last = ['about', 'search']
  for (let s of ['a', 'b']) {
    await k.far.roster({ ...ask(s, '1', old), init: true })
  }
  let mine = await ear(k, 'a'), other = await ear(k, 'b')
  await k.far.roster(ask('a', 'names stood still', old))
  equal(!!(await k.far.roster(ask('a', '2', now))).line, true)
  equal(!!(await k.far.roster(ask('a', '2', now))).line, true)
  await k.far.tell({ method: 'news' })
  equal(await mine.read(), lists[0])
  equal(await mine.read(), sent('news', 1), 'told once')
  equal(await other.read(), sent('news', 1), 'and nobody else was')
  await k.far.roster({ ...ask('a', '2', now), init: true })
  equal(await k.far.roster(ask('a', '2', now)), {}, 'it listed again')
  await k.far.roster(ask('a', '3', last))
  equal(await mine.read(), lists[0], 'the next change is news')
  k.own.close()
})

test('a client with no session is known by its agent, and followed by name', async () => {
  let k = started()
  let ask = (agent: string, version: string, names: string[]) => ({
    session: '',
    agent,
    version,
    names,
  })
  let old = ['about'], now = ['about', 'mail_send']
  for (let agent of ['claude', 'cursor']) {
    await k.far.roster({ ...ask(agent, '1', old), init: true })
  }
  // Nobody hears yet, so the news waits for a call made once somebody does.
  equal((await k.far.roster(ask('claude', '2', now))).moved, true)
  let heard: string[] = []
  let stop = k.own.follow(
    holder(ask('claude', '', [])),
    (method) => heard.push(method),
  )
  await k.far.roster(ask('cursor', '2', now))
  equal(heard, [], 'another agent’s news')
  await k.far.roster(ask('claude', '2', now))
  await k.far.roster(ask('claude', '2', now))
  equal(heard, ['notifications/tools/list_changed'])
  await k.far.tell({ method: 'news' })
  equal(heard.at(-1), 'news')
  await k.far.roster({ ...ask('claude', '2', now), init: true })
  equal(await k.far.roster(ask('claude', '2', now)), {})
  stop()
  await k.far.tell({ method: 'later' })
  equal(heard.length, 2)
})

test('news of a new tool says how to call it before it is listed', async () => {
  let own = log({ keys: storage(), mark: 'r1' })
  let asked = { session: 'a', version: '1', names: ['about'] }
  await own.roster({ ...asked, init: true })
  let how = 'Call it by name.'
  let moved = { ...asked, how, version: '2', names: ['about', 'mail_send'] }
  equal((await own.roster(moved)).line?.split(how).length, 2)
  // A reply may name one too, and the sentence is said once for both.
  await own.owe({ agent: 'claude', id: 'm1', line: 'answered' })
  let claude = { agent: 'claude', session: 'b', how }
  equal(
    (await own.roster({ ...asked, ...claude })).line,
    `answered\n${how}`,
  )
  equal(
    (await own.roster({ ...moved, agent: 'claude' })).line?.split(how).length,
    2,
  )
  own.close()
})

test('a notice rides the next result, and is kept until one carries it', async () => {
  let first = started()
  await first.far.tell({ method: 'news', reply: 'rolled back' })
  let { far } = started(first.keys)
  let asked = { session: 'a', version: 'v', names: [] }
  equal(await far.roster({ ...asked, init: true }), {})
  let heard = { line: 'rolled back', notices: ['rolled back'] }
  equal(await far.roster(asked), heard)
  equal(await far.roster(asked), heard)
  await far.said({ ...asked, notices: heard.notices })
  equal(await far.roster(asked), {})
})

test('a reply waits for its own agent, whatever its session', async () => {
  let first = started()
  let reply = { agent: 'claude', id: 'm1', line: 'answered' }
  await first.far.owe(reply)
  await first.far.owe(reply)
  let { far } = started(first.keys)
  let ask = (agent: string, session = 'a') => ({
    agent,
    session,
    version: 'v',
    names: [],
  })
  let heard = { line: 'answered', replies: ['m1'] }
  equal(await far.roster(ask('claude')), heard)
  equal(await far.roster(ask('chatgpt')), {})
  await far.said({ ...ask('chatgpt'), replies: ['m1'] })
  equal(await far.roster(ask('claude', 'b')), heard, 'nobody else pays it')
  await far.said({ ...ask('claude'), replies: ['m1'] })
  equal(await far.roster(ask('claude')), {})
})

test('an agent reads what it is owed, then says what it received', async () => {
  let { far } = started()
  await far.owe({ agent: 'box', id: 'm1', line: 'one' })
  await far.owe({ agent: 'box', id: 'm2', line: 'two' })
  let knocks = async () => (await (await far.knocks('box')).json()).knocks
  equal((await far.knocks('box', ['m1'])).status, 204)
  equal(await knocks(), [{ id: 'm2', line: 'two' }])
})

test('a send the log did not take throws where it can be sent again', async () => {
  let far = remote(() => Promise.resolve(new Response(null, { status: 503 })))
  await throws(() => far.owe({ agent: 'a', id: 'm', line: 'l' }))
  await throws(() => far.tell({ method: 'news' }, 'k'))
})

test('a stream broken under a client ends cleanly, and says why', async () => {
  let why = new Error('gone'), told: unknown[] = []
  let body = new ReadableStream<Uint8Array>({
    start: (c) => c.enqueue(new TextEncoder().encode('id: 1\n\n')),
    pull: (c) => c.error(why),
  })
  let read = await new Response(resumable(body, (e) => told.push(e))).text()
  equal([read, told], ['id: 1\n\n', [why]])
})

test('each live conversation of an agent gets a passed-on line once', async () => {
  let { far, own, time } = started()
  let call = (conversation: string, agent = 'Claude') => ({
    session: '',
    version: 'v',
    names: [],
    agent: 'claude-ai',
    talk: { agent, conversation },
  })
  let take = async (conversation: string, agent?: string) => {
    let asked = call(conversation, agent)
    let { line, replies } = await far.roster(asked)
    await far.said({ ...asked, replies })
    return line
  }
  await take('a')
  await take('b')
  await take('c', 'ChatGPT')
  let tell = (id: string) =>
    far.owe({ agent: 'claude', id, line: id, live: true })

  equal(await tell('blue'), { live: 2, names: ['Claude', 'ChatGPT'] })
  equal(await take('a'), 'blue')
  equal(await take('a'), undefined)
  // Somebody has it, so a conversation begun since is not owed it.
  equal(await take('new'), undefined)
  equal(await take('b'), 'blue')
  equal(await take('b'), undefined)
  equal(await own.owed('claude'), [])

  await time.advance(25 * 60 * 60 * 1000)
  equal((await tell('green')).live, 0)
  equal(await take('c', 'ChatGPT'), undefined)
  equal(await take('next'), 'green')
  equal(await take('a'), undefined)
})
