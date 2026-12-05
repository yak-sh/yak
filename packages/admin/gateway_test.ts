import { equal, test } from '@yaks/testing'
import { assertRejects } from '@std/assert'
import { Interrupted } from '@yaks/tools/errors'
import { gateway, GatewayUnavailable } from './gateway.ts'

let stopping = new AbortController().signal

test('gateway observation reads the public response without a version override or cached answer', async () => {
  let observed = await gateway(
    stopping,
    ((url, init) => {
      equal(url, 'https://yaks.app/_yak/version')
      equal(init?.cache, 'no-store')
      equal(init?.headers, undefined)
      return Promise.resolve(Response.json({ kernel: 'old' }, {
        headers: { 'x-yak-front-version': 'front' },
      }))
    }) as typeof fetch,
  )
  equal([observed.kernel, observed.front], ['old', 'front'])
})

for (
  let [name, response] of [
    ['failure', () => new Response('unavailable', { status: 503 })],
    ['missing kernel', () =>
      Response.json({ kernel: null }, {
        headers: { 'x-yak-front-version': 'front' },
      })],
    ['missing front', () => Response.json({ kernel: 'kernel' })],
  ] as const
) {
  test(`a ${name} never becomes a claim that promoted code serves`, async () => {
    let attempts = 0
    await assertRejects(() =>
      gateway(stopping, () => {
        attempts++
        return Promise.resolve(response())
      })
    )
    equal(attempts, 1)
  })
}

test('a read the host stops is interrupted, not a gateway failure', async () => {
  let host = new AbortController()
  let read = gateway(
    host.signal,
    ((_url, init) =>
      new Promise((_, reject) =>
        init!.signal!.addEventListener(
          'abort',
          () => reject(init!.signal!.reason),
        )
      )) as typeof fetch,
  )
  host.abort()
  await assertRejects(() => read, Interrupted)
})

let connectFailure = () =>
  new TypeError('fetch failed', {
    cause: new AggregateError(
      ['ETIMEDOUT', 'ENETUNREACH'].map((code) =>
        Object.assign(new Error(`connect ${code}`), { code })
      ),
    ),
  })

let reachable = () =>
  Response.json({ kernel: 'kernel' }, {
    headers: { 'x-yak-front-version': 'front' },
  })

let fails = (failures: Error[]) => {
  let signals: AbortSignal[] = []
  let pauses: number[] = []
  let go: typeof fetch = (_url, init) => {
    let failure = failures[signals.length]
    signals.push(init!.signal!)
    return failure ? Promise.reject(failure) : Promise.resolve(reachable())
  }
  let wait = (ms: number) => {
    pauses.push(ms)
    return Promise.resolve()
  }
  return { go, wait, signals, pauses }
}

test('a gateway connect timeout across both address families is retried', async () => {
  let { go, wait, signals, pauses } = fails([connectFailure()])
  let observed = await gateway(stopping, go, wait)
  equal([observed.kernel, observed.front], ['kernel', 'front'])
  equal(pauses, [200])
  equal(new Set(signals).size, 2)
})

test('a lasting gateway connection failure stops after three attempts', async () => {
  let last = connectFailure()
  let { go, wait, signals, pauses } = fails([
    connectFailure(),
    connectFailure(),
    last,
  ])
  let error = await assertRejects(
    () => gateway(stopping, go, wait),
    GatewayUnavailable,
  )
  equal(error.cause, last)
  equal(signals.length, 3)
  equal(pauses, [200, 1000])
})

test('a gateway deadline also bounds reading the response body', async () => {
  let reason = new DOMException('deadline', 'TimeoutError')
  let attempts = 0
  let deadline = new AbortController()
  let result = await gateway(
    stopping,
    (_url, init) => {
      if (attempts++) return Promise.resolve(reachable())
      let signal = init!.signal!
      let body = new ReadableStream({
        start(controller) {
          signal.addEventListener(
            'abort',
            () => controller.error(signal.reason),
          )
          queueMicrotask(() => deadline.abort(reason))
        },
      })
      return Promise.resolve(new Response(body))
    },
    () => Promise.resolve(),
    () => attempts ? new AbortController().signal : deadline.signal,
  )
  equal(result.kernel, 'kernel')
  equal(attempts, 2)
})

test('a fetch rejection with no connection failure is not retried', async () => {
  let failure = new TypeError('fetch failed', {
    cause: new Error('unexpected redirect'),
  })
  let { go, wait, signals, pauses } = fails([failure])
  let error = await assertRejects(() => gateway(stopping, go, wait))
  equal(error, failure)
  equal(signals.length, 1)
  equal(pauses, [])
})

test('host shutdown during backoff prevents another gateway request', async () => {
  let host = new AbortController()
  let { go, signals } = fails([connectFailure()])
  await assertRejects(
    () =>
      gateway(host.signal, go, (_ms, signal) => {
        equal(signal, host.signal)
        host.abort()
        return Promise.resolve()
      }),
    Interrupted,
  )
  equal(signals.length, 1)
})
