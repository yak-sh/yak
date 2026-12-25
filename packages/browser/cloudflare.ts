import puppeteer, {
  type Browser,
  type BrowserWorker,
} from '@cloudflare/puppeteer'
import { sleep, system } from '@yaks/fp'
import {
  asked,
  AttemptFailure,
  call,
  CallFailed,
  type Operation,
  type Options,
  original,
} from '@yaks/outside'
import { passing, retryAfter } from '@yaks/outside/http'
import type { Driver } from './mod.ts'
import { managedDriver, type ManagedOptions } from './driver.ts'
import type { Sessions } from './session.ts'
import { allowedHosts, type Site } from './site.ts'

export type { Checkpoint, ManagedOptions } from './driver.ts'

export type Binding = BrowserWorker & {
  closeSession(session: string): Promise<unknown>
}

// The managed run sends a heartbeat each minute while it has budget.
let KEEP_ALIVE = 120_000

let SERVICE = 'cloudflare browser run'

// One call puppeteer makes through the binding. Puppeteer keeps neither the
// status nor the headers of an answer it throws over, so they go beside its
// error.
let driven = <T>(
  binding: Binding,
  operation: Omit<Operation, 'service'>,
  run: (endpoint: BrowserWorker) => Promise<T>,
  signal: AbortSignal,
  options: Options,
): Promise<T> =>
  asked(
    {
      service: SERVICE,
      transient: ({ response }) =>
        !(response instanceof Response) || response.ok ||
        passing(response.status),
      ...operation,
    },
    async (scoped) => {
      let response: Response | undefined
      try {
        return await run({
          fetch: async (input, init) =>
            response = await binding.fetch(
              new Request(input, { ...init, signal: scoped }),
            ),
        })
      } catch (error) {
        throw new AttemptFailure({ error, response })
      }
    },
    { clock: options.clock, observe: options.observe, signal },
  )

/** The pauses before a browser Cloudflare had none to give is asked for again. */
let PAUSES = [1000, 2000, 4000]

// A browser created for this visit. Only an answer that made none is asked
// again: a 5xx after each of PAUSES, and a 429 once the wait it names is over,
// for as long as the visit's opening lasts. One that got no answer may have made
// a browser. The 429's cooldown holds for the whole visit, even if it replaces
// an opening attempt; no state or connections cross requests.
let creating = (binding: Binding, options: Options) => {
  let time = options.clock ?? system
  let after = 0
  return async (
    signal: AbortSignal,
    asking: Parameters<typeof puppeteer.acquire>[1],
  ): Promise<string> => {
    let left = after - time.now()
    if (left > 0) await sleep(left, signal, time)
    signal.throwIfAborted()
    let fallback = 500, pauses = [...PAUSES]
    let sent: ReturnType<typeof puppeteer.acquire> | undefined
    let made = driven(
      binding,
      {
        name: 'create',
        replay: { kind: 'idempotent' },
        attempts: Infinity,
        retryDelay: ({ response }) => {
          if (!(response instanceof Response)) return
          if (response.status != 429) return pauses.shift()
          let now = time.now()
          let wait = retryAfter(response.headers, now) ?? 0
          wait = Math.max(wait, fallback) + Math.random() * 250
          fallback = Math.min(fallback * 2, 2000)
          after = now + wait
          return wait
        },
      },
      (endpoint) => sent = puppeteer.acquire(endpoint, asking),
      signal,
      options,
    )
    try {
      return (await made).sessionId
    } catch (error) {
      // A browser made as the visit gave up is still the visit's to release.
      if (signal.aborted && sent) return (await sent).sessionId
      throw error
    }
  }
}

/** A visit's binding sessions. Keep the browser for that visit alone; `lab`
 * is the one kind of Cloudflare's browser that draws WebGL. A connection is
 * sent once, since the visit makes it again (./session.ts). */
export let openSessions = (
  binding: Binding,
  options: Options = {},
): Omit<Sessions<Browser>, 'acquire'> & {
  acquire: (
    signal: AbortSignal,
    keepAlive: number,
    lab: boolean,
  ) => Promise<string>
} => {
  let create = creating(binding, options)
  return {
    acquire: (signal, keepAlive, lab) =>
      create(signal, { keep_alive: keepAlive, lab }),
    connect: (id, signal) =>
      driven(
        binding,
        { name: 'connect' },
        (endpoint) => puppeteer.connect(endpoint, id),
        signal,
        options,
      ),
    release: async (id) => {
      await asked(
        { service: SERVICE, name: 'close', transient: () => true },
        () => binding.closeSession(id),
        options,
      )
    },
  }
}

/** Cloudflare's browser as it is, lent to a script's own puppeteer: each
 * request is sent once and its answer is the script's to read. */
export let lentBrowser =
  (binding: Pick<Binding, 'fetch'>, options: Options = {}) =>
  async (req: Request): Promise<Response> => {
    try {
      return await call(
        { service: SERVICE, name: 'script', transient: () => true },
        async () => {
          let response = await binding.fetch(req)
          if (passing(response.status)) throw new AttemptFailure({ response })
          return response
        },
        options,
      )
    } catch (e) {
      if (!(e instanceof CallFailed)) throw e
      if (e.raw instanceof Response) return e.raw
      throw original(e)
    }
  }

export let browserSessions = (
  binding: Binding,
  hosts?: string[],
  opened?: (id: string) => Promise<void>,
  options: Options = {},
): Sessions<Browser> => {
  let { connect, release } = openSessions(binding, options)
  let create = creating(binding, options)
  return {
    acquire: async (signal) => {
      let sessionId = await create(signal, {
        keep_alive: KEEP_ALIVE,
        ...hosts ? { guardrails: { allowedDomains: hosts } } : {},
      })
      try {
        await opened?.(sessionId)
      } catch (error) {
        await release(sessionId)
        throw error
      }
      return sessionId
    },
    connect,
    release,
  }
}

export let cloudflareBrowser = (
  binding: Binding,
  site: Site,
  options: ManagedOptions,
  outside?: Options,
): Promise<Driver> =>
  managedDriver(
    browserSessions(binding, allowedHosts(site), undefined, outside),
    site,
    options,
  )
