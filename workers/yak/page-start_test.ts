// An app's page whose script never starts, as the kernel serves it: the
// reporter it weaves into the page runs (linkedom), the browser raises what it
// raises for a module it would not link or a script that 404'd, and what the
// reporter sends goes to the app's own door, which files it tagged with the
// page. Chrome and Firefox raise a link failure at the window as a SyntaxError
// whose stack names no frame; Safari raises it at the script element, as every
// browser does a script that would not load.
import { assertEquals, assertMatch } from '@std/assert'
import { test } from '@yaks/testing'
import { broken } from '@yaks/tracker/report'
import { parseHTML } from 'linkedom'
import { client, connector, kernel, seed, unique } from './probe.ts'
import { BROWSER_UA, REPORTER, runReporter } from './report-testing.ts'

let space = unique('start')
let host = `${space}.yaks.app`
let site = `https://${host}/site/`

// The page at `page` as served, its reporter run first, and each sent body.
let opened = (html: string, page: string) => {
  let { document, window } = parseHTML(html)
  let reporter = document.querySelector('script[data-yak-at][src]')!
  let sent: Blob[] = []
  Object.defineProperty(document, 'currentScript', { value: reporter })
  let fetch = () => Promise.resolve(new Response(null, { status: 404 }))
  runReporter(REPORTER, page, { fetch }, {
    document,
    sendBeacon: (_, body) => (sent.push(body), true),
    addEventListener: window.addEventListener.bind(window),
    removeEventListener: window.removeEventListener.bind(window),
    setTimeout: () => 0,
    clearTimeout: () => {},
  })
  let main = document.querySelector(
    'script[src]:not([data-yak-at])',
  ) as HTMLScriptElement
  // An event at the window, or at an element, which the browser hands the
  // window's capturing listener as the event's target.
  let raise = (props: object, target?: Element) => {
    let e = Object.assign(new window.Event('error'), props)
    if (target) {
      Object.defineProperty(e, 'target', { get: () => target, set: () => {} })
    }
    window.dispatchEvent(e)
  }
  return { document, main, raise, sent }
}

test('a page whose module will not link or load reports it, tagged with the page', async () => {
  let k = await kernel()
  try {
    let { cookie } = await seed(k, [{ slug: space, apps: ['site'] }])
    let files = client(k, host, 'site', cookie)
    let agent = connector(k, cookie)
    let app = { space, app: 'site' }
    await files.put(
      '/index.html',
      '<!doctype html><html><head><script type="module" src="main.js">' +
        '</script></head><body></body></html>',
    )
    await files.put('/main.js', 'import { show } from "./answer.js"\nshow()\n')
    await files.put('/answer.js', 'export let said = 1\n')
    // A page adding a script the release never shipped, by an address it
    // computes, which the deploy cannot read (@yaks/platform/asset-url `unfound`).
    await files.put(
      '/gone.html',
      '<!doctype html><script>document.head.append(Object.assign(' +
        "document.createElement('script'), { src: ['gone', 'js'].join('.') }" +
        '))</script>',
    )
    await agent.tool('app_deploy', app)
    let served = async (path: string) => {
      let page = await k.at(host, `/site/${path}`)
      assertEquals(page.status, 200)
      return opened(await page.text(), site + path)
    }
    let filed = (body: Blob) =>
      k.at(host, '/site/api/report', {
        method: 'POST',
        headers: {
          'user-agent': BROWSER_UA,
          'content-type': 'application/json',
        },
        body,
      })

    // Chrome and Firefox: the SyntaxError, at the window, with no frame.
    let linked = await served('')
    let main = new URL('main.js', site).href
    let error = new SyntaxError(
      "The requested module './answer.js' does not provide an export named 'show'",
    )
    error.stack = `SyntaxError: ${error.message}`
    linked.raise({ error, message: error.message, filename: main, lineno: 1 })
    // Safari: the same failure, at the script element.
    linked.raise({}, linked.main)
    // A script that 404s, as the door answers it.
    assertEquals((await k.at(host, '/site/gone.js')).status, 404)
    let gone = await served('gone')
    let added = gone.document.createElement('script')
    added.setAttribute('src', new URL('gone.js', site).href)
    gone.document.head.append(added)
    gone.raise({}, added)

    let bodies = [...linked.sent, ...gone.sent]
    assertEquals(bodies.length, 3)
    let sent = await Promise.all(bodies.map((b) => b.text()))
    assertMatch(sent[0], new RegExp(`at ${main}:1:0`), 'placed where it broke')
    assertEquals(sent.map((b) => broken(b)[0].request), [
      'page /site/',
      'page /site/',
      'page /site/gone',
    ])
    for (let body of bodies) assertEquals((await filed(body)).status, 204)

    let listed = await agent.tool('app_errors', app)
    // A break with a place is listed at the file the person opens.
    assertMatch(listed, /\/site\/main\.js:1 — The requested module '\.\/answer/)
    assertMatch(
      listed,
      /page \/site\/ — failed to load script .*\/main\.js/,
    )
    assertMatch(
      listed,
      /page \/site\/gone — failed to load script .*\/gone\.js/,
    )
  } finally {
    await k.stop()
  }
})
