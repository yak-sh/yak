import puppeteer, {
  type Browser,
  type BrowserWorker,
} from '@cloudflare/puppeteer'
import { type Clock, sleep, system } from '@yaks/fp'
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

let endpoint = (binding: Binding, signal: AbortSignal): BrowserWorker => ({
  fetch: (input, init) =>
    binding.fetch(new Request(input, { ...init, signal })),
})

let retryAfter = (header: string | null, now: number): number => {
  let value = header?.trim()
  if (!value) return 0
  let wait = /^\d+(\.\d+)?$/.test(value)
    ? Number(value) * 1000
    : Date.parse(value) - now
  return Number.isFinite(wait) ? Math.max(0, wait) : 0
}

// Puppeteer drops the headers when it throws. Wait at the acquisition fetch,
// where Retry-After is still available. Keep the cooldown for this visit even
// if it replaces an opening attempt; no state or connections cross requests.
let paced = (binding: Binding, time: Clock) => {
  let after = 0
  return (signal: AbortSignal): BrowserWorker => ({
    fetch: async (input, init) => {
      for (let fallback = 500;; fallback = Math.min(fallback * 2, 2000)) {
        let left = after - time.now()
        if (left > 0) await sleep(left, signal, time)
        signal.throwIfAborted()
        let response = await endpoint(binding, signal).fetch(input, init)
        if (response.status != 429) return response
        let now = time.now()
        let wait = retryAfter(response.headers.get('retry-after'), now)
        after = now + Math.max(wait, fallback) + Math.random() * 250
        await response.body?.cancel()
      }
    },
  })
}

/** A visit's binding sessions. Keep the browser for that visit alone; `lab`
 * is the one kind of Cloudflare's browser that draws WebGL. */
export let openSessions = (
  binding: Binding,
  time: Clock = system,
): Omit<Sessions<Browser>, 'acquire'> & {
  acquire: (
    signal: AbortSignal,
    keepAlive: number,
    lab: boolean,
  ) => Promise<string>
} => {
  let acquiring = paced(binding, time)
  return {
    acquire: async (signal, keepAlive, lab) =>
      (await puppeteer.acquire(acquiring(signal), {
        keep_alive: keepAlive,
        lab,
      })).sessionId,
    connect: (id, signal) => puppeteer.connect(endpoint(binding, signal), id),
    release: async (id) => {
      await binding.closeSession(id)
    },
  }
}

export let browserSessions = (
  binding: Binding,
  hosts?: string[],
  opened?: (id: string) => Promise<void>,
): Sessions<Browser> => {
  let { connect, release } = openSessions(binding)
  return {
    acquire: async (signal) => {
      let { sessionId } = await puppeteer.acquire(endpoint(binding, signal), {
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
): Promise<Driver> =>
  managedDriver(browserSessions(binding, allowedHosts(site)), site, options)
