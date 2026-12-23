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

let endpoint = (binding: Binding, signal: AbortSignal): BrowserWorker => ({
  fetch: (input, init) =>
    binding.fetch(new Request(input, { ...init, signal })),
})

/** The binding's sessions, each kept alive as long as its caller asks. A `lab`
 * session is the one kind of Cloudflare's browser that draws WebGL. */
export let openSessions = (
  binding: Binding,
): Omit<Sessions<Browser>, 'acquire'> & {
  acquire: (
    signal: AbortSignal,
    keepAlive: number,
    lab: boolean,
  ) => Promise<string>
} => ({
  acquire: async (signal, keepAlive, lab) =>
    (await puppeteer.acquire(endpoint(binding, signal), {
      keep_alive: keepAlive,
      lab,
    })).sessionId,
  connect: (id, signal) => puppeteer.connect(endpoint(binding, signal), id),
  release: async (id) => {
    await binding.closeSession(id)
  },
})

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
