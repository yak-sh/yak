// How this package calls Cloudflare: each operation as @yaks/outside takes it,
// and what the binding's own words say of a failure that may pass.
import { ModelError } from '@yaks/model'
import {
  call,
  type Failure,
  type Observe,
  type Operation,
  original,
} from '@yaks/outside'
import { type Clock, system } from '@yaks/fp'

/** What an error says. */
export let message = (e: unknown): string =>
  e instanceof Error ? e.message : String(e)

/** Whether Workers AI ran out of time for this inference request. */
export let requestTimedOut = (e: unknown): boolean =>
  /^(?:3007|3046):|request timeout/i.test(message(e))

/** How the binding says every model of this kind is busy: in its own words,
 * as the 429 it was answered, or as the model timing out on the request
 * (3046), which a later ask may not. */
export let busy = (e: unknown): boolean =>
  requestTimedOut(e) ||
  /\b429\b|too many requests|rate.?limit|capacity/i.test(message(e))

// How it says Workers AI failed on its own side (3048, 4009, a raw 5xx), or
// that the connection to it dropped.
let down = (e: unknown) =>
  /unknown internal error|internal server error|Workers AI HTTP 5\d\d\b|network connection lost/i
    .test(message(e))

/** Whether a failed call to the binding is the service's and may pass. A
 * `ModelError` says so by its code, whatever its words.
 *
 * ```ts
 * import { equal } from '@yaks/testing'
 * let of = (said: string) => transient({ error: new Error(said) })
 * equal(of('3040: Capacity temporarily exceeded'), true)
 * equal(of('3048: Unknown internal error'), true)
 * equal(of('5007: No such model @cf/a/b'), false)
 * ```
 */
export let transient = ({ error }: Failure): boolean =>
  error instanceof ModelError
    ? error.code == 'busy' || error.code == 'stalled'
    : busy(error) || down(error)

/** One model run. It is paid for, so it is sent once. Each model has its own
 * capacity, so each is an upstream of its own. */
export let running = (model: string): Operation => ({
  service: 'workers-ai',
  name: 'run',
  scope: model,
  replay: { kind: 'never' },
  transient,
})

/** A file converted by `toMarkdown`, which runs a model on a picture: sent
 * once, like {@link running}. */
export let converting: Operation = {
  service: 'workers-ai',
  name: 'toMarkdown',
  replay: { kind: 'never' },
  transient,
}

// Someone may be waiting on a read, so its resends are few and soon.
let again = {
  replay: { kind: 'read' },
  attempts: 3,
  retryDelay: (_: Failure, sent: number) => sent * 200,
} satisfies Partial<Operation>

/** A look in the binding's catalogue. */
export let looking: Operation = {
  service: 'workers-ai',
  name: 'models',
  ...again,
  transient,
}

/** Who hears of a read's failures, and the clock its pauses pass on. */
export type Heard = { clock?: Clock; observe?: Observe }

// An answer that would be the same if it were asked for again.
class Mistaken extends Error {}

/** A page of Cloudflare's developer docs, or undefined where there is none.
 * `what` names it in the error an unreadable one throws. */
export let docs = (
  path: string,
  what: string,
  fetcher: typeof fetch,
  { clock = system, observe }: Heard = {},
): Promise<string | undefined> =>
  call(
    {
      service: 'cloudflare docs',
      name: 'read',
      ...again,
      transient: ({ error }) => !(error instanceof Mistaken),
    },
    async (signal) => {
      let res = await fetcher(
        `https://developers.cloudflare.com/${path}/index.md`,
        { signal },
      )
      if (res.ok) return await res.text()
      await res.body?.cancel()
      if (res.status == 404) return
      let why = `${what} says ${res.status}`
      throw res.status >= 500 || res.status == 429
        ? new Error(why)
        : new Mistaken(why)
    },
    { clock, observe },
  ).catch((e) => {
    throw original(e)
  })
