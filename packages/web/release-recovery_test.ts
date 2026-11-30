import { equal, test } from '@yaks/testing'
import { parseHTML } from 'linkedom'
import { releaseRecovery } from './release-recovery.ts'
import { RECOVER } from './picture.ts'

let chunk = '/_yak/chunk.XTGHCOQK.js'
let address = 'https://yaks.app/ada/operator/15?app=notes#row-4'
let script = releaseRecovery().match(/<script[^>]*>([\s\S]*)<\/script>/)![1]

let view = (disk = new Map<string, string>(), status = 404) => {
  let { document, window } = parseHTML(
    '<html><body><div id="content" data-kept-scroll="0"></div></body></html>',
  )
  Object.defineProperty(document, 'readyState', { value: 'complete' })
  let pane = document.querySelector('#content') as HTMLElement
  pane.scrollTop = 48
  let browser = new window.EventTarget()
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
    browser.addEventListener.bind(browser),
    (url: string) => {
      asked.push(url)
      return Promise.resolve(new Response(null, { status }))
    },
    window.CustomEvent,
    (frame: () => void) => frame(),
  )
  return {
    asked,
    disk,
    pane,
    location,
    before,
    ready,
    reload,
    loads: () => loads,
    loaded: () => browser.dispatchEvent(new window.Event('load')),
    failed: (href = chunk) => {
      // Resource errors reach a capture listener with the failed node.
      let error = new window.Event('error')
      Object.defineProperty(error, 'target', {
        get: () => ({ tagName: 'LINK', rel: 'modulepreload', href }),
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
