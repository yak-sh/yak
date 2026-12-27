import type { Browser, CDPSession, Page, Target } from '@cloudflare/puppeteer'
import { clock, equal, test, throws } from '@yaks/testing'
import { extensionTarget } from './extension-page.ts'
import { pilotSite } from './managed-pilot.ts'
import { navigationPath } from './site.ts'

let scopeURL = 'chrome-extension://' + 'a'.repeat(32) + '/'
let worker = {
  url: () => scopeURL + 'background.js',
  type: () => 'service_worker',
} as unknown as Target

let fixture = (running = false, installed = true) => {
  let targets = running ? [worker] : []
  let calls: unknown[] = []
  let browser = {
    targets: () => targets,
    on: () => {},
    off: () => {},
  } as unknown as Browser
  let page = {
    createCDPSession: () => {
      let emit: (event: unknown) => void
      return Promise.resolve({
        on: (_: string, fn: typeof emit) => {
          emit = fn
        },
        send: (method: string, params?: { scopeURL: string }) => {
          calls.push(params ? [method, params.scopeURL] : method)
          if (method == 'ServiceWorker.enable') {
            emit({
              registrations: [
                { scopeURL: 'https://example.test/', isDeleted: false },
                { scopeURL, isDeleted: !installed },
              ],
            })
          }
          if (method == 'ServiceWorker.startWorker') targets.push(worker)
          return Promise.resolve()
        },
        detach: () => {
          calls.push('detach')
          return Promise.resolve()
        },
      } as unknown as CDPSession)
    },
  } satisfies Pick<Page, 'createCDPSession'>
  return { browser, page, calls }
}

test('an idle extension is started from its registration', async () => {
  let { browser, page, calls } = fixture()
  equal(await extensionTarget(browser, page, clock(), 10), worker)
  equal(calls, [
    'ServiceWorker.enable',
    ['ServiceWorker.startWorker', scopeURL],
    'detach',
  ])
})

test('a running extension needs no wake', async () => {
  let { browser, page, calls } = fixture(true)
  equal(await extensionTarget(browser, page, clock(), 10), worker)
  equal(calls, [])
})

test('only a registered extension worker is eligible to wake', async () => {
  let { browser, page, calls } = fixture(false, false)
  let time = clock()
  let work = throws(
    () => extensionTarget(browser, page, time, 10),
    /No extension service worker/,
  )
  await time.advance(10)
  await work
  equal(calls, ['ServiceWorker.enable', 'detach'])
})

test('navigation refuses an unenrolled path and shows the accepted paths and patterns', async () => {
  let site = {
    ...pilotSite('example.test'),
    pages: ['/orders/*', '/search?*'],
    signedIn: { path: '/home', marker: '#ready', cookies: [] },
  }
  equal(navigationPath(site, '/orders/7'), '/orders/7')
  equal(navigationPath(site, '/home'), '/home')
  await throws(
    () => navigationPath(site, '/admin'),
    /\/orders\/\*, \/search\?\*, \/home/,
  )
})
