// A worker command's HTTP answer as both human text and its existing data.
import { test } from '@yaks/testing'
import { assertEquals, assertRejects, assertStringIncludes } from '@std/assert'
import { commandReply, workerReply } from './app-command.ts'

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
