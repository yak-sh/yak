import { equal, test } from '@yaks/testing'
import { assertRejects } from '@std/assert'
import { contains, headOf } from './ancestry.ts'
import { concat } from './oid.ts'
import { band, FLUSH, mark, pkt } from './pkt.ts'

let main = 'a'.repeat(40), fix = 'b'.repeat(40)
let utf8 = new TextEncoder()

// A server whose answer arrives in pieces of `size` bytes.
let answers = (parts: Uint8Array[], size = 7): typeof fetch => () => {
  let all = concat(parts)
  return Promise.resolve(
    new Response(
      new ReadableStream({
        start(c) {
          for (let at = 0; at < all.length; at += size) {
            c.enqueue(all.slice(at, at + size))
          }
          c.close()
        },
      }),
    ),
  )
}
let pack = (objects: number) => [
  pkt('packfile\n'),
  band(1, concat([utf8.encode('PACK'), Uint8Array.of(0, 0, 0, 2, 0, 0)])),
  band(1, Uint8Array.of(objects >> 8, objects & 255, 9, 9)),
  mark(FLUSH),
]
let asked = (parts: Uint8Array[]) =>
  contains('https://git.test/r', main, fix, { fetch: answers(parts) })

test('a history contains a commit when the pack between them is empty', async () => {
  equal(await asked(pack(0)), true)
  equal(await asked(pack(1)), false)
  equal(await asked(pack(256)), false)
  equal(await asked([pkt(`ERR upload-pack: not our ref ${fix}`)]), false)
  await assertRejects(() => asked([pkt('ERR busy')]), Error, 'busy')
  await assertRejects(() => asked([pkt('packfile\n')]), Error, 'ended')
})

test("a branch's head is read by its whole name", async () => {
  let fetch = answers([
    pkt(`${fix} refs/heads/main-old\n`),
    pkt(`${main} refs/heads/main\n`),
    mark(FLUSH),
  ])
  equal(await headOf('https://git.test/r', 'main', { fetch }), main)
  equal(await headOf('https://git.test/r', 'next', { fetch }), undefined)
})

test('a redirect is refused by its status, never followed', async () => {
  // workerd throws on any `redirect` but these two as it builds the request.
  let fetch: typeof globalThis.fetch = (_, init) =>
    ['follow', 'manual'].includes(init?.redirect ?? 'follow')
      ? Promise.resolve(
        init?.redirect == 'manual'
          ? new Response(null, {
            status: 301,
            headers: { location: 'https://elsewhere.test/' },
          })
          : new Response('followed'),
      )
      : Promise.reject(new TypeError('Invalid redirect value'))
  await assertRejects(
    () => headOf('https://git.test/r', 'main', { fetch }),
    Error,
    'HTTP 301',
  )
})

test('upload-pack counts a temporary HTTP failure and preserves the error', async () => {
  let events: unknown[] = []
  let sends = 0
  await assertRejects(
    () =>
      headOf('https://git.test/r', 'main', {
        fetch: () => {
          sends++
          return Promise.resolve(new Response('unavailable', { status: 503 }))
        },
        observe: (event) =>
          void events.push([event.service, event.operation, event.kind]),
      }),
    Error,
    'HTTP 503',
  )
  equal([sends, events], [1, [[
    'git.test',
    'git upload-pack ls-refs',
    'attempt-failed',
  ]]])
})
