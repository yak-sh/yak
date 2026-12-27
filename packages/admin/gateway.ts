// Observe the stateless kernel through the same public gateway people use.
// Promotion records describe intent; this response names the code that answered.
import { sleep } from '@yaks/fp'
import { Interrupted } from '@yaks/tools/errors'

export type Gateway = { kernel: string; front: string; at: string }

export class GatewayUnavailable extends Error {
  override name = 'GatewayUnavailable'
  constructor(cause: unknown) {
    super('Could not reach the public gateway to read its version', { cause })
  }
}

let interrupted = () =>
  new Interrupted('the gateway read was interrupted', 'signal')

let connectionErrors = new Set([
  'EAI_AGAIN',
  'ECONNREFUSED',
  'ECONNRESET',
  'EHOSTUNREACH',
  'ENETUNREACH',
  'ETIMEDOUT',
  'UND_ERR_CONNECT_TIMEOUT',
  'UND_ERR_SOCKET',
])

// Undici wraps socket errors in a TypeError. A failed dual-stack connect
// may contain several errors, one for each address tried.
let connectionLost = (error: unknown): boolean => {
  if (error instanceof AggregateError) {
    return error.errors.length > 0 && error.errors.every(connectionLost)
  }
  if (!(error instanceof Error)) return false
  return connectionErrors.has((error as Error & { code: string }).code) ||
    connectionLost(error.cause)
}

/** Retry only failures to get a response, not invalid responses or shutdown. */
export let gateway = async (
  stopping: AbortSignal,
  go: typeof fetch = fetch,
  wait = sleep,
  timeout = () => AbortSignal.timeout(10_000),
  site = 'https://yaks.app',
): Promise<Gateway> => {
  let pauses = [200, 1000]
  for (let attempt = 0;; attempt++) {
    if (stopping.aborted) throw interrupted()
    let deadline = timeout()
    try {
      let observed = await observe(
        AbortSignal.any([stopping, deadline]),
        go,
        site,
      )
      if (stopping.aborted) throw interrupted()
      return observed
    } catch (error) {
      if (stopping.aborted) throw interrupted()
      if (
        !(deadline.aborted && error === deadline.reason) &&
        !connectionLost(error)
      ) throw error
      let pause = pauses[attempt]
      if (pause == null) throw new GatewayUnavailable(error)
      await wait(pause, stopping)
    }
  }
}

let observe = async (
  signal: AbortSignal,
  go: typeof fetch,
  site: string,
): Promise<Gateway> => {
  let res = await go(site + '/_yak/version', {
    cache: 'no-store',
    redirect: 'error',
    signal,
  })
  if (!res.ok) {
    await res.body?.cancel()
    throw Error(`Public gateway version: HTTP ${res.status}`)
  }
  let { kernel } = await res.json()
  let front = res.headers.get('x-yak-front-version')
  if (typeof kernel != 'string' || !kernel || !front) {
    throw Error('Public gateway did not identify its kernel and front versions')
  }
  return { kernel, front, at: new Date().toISOString() }
}
