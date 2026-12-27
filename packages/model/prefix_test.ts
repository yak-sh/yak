import { assertEquals } from '@std/assert'
import { test } from '@yaks/testing'
import {
  comparePrefix,
  fingerprint,
  keptPrefix,
  type Prefix,
  sharedBlocks,
} from './prefix.ts'

let mark = { type: 'ephemeral', ttl: '1h' }
let text = (text: string, cache_control?: typeof mark) => ({
  type: 'text',
  text,
  cache_control,
})
let request = (
  content = [text('question', mark), text('meter 1')],
  system = 'system',
  tool = 'find',
) => ({
  model: 'fixture',
  tools: [{ name: tool }],
  system: [text(system)],
  messages: [{ role: 'user', content }],
})
let read = async (body: unknown, account = 'same'): Promise<Prefix> =>
  (await fingerprint(JSON.stringify(body), 'serialized', 'messages', account))!
let compare = (before: Prefix, after: Prefix) => {
  let kept = keptPrefix(before)
  return comparePrefix(kept, after, sharedBlocks(after, kept))
}
let first = await read(request())

test('an appended tail sends the cached blocks again, whatever follows the mark', async () => {
  let after = await read(
    request([text('question'), text('answer', mark), text('meter 2')]),
  )
  assertEquals(compare(first, after), { relation: 'same', of: 3, moved: 1 })
})

test('a changed tool or system block is the first difference', async () => {
  let at = async (...with_: [string, string?]) => {
    let { relation, first: i, section } = compare(
      first,
      await read(request(undefined, ...with_)),
    )
    return [relation, i, section]
  }
  assertEquals(await at('new', 'read'), ['changed', 0, 'tool'])
  assertEquals(await at('new'), ['changed', 1, 'system'])
})

test('a mark moved back or kept for less, and another account, are told apart from changed text', async () => {
  let before = await read(request([text('question'), text('tail', mark)]))
  assertEquals(compare(before, first), {
    relation: 'changed',
    first: 3,
    section: 'message',
    of: 4,
    moved: -1,
  })
  let brief = await read(
    request([text('question', { ...mark, ttl: '5m' }), text('meter 1')]),
  )
  assertEquals(compare(first, brief), {
    relation: 'same',
    of: 3,
    moved: 0,
    marksChanged: true,
  })
  assertEquals(compare(first, await read(request(), 'other')), {
    relation: 'namespace',
    of: 3,
    moved: 0,
  })
})

test('a request holding only what follows a kept message is not read as a whole one', async () => {
  let thread = { type: 'continue', previous_message_id: 'm' }
  let part = await read({ ...request(), thread })
  assertEquals(comparePrefix(keptPrefix(first), part), {
    relation: 'continued',
  })
  assertEquals(keptPrefix(part).tail, [])
  assertEquals(comparePrefix(undefined, first), { relation: 'unknown' })
})
