// The kernel's door to a space's Builder (build-door.ts), asked of a Builder
// that answers as each case says.

import { clock, test } from '@yaks/testing'
import { assertEquals, assertRejects } from '@std/assert'
import { heard, reseated, SEATED, woken } from './build-door.ts'
import { WAKE } from '@yaks/platform/door'
import { KIND } from '@yaks/durable-object/kind'
import type { Env } from './env.ts'

/** A Builder answering each of its calls with the next of `answers`, a
 * status or a thrown fault, and the paths it was sent. */
let builder = (answers: (number | Error)[]) => {
  let paths: string[] = []
  let time = clock()
  let env = {
    CLOCK: time,
    BUILDER: {
      idFromName: (name: string) => name,
      get: () => ({
        fetch: (req: Request) => {
          paths.push(new URL(req.url).pathname)
          let next = answers.shift() ?? 204
          if (next instanceof Error) return Promise.reject(next)
          return Promise.resolve(new Response(null, { status: next }))
        },
      }),
    },
  } as unknown as Pick<Env, 'BUILDER' | 'CLOCK'>
  return { env, paths, time }
}

test("a space's Operator is opened as its space's stack, named by the space's eid", async () => {
  let opened: unknown[] = []
  let env = {
    CLOCK: clock(),
    BUILDER: {
      idFromName: (name: string) => name,
      get: (name: string) => ({
        fetch: (req: Request) => {
          opened.push([name, req.headers.get(KIND)])
          return Promise.resolve(new Response(null, { status: 204 }))
        },
      }),
    },
  } as unknown as Pick<Env, 'BUILDER' | 'CLOCK'>
  await heard(env, 'space-eid')
  assertEquals(opened, [['space-eid', 'space']])
})

test('a seat moving is sent again while the Builder answers a failure', async () => {
  let { env, paths, time } = builder([503, 500])
  let told = reseated(env, 'space')
  for (let pause = 0; pause < 3; pause++) await time.advance(20_000)
  await told
  assertEquals(paths, [SEATED, SEATED, SEATED])
})

test('a fault telling a seat moving is not sent again', async () => {
  let { env, paths } = builder([new TypeError('no such route')])
  await assertRejects(() => reseated(env, 'space'), TypeError)
  assertEquals(paths, [SEATED])
})

test('a signal the runtime reset under is sent again', async () => {
  let reset = Object.assign(
    new Error(
      'Internal error in Durable Object storage caused object to be reset; reference = x',
    ),
    { remote: true, retryable: true, durableObjectReset: true },
  )
  let { env, paths, time } = builder([reset])
  let told = heard(env, 'space')
  await time.advance(20_000)
  assertEquals((await told).status, 204)
  assertEquals(paths.length, 2)
})

test("a space's Operator is woken ahead of a visit once a window, whichever page asks", async () => {
  let { env, paths, time } = builder([])
  let space = crypto.randomUUID()
  let sent: Promise<void>[] = []
  let wake = () => woken(env as Env, space, (work) => sent.push(work))
  let wakes = async () => (await Promise.all(sent), paths.length)
  wake()
  wake()
  assertEquals(await wakes(), 1)
  await time.advance(9_999)
  wake()
  assertEquals(await wakes(), 1)
  await time.advance(1)
  wake()
  // Another space's is its own.
  woken(env as Env, crypto.randomUUID(), (work) => sent.push(work))
  assertEquals([await wakes(), new Set(paths)], [3, new Set([WAKE])])
})
