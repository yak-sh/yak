import { clock, test } from '@yaks/testing'
import { assertEquals } from '@std/assert'
import { parseHTML } from 'linkedom'
import { RESULT, type ResultEvent } from '@yaks/ui/interaction'
import { DRAW, type Drawing, READY } from '@yaks/ui/navigate'
import { ready } from './ready.ts'

let WORKSPACE = `<html><head><title>Hazel · yaks.app</title>
<link rel="stylesheet" href="/pages.css">
<script type="module" src="/_navigate.js" data-navigate></script>
</head><body class="Framed"><main>The chat</main></body></html>`

// Home in a tab, its signed-in view readied from `/manage`, whose answer the
// test gives (`answer`). A press is measured as the page measures it: the
// frame it was drawn in (`drawn`), or a page it left for (`left`).
let home = () => {
  let { document, window, Event } = parseHTML(
    `<html><head><title>yaks.app</title><link rel="stylesheet" href="/home.css"></head><body><div data-site-home>` +
      `<a class="Nav_Open" href="/manage">Dashboard</a></div></body></html>`,
  )
  let address = new URL('https://yaks.app/')
  let time = clock()
  let loads: string[] = []
  let errors: string[] = []
  let moved = (to: string) => address = new URL(to, address)
  let tab = {
    document,
    Event,
    DOMParser: window.DOMParser,
    addEventListener: window.addEventListener.bind(window),
    removeEventListener: window.removeEventListener.bind(window),
    location: {
      get href() {
        return address.href
      },
      get origin() {
        return address.origin
      },
      get pathname() {
        return address.pathname
      },
      get search() {
        return address.search
      },
      get hash() {
        return address.hash
      },
      assign: (to: string) => loads.push(to),
      replace: (to: string) => loads.push(to),
    },
    history: {
      state: null,
      pushState: (_: unknown, __: string, to: string) => moved(to),
      replaceState: (_: unknown, __: string, to: string) => moved(to),
    },
    performance: { now: () => 0, mark: () => {}, measure: () => {} },
    scrollTo: () => {},
    fetch: () => new Promise(() => {}),
    requestAnimationFrame: () => 0,
    setTimeout: (callback: () => void, ms: number) => time.after(ms, callback),
    clearTimeout: (cancel: () => void) => cancel(),
    reportError: (error: Error) => errors.push(error.message),
  }
  let measured: string[] = []
  document.addEventListener(
    RESULT,
    (e: Event) =>
      (e as CustomEvent<ResultEvent>).detail.take({
        drawn: () => measured.push('drawn'),
        leaving: () => measured.push('left'),
        cancel: () => measured.push('cancelled'),
      }),
  )
  // The workspace's scripts draw its own addresses (talk-views-browser.ts).
  document.addEventListener(DRAW, (e: Event) => {
    ;(e as CustomEvent<Drawing>).detail.draw = () => {}
  })
  let answered = Promise.withResolvers<Response | null>()
  let was = globalThis.window
  globalThis.window = tab as never
  let open = ready(
    document.querySelector('.Nav_Open') as never,
    '/manage',
    answered.promise,
  )!
  globalThis.window = was
  let view = document.querySelector('[data-site-frame]') as HTMLElement
  let viewed: string[] = []
  view.addEventListener('yak-viewed', () => viewed.push(view.textContent!))
  let press = () => open(new Event('click'))
  // The page `/manage` redirects to, before its assets load.
  let respond = (html: string | null, url = 'https://yaks.app/ada') => {
    answered.resolve(
      html == null ? null : {
        ok: true,
        url,
        headers: new Headers({ 'content-type': 'text/html' }),
        text: () => Promise.resolve(html),
      } as Response,
    )
    return time.advance(0)
  }
  let seen = () => ({
    address: address.pathname,
    title: document.title,
    workspace: !view.inert,
    home: !document.querySelector<HTMLElement>('[data-site-home]')!.inert,
    busy: view.hasAttribute('aria-busy'),
    shows: view.textContent!.trim(),
  })
  let link = document.querySelector('.Nav_Open')!
  let loaded = (asset: Element) => {
    asset.dispatchEvent(new Event('load'))
    return time.advance(0)
  }
  let sheet = () => document.head.querySelector('link[href$="pages.css"]')!
  let answer = async (...args: Parameters<typeof respond>) => {
    await respond(...args)
    if (sheet()) await loaded(sheet())
  }
  return {
    press,
    respond,
    answer,
    seen,
    measured,
    loads,
    errors,
    view,
    viewed,
    link,
    loaded,
    sheet,
    document,
    advance: time.advance,
  }
}

test('a press before the signed-in page comes draws its frame in its own frame, and the page fills it', async () => {
  let { press, answer, seen, measured, viewed } = home()
  await press()
  assertEquals(measured, ['drawn'])
  assertEquals(viewed, [])
  assertEquals(seen(), {
    address: '/manage',
    title: 'yaks.app',
    workspace: true,
    home: false,
    busy: true,
    shows: 'Loading…',
  })
  await answer(WORKSPACE)
  assertEquals(viewed, ['The chat'])
  assertEquals(seen(), {
    address: '/ada',
    title: 'Hazel · yaks.app',
    workspace: true,
    home: false,
    busy: false,
    shows: 'The chat',
  })
})

test('the signed-in page waits unseen until a press shows it through the navigator', async () => {
  let { press, answer, seen, measured, link, viewed, document } = home()
  let active = () =>
    [...document.head.querySelectorAll('link[rel=stylesheet]:not([media])')]
      .map((l) => l.getAttribute('href'))
  await answer(WORKSPACE)
  assertEquals(active(), ['/home.css'])
  assertEquals(viewed, [])
  assertEquals(seen().workspace, false)
  assertEquals(seen().shows, 'The chat')
  assertEquals([link.getAttribute('href'), link.hasAttribute(READY)], [
    'https://yaks.app/ada',
    true,
  ])
  await press()
  assertEquals(viewed, ['The chat'])
  assertEquals(measured, ['drawn'])
  assertEquals(seen().address, '/ada')
  assertEquals(seen().title, 'Hazel · yaks.app')
  assertEquals(active(), ['https://yaks.app/pages.css'])
  let detail: Partial<Drawing> = { to: new URL('https://yaks.app/') }
  document.dispatchEvent(
    new document.defaultView!.CustomEvent(DRAW, { detail }),
  )
  detail.draw!()
  assertEquals(active(), ['/home.css'])
})

test("the signed-in page's scripts run before the navigator takes its links", async () => {
  let { answer, view, link, loaded } = home()
  await answer(WORKSPACE.replace(
    '</main>',
    '</main><script type="module" src="/_talk-views.js"></script>',
  ))
  assertEquals(link.hasAttribute(READY), false)
  await loaded(view.querySelector('script[src]')!)
  assertEquals(link.hasAttribute(READY), true)
})

test('the signed-in view keeps starting while its page, sheets, and scripts arrive', async () => {
  let { press, respond, seen, loaded, sheet, advance, link, view, loads } =
    home()
  await press()
  await advance(6_000)
  await respond(WORKSPACE.replace(
    '</main>',
    '</main><script type="module" src="/_talk-views.js"></script>',
  ))
  await advance(6_000)
  assertEquals(seen().busy, true)
  await loaded(sheet())
  await advance(6_000)
  assertEquals(link.hasAttribute(READY), false)
  await loaded(view.querySelector('script[src]')!)
  assertEquals([seen().workspace, seen().shows, link.hasAttribute(READY)], [
    true,
    'The chat',
    true,
  ])
  assertEquals(loads, [])
})

test('the signed-in view starts its module preloads alongside its stylesheet', async () => {
  let { respond, document, seen } = home()
  await respond(
    WORKSPACE.replace(
      '<link rel="stylesheet"',
      '<link rel="modulepreload" href="./chat.js"><link rel="stylesheet"',
    ),
    'https://yaks.app/ada/operator',
  )
  assertEquals(
    document.head.querySelector('link[rel=modulepreload]')?.getAttribute(
      'href',
    ),
    'https://yaks.app/ada/chat.js',
  )
  assertEquals(seen().busy, true)
})

test('a stalled stylesheet falls back to the full page and reports the phase', async () => {
  let { press, respond, advance, loads, errors, view } = home()
  await press()
  await respond(WORKSPACE)
  await advance(10_000)
  await advance(0)
  assertEquals(view.isConnected, false)
  assertEquals(loads, ['https://yaks.app/ada'])
  assertEquals(errors, ['The signed-in view timed out loading stylesheets'])
})

test('a page not to be had is loaded, whether pressed before or after', async () => {
  for (let early of [true, false]) {
    let { press, answer, view, loads, measured } = home()
    if (early) await press()
    await answer(null)
    if (!early) await press()
    assertEquals(view.isConnected, false)
    assertEquals(loads, ['https://yaks.app/manage'])
    assertEquals(measured, early ? ['drawn'] : ['left'])
  }
})

test('a signed-out answer is the sign-in page, loaded in place of the frame', async () => {
  let { press, answer, loads } = home()
  await press()
  await answer(WORKSPACE, 'https://yaks.app/login?return=/manage')
  assertEquals(loads, ['https://yaks.app/manage'])
})
