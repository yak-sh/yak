// An answer's credentials given back as sentinels, however the service's
// chunks cut them.
import { test } from '@yaks/testing'
import { assertEquals } from '@std/assert'
import { scrubbed } from './scrub.ts'

let values = new Map([['sk-live', '<A>'], ['sk-live-2', '<B>']])
let answered = (...chunks: string[]) =>
  scrubbed(
    new Response(
      new ReadableStream({
        start: (c) => {
          for (let s of chunks) c.enqueue(new TextEncoder().encode(s))
          c.close()
        },
      }),
    ),
    values,
  ).text()

test('a credential cut across chunks is still taken out', async () => {
  assertEquals(await answered('key s', 'k-l', 'ive!'), 'key <A>!')
})

test('one credential inside another is taken out whole', async () => {
  assertEquals(await answered('sk-live-2 sk-live'), '<B> <A>')
  assertEquals(await answered('sk-live', '-2'), '<B>')
})

test('what only begins like a credential comes back as it was', async () => {
  assertEquals(await answered('sk-li', 'st sk-l'), 'sk-list sk-l')
  assertEquals(await answered('sk-live-'), '<A>-')
})

test('an answer with no body keeps its status', () => {
  let res = scrubbed(new Response(null, { status: 204 }), values)
  assertEquals([res.status, res.body], [204, null])
})
