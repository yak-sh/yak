import { equal, test } from '@yaks/testing'
import { DOMParser, parseHTML } from 'linkedom'
import { type Browsing, PAGE, start } from '@yaks/ui/navigate'
import type { HistoryEntry } from '@yaks/ui/history'
import { switching } from './talk-views-browser.ts'
import { RECIPES, released } from './app-canvas_fixture_test.ts'
import { opening, openSlot } from './operator-opening-browser.ts'

test('a slot a swap kept in place after its page left is opened again, and one still open is not', () => {
  let { document, Event } = parseHTML(
    '<main><div data-operator-opening="/a/operator?conversation=1"></div></main>',
  )
  let opened: AbortController[] = []
  opening(document, () => {
    let leave = new AbortController()
    opened.push(leave)
    return leave.signal
  })
  document.dispatchEvent(new Event(PAGE))
  equal(opened.length, 1)
  opened[0].abort()
  document.dispatchEvent(new Event(PAGE))
  equal(opened.length, 2)
})

// Hold the conversation's answers while the navigator follows sidebar links.
// `dashboard`: the page opens on its Dashboard, the conversation hidden.
let browser = (stream: boolean, dashboard = false) => {
  let here = new URL(`https://y.test/club${dashboard ? '/dashboard' : ''}`)
  let html = (body: string) => `<html><head></head><body>${body}</body></html>`
  let apps = [
    released(),
    released({
      ...RECIPES,
      eid: 'packing-app',
      slug: 'packing',
      title: 'Packing',
    }),
  ]
  let doc = parseHTML(html(`
    <script data-stays></script>
    ${
    apps.map((a) =>
      `<a href="/club?app=${a.slug}" data-side-app='${
        JSON.stringify(a)
      }'>${a.title}</a>`
    ).join('')
  }
    <a href="/club" data-chat-link>Conversation</a>
    <div class="Frame Talk"><div id="content">
      <section data-talk-view='{"here":"/club/dashboard","link":"/club/dashboard","marks":[]}' ${
    dashboard ? '' : 'hidden'
  }></section>
      <section data-talk-view='{"here":"/club","link":"/club","marks":[]}' ${
    dashboard ? 'hidden' : ''
  }>
        <div data-operator-opening="/club?conversation=1&amp;from=42"
             data-person="p" data-space="s" ${
    stream ? 'data-operator-stream' : ''
  }></div>
        <form id="ask"><textarea></textarea></form>
      </section>
    </div><template data-canvas-slot='${
    JSON.stringify({
      here: '/club',
      at: 'https://plum.yaks.app',
      operator: 'Otto',
      person: 'p',
      space: 's',
    })
  }'></template></div>
  `)).document as unknown as Document
  Object.defineProperty(doc, 'readyState', { value: 'complete' })
  let frame: FrameRequestCallback[] = []
  let timers: (() => void)[] = []
  let requests: {
    url: string
    signal: AbortSignal
    reply: (r: Response) => void
  }[] = []
  let navigated: string[] = []
  let win = {
    document: doc,
    location: {
      get href() {
        return here.href
      },
      get origin() {
        return here.origin
      },
      get hash() {
        return here.hash
      },
      assign: (url: string) => navigated.push(url),
      replace: (url: string) => navigated.push(url),
    },
    addEventListener: doc.addEventListener.bind(doc),
    CustomEvent: doc.defaultView!.CustomEvent,
    Event: doc.defaultView!.Event,
    DOMParser,
    performance,
    requestAnimationFrame: (fn: FrameRequestCallback) => frame.push(fn),
    setTimeout: (fn: () => void) => timers.push(fn),
    fetch: (url: string, { signal }: { signal: AbortSignal }) =>
      new Promise<Response>((reply) => requests.push({ url, signal, reply })),
  }
  Object.defineProperty(doc, 'defaultView', { value: win })
  let pop: (e: HistoryEntry) => void
  start(win as unknown as Browsing, {
    write: (e) => here = new URL(e.path, here),
    read: () => ({ path: here.pathname + here.search, state: null }),
    listen: (fn) => {
      pop = fn
      return () => {}
    },
    back: () => {},
    forward: () => {},
  })
  switching(doc, () => {})
  let idle: (() => void)[] = []
  opening(doc, (slot) => openSlot(slot, (run) => idle.push(run)))
  let click = (href: string) => {
    let click = new win.Event('click', { bubbles: true, cancelable: true })
    doc.querySelector(`a[href="${href}"]`)!.dispatchEvent(click)
    equal(click.defaultPrevented, true)
  }
  let press = (slug: string) => click(`/club?app=${slug}`)
  let paint = () => {
    for (let fn of frame.splice(0)) fn(0)
    for (let fn of timers.splice(0)) fn()
  }
  let answer = (slug?: string) =>
    html(`<script data-operator-chat></script>
      <p data-chat-answer>${slug ?? 'Chat'}</p>
      ${slug ? `<aside data-app="${slug}"></aside>` : ''}`)
  return {
    doc,
    requests,
    navigated,
    press,
    click,
    paint,
    idle: () => idle.splice(0).forEach((run) => run()),
    answer,
    app: () => doc.querySelector('[data-app]')?.getAttribute('data-app'),
    back: () => {
      here.search = ''
      pop({ path: here.pathname, state: null })
    },
    paths: () => requests.map(({ url }) => new URL(url).search),
  }
}

// Let both the fetch and the response body settle.
let settled = () => new Promise((done) => setTimeout(done, 0))

test('an app opens before the conversation is ready and supersedes its pending answer', async () => {
  let page = browser(false)
  page.paint()
  page.paint()
  equal(page.paths(), ['?conversation=1&from=42'])
  let draft = page.doc.querySelector('textarea')!
  draft.value = 'Keep this draft'
  page.press('recipes')
  equal(page.app(), 'recipes')
  equal(page.doc.querySelector('textarea'), draft)
  equal(draft.value, 'Keep this draft')
  equal(page.requests[0].signal.aborted, true)
  page.requests[0].reply(new Response(page.answer()))
  await settled()
  equal(page.doc.querySelector('[data-chat-answer]'), null)
  page.paint()
  page.paint()
  equal(page.paths(), [
    '?conversation=1&from=42',
    '?conversation=1&from=42&app=recipes',
  ])
  page.press('packing')
  equal(page.app(), 'packing')
  page.requests[1].reply(new Response(page.answer('recipes')))
  await settled()
  equal(page.doc.querySelector('[data-chat-answer]'), null)
  page.paint()
  page.paint()
  equal(page.paths().at(-1), '?conversation=1&from=42&app=packing')
  page.requests[2].reply(new Response(page.answer('packing')))
  await settled()
  equal(page.doc.querySelector('[data-chat-answer]')?.textContent, 'packing')
  equal(page.app(), 'packing')
  equal(page.navigated, [])
})

test('Back can still use the streamed conversation after selecting another app', async () => {
  let page = browser(true)
  let streamed = page.doc.createElement('script')
  streamed.setAttribute('data-operator-answer', '')
  streamed.type = 'application/json'
  streamed.textContent = JSON.stringify(page.answer())
  page.doc.body.append(streamed)
  page.paint()
  page.paint()
  // The stream was read, but its async continuation has not yet swapped it.
  page.press('recipes')
  await settled()
  equal(page.app(), 'recipes')
  equal(page.doc.querySelector('[data-chat-answer]'), null)
  page.paint()
  page.paint()
  equal(page.paths(), ['?conversation=1&from=42&app=recipes'])
  page.back()
  equal(page.app(), undefined)
  equal(page.requests[0].signal.aborted, true)
  page.paint()
  page.paint()
  page.requests[0].reply(new Response(page.answer('recipes')))
  await settled()
  equal(page.doc.querySelector('[data-chat-answer]')?.textContent, 'Chat')
  equal(page.paths(), ['?conversation=1&from=42&app=recipes'])
  equal(page.app(), undefined)
  equal(page.navigated, [])
})

test('a conversation hidden beside the Dashboard is read once idle and drawn in the frame that shows it', async () => {
  let page = browser(false, true)
  page.paint()
  page.paint()
  equal(page.paths(), [])
  page.idle()
  equal(page.paths(), ['?conversation=1&from=42'])
  page.requests[0].reply(new Response(page.answer()))
  await settled()
  equal(page.doc.querySelector('[data-chat-answer]'), null)
  page.click('/club')
  equal(page.doc.querySelector('[data-chat-answer]')?.textContent, 'Chat')
  equal(page.requests.length, 1)
  equal(page.navigated, [])
})
