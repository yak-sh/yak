import {
  doorOf,
  type Namespace,
  resending,
  type Stub,
  stubOf,
} from '@yaks/durable-object/door'
import { type Child, KIND } from '@yaks/durable-object/kind'
import { jittered } from '@yaks/durable-object/resets'
import { FILED } from '@yaks/api/headers'
import { type Clock, system } from '@yaks/fp'
import type { Bundle } from '@yaks/graph'
import { type Built, line } from '@yaks/query'
import { answerBy } from '@yaks/workerd/fetch'
import { PLATFORM_STORE } from './names.ts'

/** The object that holds the platform directory, placed near Chicago. */
export let PLATFORM_OBJECT: string = 'yak/platform/ord'

/** The object a Store handle names. */
export let objectOf = (store: string): string =>
  store == PLATFORM_STORE ? PLATFORM_OBJECT : store

/** A store as it is asked for: a bare name is an app's. */
export let childOf = (store: string | Child): Child =>
  typeof store == 'string' ? { kind: 'app', name: store } : store

/** Place new objects in eastern North America, beside the callers that
 * create them. A placed object keeps its location (T-149707). */
export let STORES_AT: string = 'enam'

export let placed = (ns: Namespace, store: string): Stub =>
  stubOf(ns, objectOf(store), STORES_AT)

/** Server-owned properties are admitted on a platform request. */
export let KERNEL: Record<string, string> = { 'x-yak-kernel': '1' }

/** A Store boots for the caller behind this request and answers 204. */
export let WAKE: string = '/wake'

/** On a {@link WAKE}, the Store takes its whole start rather than only the
 * reader a page's listing needs: the caller's next call writes or reads
 * through the full Store (a sign-up's form tools). */
export let WHOLE: string = 'x-yak-wake-whole'

/** When the door sent a request to a store, in ms since the epoch. */
export let SENT = 'x-yak-sent'

/** When the door gives up on a request it sent a store, in ms since the
 * epoch: the request is cancelled then and answered with a timeout. A request
 * without one has no deadline, so its caller leaving is never a timeout. */
export let DEADLINE = 'x-yak-deadline'

let FIRST_WAKE = 5_000
let NEXT_WAKE = 20_000
let REST = 10_000
let recent = new WeakMap<Namespace, Map<string, { until: number }>>()

/** Boot a Store named by the directory, `whole` its full start ({@link WHOLE}).
 * The caller holds this work outside the page response. The wake sends no
 * visitor credentials and carries no authority to change the Store's route. */
export let wakeStore = async (
  ns: Namespace,
  child: string | Child,
  report: (error: unknown) => void,
  now: number = Date.now(),
  clock: Clock = system,
  { whole = false } = {},
): Promise<void> => {
  let { kind, name: store } = childOf(child)
  let held = recent.get(ns)
  if (!held) recent.set(ns, held = new Map())
  let key = whole ? `${store} ${WHOLE}` : store
  if (now < (held.get(key)?.until ?? -Infinity)) return
  let started = clock.now()
  let attempt = { until: now + FIRST_WAKE + NEXT_WAKE }
  held.delete(key)
  held.set(key, attempt)
  if (held.size > 1024) held.delete(held.keys().next().value!)

  let reported: { error: unknown } | undefined
  try {
    let send = resending(
      doorOf((req) => placed(ns, store).fetch(req, { signal: req.signal })),
      {
        wait: jittered(clock),
        report: (error) => {
          reported = { error }
          report(error)
        },
      },
    )
    // Only the wait on a fresh stub names its deadline, so a Store that holds
    // it says what it was waiting on when this caller left (graph.ts
    // `#leaving`). The first wait lapses by design while a Store starts.
    let waking = (ms: number, timed = false) => {
      let sent = clock.now()
      let told = timed
        ? { [SENT]: String(sent), [DEADLINE]: String(sent + ms) }
        : {}
      return answerBy(
        (signal) =>
          send.consume(
            WAKE,
            async (answer) => {
              await answer.body?.cancel()
              return answer
            },
            { signal },
            {
              ...KERNEL,
              'x-store': store,
              [KIND]: kind,
              ...whole ? { [WHOLE]: '1' } : {},
              ...told,
            },
          ),
        ms,
        () => new Response(null, { status: 504 }),
        clock,
      )
    }
    let answer = await waking(FIRST_WAKE)
    // This GET only asks the Store to start. A pause that holds it past its
    // first wait can clear before the next call, on a fresh stub.
    if (answer.status == 504) answer = await waking(NEXT_WAKE, true)
    if (
      answer.status >= 500 && !answer.headers.has(FILED) &&
      answer.headers.get('x-yak-migration') != 'refused'
    ) {
      throw new Error(`Store wake answered ${answer.status}`)
    }
    attempt.until = now + (clock.now() - started) + REST
  } catch (error) {
    if (held.get(key) == attempt) held.delete(key)
    if (!reported || error !== reported.error) report(error)
  }
}

let ACTIVE = 60 * 60_000
let MOST = 24
let TOGETHER = 4

/** Wake recently used apps after a production deployment.
 * Usage receipts are hourly, so the last hour identifies apps in use.
 * Each deployment reads one bounded page and starts at most MOST Stores. */
export let wakeRecentStores = async (
  ns: Namespace,
  read: (query: Built) => Bundle[] | Promise<Bundle[]>,
  report: (error: unknown, store: string) => void,
  now: number = Date.now(),
  clock: Clock = system,
): Promise<void> => {
  let since = new Date(now - ACTIVE).toISOString()
  let rows = await read(
    line`.app.version>0&!trashed&.app.space.space&!app.space.trashed&.used.at>=${since}&.order=-used.at&.limit=${MOST}&.fields=app.store`,
  )
  let stores = rows.flatMap(({ app }) => {
    let store = (app as { store?: string } | undefined)?.store
    return store && store != PLATFORM_STORE ? [store] : []
  })
  for (let at = 0; at < stores.length; at += TOGETHER) {
    await Promise.all(
      stores.slice(at, at + TOGETHER).map((store) =>
        wakeStore(
          ns,
          store,
          (error) => report(error, store),
          clock.now(),
          clock,
        )
      ),
    )
  }
}
