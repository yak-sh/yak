import { equal, test, throws } from '@yaks/testing'
import { system } from '@yaks/fp'
import { CallFailed, type Observation, type Operation } from './mod.ts'
import { backoff, http } from './http.ts'

let asking = (answers: (Response | Error)[], replay: Operation['replay']) => {
  let sent = 0, pauses: number[] = [], seen: Observation[] = []
  let done = http(
    { service: 'catalog', name: 'item', replay, ...backoff([100, 400]) },
    () => {
      let answer = answers[sent++]
      return answer instanceof Error
        ? Promise.reject(answer)
        : Promise.resolve(answer)
    },
    {
      clock: {
        ...system,
        pause: (ms) => Promise.resolve(void pauses.push(ms)),
      },
      observe: (event) => void seen.push(event),
    },
  )
  return { done, pauses, seen, sent: () => sent }
}
let read = { kind: 'read' as const }
let busy = (after?: string) =>
  new Response('busy', {
    status: 429,
    headers: after ? { 'retry-after': after } : {},
  })

test('a read is asked again after a failure of the service or a dropped connection', async () => {
  let r = asking(
    [
      new Response('down', { status: 503 }),
      new Error('reset'),
      new Response('ok'),
    ],
    read,
  )
  equal(await (await r.done).text(), 'ok')
  equal([r.sent(), r.pauses], [3, [100, 400]])
  equal(r.seen.map((e) => e.kind), [
    'attempt-failed',
    'attempt-failed',
    'answered',
  ])
})

test('a refusal is answered at once', async () => {
  let r = asking([new Response(null, { status: 403 })], read)
  equal((await r.done).status, 403)
  equal(r.sent(), 1)
})

test('a write that may not be replayed is sent once, and its failure is counted', async () => {
  let r = asking([new Response(null, { status: 503 })], undefined)
  let e = await r.done.catch((e) => e)
  equal([e instanceof CallFailed, e.message, e.counted], [
    true,
    'catalog failed item: HTTP 503',
    true,
  ])
  equal(r.sent(), 1)
})

test('a 429 is asked again only after a short wait it names', async () => {
  let short = asking([busy('0.2'), new Response('ok')], read)
  await short.done
  equal(short.pauses, [200])
  for (let after of [undefined, '60']) {
    let r = asking([busy(after)], read)
    await throws(() => r.done, 'HTTP 429')
    equal(r.sent(), 1)
  }
})
