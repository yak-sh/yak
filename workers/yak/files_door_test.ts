// The files door (@yaks/serving/file-reads `door`) over a FILES binding the runtime cuts off.
import { clock, test } from '@yaks/testing'
import { assertEquals, assertRejects } from '@std/assert'
import { servableOf } from './files.ts'
import { door } from '@yaks/serving/file-reads'
import { servedAs } from '@yaks/serving/upload-permission'
import { SERVABILITY_AGE } from '@yaks/serving/kept'
import type { Env } from './env.ts'
import { within } from '@yaks/workerd/defects'

// A binding that loses its first `cuts` calls the way the runtime does.
let cutting = (cuts: number) => {
  let sent: string[] = []
  let time = clock()
  let env = {
    CLOCK: time,
    FILES: {
      fetch: (req: Request) => {
        sent.push(req.method)
        if (sent.length > cuts) return Promise.resolve(new Response('bytes'))
        return Promise.reject(
          Object.assign(new Error('Network connection lost.'), {
            retryable: true,
          }),
        )
      },
    },
  } as unknown as Env
  return { env, sent, time }
}

test('a read the runtime cuts off is sent again', async () => {
  let { env, sent, time } = cutting(2)
  let got = door(env).fetch(new Request('https://files.invalid/a.css'))
  await time.advance(100)
  await time.advance(500)
  assertEquals(await (await got).text(), 'bytes')
  assertEquals(sent, ['GET', 'GET', 'GET'])
})

test('an upload the runtime cuts off is its caller to send again', async () => {
  let { env, sent } = cutting(1)
  await assertRejects(
    () =>
      door(env).fetch(
        new Request('https://files.invalid/blob', {
          method: 'POST',
          body: 'x',
        }),
      ),
    Error,
    'Network connection lost.',
  )
  assertEquals(sent, ['POST'])
})

let uploads = 0

// A store behind FILES whose answers to whether an upload is served the test
// gives one ask at a time: `yes`, `fail` or nothing, which holds it.
let asking = () => {
  let time = clock()
  let asks: { request: Request; answer: (response: Response) => void }[] = []
  let env = {
    CLOCK: time,
    FILES: {
      fetch: (request: Request) =>
        new Promise<Response>((answer) => asks.push({ request, answer })),
    },
  } as unknown as Env
  let rep = {
    eid: 'r',
    scope: 'app',
    address: 'a'.repeat(64),
    media_type: 'image/png',
  }
  let upload = () => String(++uploads)
  let read = (sha: string, withdrawn?: string) =>
    servableOf(
      env,
      { eid: 'app', withdrawn },
      { name: 's', app: {} } as never,
      sha,
      'r',
    )
  // The ask on its way to the store, once it gets there.
  let asked = async () => {
    for (let n = 0; !asks.length && n < 100; n++) await Promise.resolve()
    return asks.shift()!
  }
  let yes = async () =>
    (await asked()).answer(
      await servedAs(() => Promise.resolve(rep), time.now()),
    )
  let fail = async () =>
    (await asked()).answer(
      Response.json({ message: 'overloaded' }, { status: 503 }),
    )
  return { time, asks, rep, upload, read, asked, yes, fail }
}

test('reads of one upload in a request ask its store once', async () => {
  let { asks, rep, upload, read, yes } = asking()
  let sha = upload()
  let reads = within(
    {},
    {},
    () => Promise.all([read(sha), read(sha), read(sha)]),
  )
  await yes()
  assertEquals([await reads, asks.length], [[rep, rep, rep], 0])
})

test('a kept yes bypasses Files until its origin deadline or withdrawal', async () => {
  let { time, asks, rep, upload, read, yes, fail } = asking()
  let sha = upload()
  let first = read(sha)
  await yes()
  assertEquals(await first, rep)
  await time.advance(SERVABILITY_AGE * 1000 - 1)
  assertEquals(await read(sha), rep)
  assertEquals(asks.length, 0)
  let changed = assertRejects(() => read(sha, 'next'), Error, 'overloaded')
  await fail()
  await changed
  await time.advance(1)
  let expired = assertRejects(() => read(sha), Error, 'overloaded')
  await fail()
  await expired
})

test('a cold read can finish the Store resends after the old deadline', async () => {
  let { time, asks, rep, upload, read, yes } = asking()
  let readout = read(upload())
  await time.advance(12_000)
  assertEquals(asks.length, 1)
  await yes()
  assertEquals(await readout, rep)
})

test('a silent permission read is cancelled and retried once', async () => {
  let { time, asks, rep, upload, read, asked, yes } = asking()
  let readout = read(upload())
  let first = await asked()
  await time.advance(16_000)
  assertEquals(first.request.signal.aborted, true)
  await yes()
  assertEquals(await readout, rep)
  assertEquals(asks.length, 0)
})
