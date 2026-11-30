import puppeteer, {
  type Browser,
  type BrowserWorker,
} from '@cloudflare/puppeteer'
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

export let browserSessions = (
  binding: Binding,
  hosts?: string[],
  opened?: (id: string) => Promise<void>,
): Sessions<Browser> => {
  let endpoint = (signal: AbortSignal): BrowserWorker => ({
    fetch: (input, init) =>
      binding.fetch(new Request(input, { ...init, signal })),
  })
  let release = async (id: string) => {
    await binding.closeSession(id)
  }
  return {
    acquire: async (signal) => {
      let { sessionId } = await puppeteer.acquire(endpoint(signal), {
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
    connect: (id, signal) => puppeteer.connect(endpoint(signal), id),
    release,
  }
}

export let cloudflareBrowser = (
  binding: Binding,
  site: Site,
  options: ManagedOptions,
): Promise<Driver> =>
  managedDriver(browserSessions(binding, allowedHosts(site)), site, options)
