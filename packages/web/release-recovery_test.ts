import { equal, test } from '@yaks/testing'
import { parseHTML } from 'linkedom'
import { releaseRecovery } from './release-recovery.ts'
import { RECOVER } from './picture.ts'

let chunk = '/_yak/chunk.XTGHCOQK.js'
let sheet = '/_yak/style.0123456789.css'
let address = 'https://yaks.app/ada/operator/15?app=notes#row-4'
let script = releaseRecovery().match(/<script[^>]*>([\s\S]*)<\/script>/)![1]

let view = (
  disk = new Map<string, string>(),
  status = 404,
  load?: { online: boolean; timing: { responseStatus: number } },
) => {
  let { document, window } = parseHTML(
    '<html><body><div id="content" data-kept-scroll="0"></div></body></html>',
  )
  let state = load ? 'loading' : 'complete'
  Object.defineProperty(document, 'readyState', { get: () => state })
  let pane = document.querySelector('#content') as HTMLElement
  pane.scrollTop = 48
  let browser = new window.EventTarget()
  let network = { onLine: load?.online ?? true }
  let reported: unknown[] = []
  Object.assign(browser, {
    reportError: (error: unknown) => reported.push(error),
    [Symbol.for('yaks.resource-load')]: () =>
      load && {
        ...load,
        passing: !load.online,
        pagehideAt: null,
      },
  })
  let before = Promise.withResolvers<void>()
  let ready = Promise.withResolvers<void>()
  let reload = Promise.withResolvers<void>()
  let loads = 0
  let asked: string[] = []
  let location = Object.assign(new URL(address), {
    reload: () => {
      loads++
      reload.resolve()
    },
  })
  document.addEventListener(RECOVER, (event) => {
    ;(event as CustomEvent).detail.waitUntil(ready.promise)
    before.resolve()
  })
  new Function(
    'window',
    'top',
    'self',
    'document',
    'sessionStorage',
    'location',
    'navigator',
    'addEventListener',
    'fetch',
    'CustomEvent',
    'requestAnimationFrame',
    script,
  )(
    browser,
    browser,
    browser,
    document,
    {
      getItem: (key: string) => disk.get(key) ?? null,
      setItem: (key: string, value: string) => disk.set(key, value),
      removeItem: (key: string) => disk.delete(key),
    },
    location,
    network,
    browser.addEventListener.bind(browser),
    (url: string) => {
      asked.push(url)
      // Status 0 is a probe the network never answered.
      return status
        ? Promise.resolve(new Response(null, { status }))
        : Promise.reject(new TypeError('Failed to fetch'))
    },
    window.CustomEvent,
    (frame: () => void) => frame(),
  )
  return {
    asked,
    reported,
    disk,
    pane,
    location,
    before,
    ready,
    reload,
    loads: () => loads,
    loaded: () => browser.dispatchEvent(new window.Event('load')),
    parsed: () => {
      state = 'interactive'
      document.dispatchEvent(new window.Event('readystatechange'))
    },
    online: () => {
      network.onLine = true
      browser.dispatchEvent(new window.Event('online'))
    },
    failed: (href = chunk, rel = 'modulepreload') => {
      // Resource errors reach a capture listener with the failed node.
      let error = new window.Event('error')
      Object.defineProperty(error, 'target', {
        get: () => ({ tagName: 'LINK', rel, href }),
        set: () => {},
      })
      browser.dispatchEvent(error)
    },
  }
}

test('missing release modules recover once, after keeping the view at its full address', async () => {
  let old = view()
  old.failed()
  old.failed()
  await old.before.promise
  equal(old.asked, ['https://yaks.app' + chunk])
  equal(old.loads(), 0)
  old.ready.resolve()
  await old.reload.promise
  equal(old.location.href, address)
  equal(old.disk.get('yak-reload'), 'assets')

  let next = view(old.disk)
  next.pane.scrollTop = 0
  next.loaded()
  equal(next.pane.scrollTop, 48)
  next.failed()
  equal(next.asked, [])
  equal(next.loads(), 0)
})

test('a module that still exists and a file from another origin do not reload the page', async () => {
  let page = view(undefined, 200)
  page.failed('https://elsewhere.example' + chunk)
  page.failed(chunk)
  await Promise.resolve()
  equal(page.asked, ['https://yaks.app' + chunk])
  equal(page.loads(), 0)
  equal(page.disk.size, 0)
})

test('a startup stylesheet that failed without a response recovers once when the server has it', async () => {
  let load = { online: true, timing: { responseStatus: 0 } }
  let page = view(undefined, 200, load)
  page.failed(sheet, 'stylesheet')
  page.parsed()
  page.ready.resolve()
  await page.reload.promise
  equal(page.asked, ['https://yaks.app' + sheet])
  equal(page.loads(), 1)

  let next = view(page.disk, 200, load)
  next.failed(sheet, 'stylesheet')
  equal([next.asked, next.loads()], [[], 0])
})

test('a startup asset that failed offline is probed after the connection returns', async () => {
  let page = view(undefined, 200, {
    online: false,
    timing: { responseStatus: 0 },
  })
  page.failed()
  page.parsed()
  page.ready.resolve()
  equal(page.asked, [])
  page.online()
  await page.reload.promise
  equal(page.asked, ['https://yaks.app' + chunk])
})

test('a probe the network never answers is neither recovered nor reported', async () => {
  let page = view(undefined, 0)
  page.failed()
  await new Promise((done) => setTimeout(done))
  equal(page.asked, ['https://yaks.app' + chunk])
  equal([page.reported, page.loads(), page.disk.size], [[], 0, 0])
})
