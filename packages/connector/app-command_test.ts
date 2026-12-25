// A worker command's HTTP answer as both human text and its existing data.
import { test } from '@yaks/testing'
import { mint } from '@yaks/graph'
import { assertEquals, assertRejects, assertStringIncludes } from '@std/assert'
import { commandReply, runsAs, workerReply } from './app-command.ts'

test('JSON command answers show fields and keep their raw answer', async () => {
  let payload = { player: 'Elder Wren', level: 'tombsands', x: 27 }
  let res = Response.json(payload)
  let out = await workerReply(res, 'teleport', 'yourname/vale')

  assertStringIncludes(out.text, 'teleport: answered in yourname/vale')
  assertStringIncludes(out.text, '**player**: `"Elder Wren"`')
  assertStringIncludes(out.text, '**level**: `"tombsands"`')
  assertEquals(out.text.includes('{"player":'), false)
  assertEquals(out.value.answer, JSON.stringify(payload))
  assertEquals(out.json, payload)
})

test('worker command plain text keeps its sentence and answer', async () => {
  let res = new Response('moved to Tombsands', {
    headers: { 'content-type': 'text/plain; charset=utf-8' },
  })
  let out = await workerReply(res, 'teleport', 'yourname/vale')
  assertEquals(out, {
    text: 'teleport: moved to Tombsands in yourname/vale',
    value: { answer: 'moved to Tombsands' },
  })
})

test('JSON MIME suffix and charset render as fields', async () => {
  let res = new Response('{"state":"ready"}', {
    headers: { 'content-type': 'application/vnd.yaks+json; charset=utf-8' },
  })
  let out = await workerReply(res, 'inspect', 'yourname/vale')
  assertStringIncludes(out.text, '**state**: `"ready"`')
  assertEquals(out.value.answer, '{"state":"ready"}')
})

test('a command refused its arguments names itself and its app', async () => {
  let tool = {
    description: 'Add a guest',
    input: { title: { type: 'string' }, note: { type: 'string' } },
    required: ['title'],
    apply: { doc: { title: '$title' } },
  }
  let none = () => Promise.reject(new Error('nothing reached'))
  let refused = await assertRejects(() =>
    commandReply(
      'yourname/guests',
      { person: 'ada', role: 'owner' },
      'add_guest',
      tool,
      { note: 'hi' },
      { apply: none, query: none },
    )
  )
  assertEquals(
    (refused as Error).message,
    'add_guest in yourname/guests: title is required\n' +
      'It takes title: string, note?: string.',
  )
})

// A model's turn runs the app's commands as whoever wrote its input: nobody,
// for a signed-out turn from a browser or not, so a command for people is
// refused before the worker is asked. Only a call nobody wrote is the app's.
test('a command for people is refused to a signed-out turn before its worker is asked', async () => {
  let asks = [
    [{ via: 'tab' }, true, null],
    [{}, true, null],
    [{ by: 'ada' }, true, 'ada'],
    [{ via: 'tab' }, false, null],
    [{}, false, 'vale'],
  ] as const
  assertEquals(
    asks.map(([actor, input]) => runsAs('vale', actor, undefined, input)),
    asks.map(([, , person]) => person),
  )
  assertEquals(runsAs('vale', { via: 'tab' }, 'bo', true), 'bo')
  let asked: string[] = []
  let none = () => Promise.reject(new Error('nothing reached'))
  let spark = {
    description: 'Find a new story idea.',
    input: {},
    floor: 'person' as const,
    worker: '/service/spark',
  }
  let call = (person: string | null) =>
    commandReply('ada/vale', { person, role: null }, 'spark', spark, {}, {
      apply: none,
      query: none,
      worker: (path) => {
        asked.push(path)
        return Promise.resolve({ text: 'sparked', value: {} })
      },
    })
  let refused = await assertRejects(() => call(null))
  assertStringIncludes(
    (refused as Error).message,
    'spark requires the app person',
  )
  assertEquals(asked, [])
  await call('vale')
  assertEquals(asked, ['/service/spark'])
})

test('a command counts the deleted rows its caller may not read', async () => {
  let note = mint()
  let out = await commandReply(
    'jeff/tidy',
    { person: 'ada', role: 'editor' },
    'drop_note',
    {
      description: 'Delete a note',
      input: { note: { type: 'string' } },
      apply: { entity: { eid: '$note' }, tombstone: {} },
    },
    { note },
    {
      query: () => Promise.resolve([]),
      apply: () =>
        Promise.resolve({ entities: [note], aliases: {}, unread: 1 }),
    },
  )
  assertStringIncludes(out.text, '1 more deleted row is not listed')
  assertEquals(out.value.unread, 1)
})
