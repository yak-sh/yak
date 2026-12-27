import { assertEquals } from '@std/assert'
import { test } from '@yaks/testing'
import { comparePrefix, fingerprint } from './prefix.ts'

let mark = { type: 'ephemeral', ttl: '1h' }
let text = (text: string, cache_control?: typeof mark) => ({
  type: 'text',
  text,
  cache_control,
})
let request = (
  content = [text('question', mark)],
  system = 'system',
  tool = 'find',
) => ({
  model: 'fixture',
  tools: [{ name: tool }],
  system: [text(system)],
  messages: [{ role: 'user', content }],
})
let read = (body: unknown, account = 'same') =>
  fingerprint(JSON.stringify(body), 'serialized', 'messages', account)

test('appending a tail preserves the old content even when the breakpoint rolls', async () => {
  let before = await read(request())
  let after = await read(request([text('question'), text('tail', mark)]))
  assertEquals(comparePrefix(before, after), {
    relation: 'appended',
    marksChanged: true,
    mark: 2,
  })
})

test('tools precede system, which precedes the transcript', async () => {
  let before = await read(request())
  assertEquals(
    comparePrefix(before, await read(request(undefined, 'new', 'read'))),
    {
      relation: 'changed',
      first: 0,
      section: 'tool',
      marksChanged: false,
    },
  )
  assertEquals(comparePrefix(before, await read(request(undefined, 'new'))), {
    relation: 'changed',
    first: 1,
    section: 'system',
    marksChanged: false,
  })
})

test('a shifted mark is distinct from changed content and a changed account', async () => {
  let before = await read(request([text('question', mark), text('tail')]))
  let after = await read(request([text('question'), text('tail', mark)]))
  assertEquals(comparePrefix(before, after), {
    relation: 'identical',
    marksChanged: true,
    mark: 2,
  })
  assertEquals(comparePrefix(before, { ...before!, account: 'other' }), {
    relation: 'namespace',
    marksChanged: false,
  })
})

test('an unobserved, capped or anchored request cannot establish equality', async () => {
  let p = (await read(request()))!
  assertEquals(comparePrefix(p), { relation: 'unknown' })
  assertEquals(
    comparePrefix(p, { ...p, count: p.count + 1 }).relation,
    'unknown',
  )
  assertEquals(comparePrefix(p, { ...p, anchored: true }).relation, 'unknown')
  assertEquals(comparePrefix(p, { ...p }).relation, 'identical')
})
