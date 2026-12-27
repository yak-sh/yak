// Resolve a machine run's extension page, starting its registered worker if idle.
import type { Browser, Page, Target } from '@cloudflare/puppeteer'
import { type Clock, resolvers } from '@yaks/fp'
import { BrowserActionError } from './mod.ts'
import { bounded, BrowserTimeout } from './time.ts'

let extensionOrigin = (url: string) =>
  /^chrome-extension:\/\/[a-p]{32}(?=\/)/.exec(url)?.[0]
let extensionWorker = (target: Target) =>
  target.type() == 'service_worker' && !!extensionOrigin(target.url())

type Targets = Pick<Browser, 'targets' | 'on' | 'off'>
type PageSession = Pick<Page, 'createCDPSession'>

let untilAbort = async <T>(
  signal: AbortSignal,
  pending: ReturnType<typeof resolvers<T>>,
): Promise<T> => {
  signal.throwIfAborted()
  let abort = () => pending.reject(signal.reason)
  signal.addEventListener('abort', abort, { once: true })
  try {
    return await pending.promise
  } finally {
    signal.removeEventListener('abort', abort)
  }
}

let foundWorker = async (
  browser: Targets,
  scope: string,
  signal: AbortSignal,
) => {
  let pending = resolvers<Target>()
  let found = (target: Target) => {
    if (extensionWorker(target) && target.url().startsWith(scope)) {
      pending.resolve(target)
    }
  }
  browser.on('targetcreated', found)
  browser.on('targetchanged', found)
  try {
    browser.targets().forEach(found)
    return await untilAbort(signal, pending)
  } finally {
    browser.off('targetcreated', found)
    browser.off('targetchanged', found)
  }
}

// Read registrations from a page's storage partition, not the browser target.
// Unlike target discovery, registrations also include stopped service workers.
let wake = async (
  browser: Targets,
  page: PageSession,
  signal: AbortSignal,
  origin?: string,
): Promise<Target> => {
  let cdp = await page.createCDPSession()
  try {
    signal.throwIfAborted()
    let scope = resolvers<string>()
    cdp.on(
      'ServiceWorker.workerRegistrationUpdated',
      (
        { registrations }: {
          registrations: { scopeURL: string; isDeleted: boolean }[]
        },
      ) => {
        let found = registrations.find(({ scopeURL, isDeleted }) =>
          !isDeleted && !!extensionOrigin(scopeURL) &&
          scopeURL == `${extensionOrigin(scopeURL)}/` &&
          (!origin || scopeURL == origin + '/')
        )
        if (found) scope.resolve(found.scopeURL)
      },
    )
    await cdp.send('ServiceWorker.enable')
    let scopeURL = await untilAbort(signal, scope)
    signal.throwIfAborted()
    await cdp.send('ServiceWorker.startWorker', { scopeURL })
    return await foundWorker(browser, scopeURL, signal)
  } finally {
    await cdp.detach()
  }
}

/** Find a running extension worker, or wake the machine's loaded extension. */
export let extensionTarget = async (
  browser: Targets,
  page: PageSession,
  time: Clock,
  wait: number,
  origin?: string,
): Promise<Target> => {
  let target = browser.targets().find((target) =>
    extensionWorker(target) &&
    (!origin || extensionOrigin(target.url()) == origin)
  )
  if (target) return target
  try {
    return await bounded(
      time,
      wait,
      () => 'Starting the extension worker',
      (signal) => wake(browser, page, signal, origin),
    )
  } catch (error) {
    if (!(error instanceof BrowserTimeout)) throw error
    throw new BrowserActionError(
      'No extension service worker became available. Check that the extension build declares a working background service worker, then start a new run.',
    )
  }
}
