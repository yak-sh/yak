import { test } from '@yaks/testing'
import { assertEquals } from '@std/assert'
import { parseHTML } from 'linkedom'
import { keep, snapshot, type Window } from './keep.ts'
import { BUILD, CLASSES, KEPT, LIVE, OWN, picture, SCROLL } from './picture.ts'
import { SKIN_CHANGE, wearSkin } from '@yaks/ui/skins'
import { CHOOSING, LEAVE, PAGE, SHOWN } from '@yaks/ui/navigate'

// A page in a browser with a worker, and what it sent the worker.
let tab = (
  html: string,
  controlled = true,
  pending?: string,
  idle?: (run: () => void) => void,
) => {
  let { document, window } = parseHTML(html)
  let sent: { keep: string; html: string; shell?: string; build?: string }[] =
    []
  let events: string[] = []
  let controller = {
    postMessage: (message: string | typeof sent[number]) =>
      typeof message == 'string' ? events.push(message) : sent.push(message),
  }
  let registered: string[] = []
  let shown = 'visible'
  let workers = {
    register: (at: string) => (registered.push(at), Promise.resolve()),
    controller: controlled ? controller : null,
    addEventListener: window.addEventListener.bind(window),
  }
  Object.defineProperty(document, 'visibilityState', { get: () => shown })
  // Laid out as each element says: data-at="top height" in the window, and
  // data-css its computed style, a block in the flow unless it says else.
  for (let e of document.querySelectorAll('[data-at]')) {
    let [top, height] = e.getAttribute('data-at')!.split(' ').map(Number)
    e.getBoundingClientRect = () =>
      ({ top, height, bottom: top + height }) as DOMRect
  }
  let getComputedStyle = (e: Element) => ({
    display: /^(HEAD|SCRIPT|STYLE)$/.test(e.tagName) ? 'none' : 'block',
    position: 'static',
    float: 'none',
    flexDirection: 'row',
    flexWrap: 'nowrap',
    gridAutoFlow: 'row',
    gridTemplateColumns: 'none',
    gridRowStart: 'auto',
    gridColumnStart: 'auto',
    ...Object.fromEntries(
      (e.getAttribute('data-css') ?? '').split(';').filter(Boolean).map((p) =>
        p.split(':').map((s) =>
          s.trim().replace(/-(.)/g, (_, c) => c.toUpperCase())
        )
      ),
    ),
  })
  let location = { href: 'https://yaks.app/checks' }
  let timers = new Map<number, () => void>()
  let timer = 0
  let win = {
    setTimeout: (run: () => void) => (timers.set(++timer, run), timer),
    clearTimeout: (id: number) => timers.delete(id),
    document,
    location,
    navigator: { serviceWorker: workers },
    performance: { timeOrigin: 0 },
    innerHeight: 800,
    getComputedStyle,
    MutationObserver: window.MutationObserver,
    addEventListener: window.addEventListener.bind(window),
    ...idle ? { requestIdleCallback: idle } : {},
  } as unknown as Window
  keep(win, '/worker.js', pending)
  let hide = () => {
    shown = 'hidden'
    document.dispatchEvent(new window.Event('visibilitychange'))
  }
  let show = () => {
    shown = 'visible'
    document.dispatchEvent(new window.Event('visibilitychange'))
  }
  let leave = () => document.dispatchEvent(new window.Event(LEAVE))
  let load = () => window.dispatchEvent(new window.Event('load'))
  let unload = () => window.dispatchEvent(new window.Event('pagehide'))
  let arrive = () => document.dispatchEvent(new window.Event(PAGE))
  let scroll = (at: Element) =>
    at.dispatchEvent(new window.Event('scroll', { bubbles: true }))
  // The page stands unchanged as long as it waits for.
  let wait = async () => {
    await Promise.resolve()
    for (let [id, run] of timers) timers.delete(id), run()
  }
  let claim = () => {
    workers.controller = controller
    window.dispatchEvent(new window.Event('controllerchange'))
  }
  return {
    document,
    win,
    sent,
    events,
    registered,
    hide,
    show,
    leave,
    load,
    unload,
    claim,
    arrive,
    scroll,
    wait,
    set href(at: string) {
      location.href = at
    },
  }
}

test('a changed skin asks the worker to drop stale pictures once', () => {
  let t = tab(
    `<html><head><link rel="stylesheet" href="one.css" data-skins='{"one":"one.css","two":"two.css"}'></head></html>`,
  )
  wearSkin('one', t.document)
  wearSkin('two', t.document)
  wearSkin('two', t.document)
  assertEquals(t.events, [SKIN_CHANGE])
})

test('a live view registers the worker and sends nothing as Back changes its address', () => {
  let t = tab(`<html><body><p ${LIVE}="">Private details</p></body></html>`)
  t.href = 'https://yaks.app/admin'
  t.load()
  assertEquals(t.registered, ['/worker.js'])
  t.href = 'https://yaks.app/checks'
  t.leave()
  assertEquals(t.sent, [])
  t.document.body.innerHTML = '<p>Ordinary page</p>'
  t.arrive()
  assertEquals(t.sent.map(({ html }) => html.includes('Ordinary page')), [true])
})

test('a page registers its worker once loaded and sends visible changes when left in place', () => {
  let t = tab(
    '<html><body><p>Seen last</p><section hidden><p>Not shown</p></section><script>go()</script></body></html>',
  )
  assertEquals(t.registered, [])
  t.load()
  assertEquals(t.registered, ['/worker.js'])
  assertEquals(t.sent.map((s) => s.keep), ['https://yaks.app/checks'])
  t.hide()
  t.leave()
  assertEquals(t.sent.length, 1)
  t.document.querySelector('p')!.textContent = 'Seen last, changed'
  t.leave()
  t.hide()
  assertEquals(t.sent.map((s) => s.keep), [
    'https://yaks.app/checks',
    'https://yaks.app/checks',
  ])
  assertEquals(
    t.sent[0].html,
    '<!doctype html><html><body><p>Seen last</p></body></html>',
  )
})

test('a saved page keeps the connection list, its build and closed menu triggers', () => {
  let t = tab(`<html ${BUILD}="v2"><body>
    <main ${OWN}><p>Connections</p><dialog open><p>Facebook</p></dialog></main>
    <details data-menu open><summary>Space</summary><div role="menu">Switch</div></details>
    <div popover>Friends</div>
    <button data-menu-trigger="actions" aria-expanded="true">Actions</button>
    <div id="actions" role="menu">Remove</div>
  </body></html>`)
  let { html, shell, build } = snapshot(t.win)
  assertEquals(build, 'v2')
  for (let copy of [html, shell!]) {
    let { document } = parseHTML(copy)
    assertEquals(document.querySelector('dialog, [popover], [role=menu]'), null)
    assertEquals(document.querySelector('details')?.hasAttribute('open'), false)
    assertEquals(document.querySelector('summary')?.textContent, 'Space')
    assertEquals(
      document.querySelector('button')?.getAttribute('aria-expanded'),
      'false',
    )
  }
  assertEquals(
    parseHTML(html).document.querySelector('main')?.textContent,
    'Connections',
  )
  assertEquals(t.document.querySelector('dialog')?.hasAttribute('open'), true)
})

test('a dialog leaves the page kept as it was before opening', async () => {
  let t = tab(
    '<html><body><main>Connections</main><dialog></dialog></body></html>',
  )
  let main = t.document.querySelector('main')!
  let dialog = t.document.querySelector('dialog')!
  t.load()
  dialog.setAttribute('open', '')
  main.setAttribute('inert', '')
  await t.wait()
  t.leave()
  assertEquals(t.sent.length, 1)
  assertEquals(
    parseHTML(t.sent[0].html).document.querySelector('[inert]'),
    null,
  )
  dialog.removeAttribute('open')
  main.removeAttribute('inert')
  main.textContent = 'Connections updated'
  await t.wait()
  assertEquals(t.sent.length, 2)
  assertEquals(t.sent[1].html.includes('Connections updated'), true)
})

test('a page is kept once it stands unchanged, so leaving it takes nothing, and never while hidden', async () => {
  let t = tab('<html><body><p>Seen</p></body></html>')
  t.load()
  let p = t.document.querySelector('p')!
  p.textContent = 'Seen, changed'
  await t.wait()
  assertEquals(t.sent.length, 2)
  assertEquals(t.sent[1].html.includes('Seen, changed'), true)
  t.leave()
  t.hide()
  assertEquals(t.sent.length, 2)
  p.textContent = 'Changed while hidden'
  await t.wait()
  assertEquals(t.sent.length, 2)
})

test('a part that moves by itself changes nothing, so a page of birds is kept once still', async () => {
  let t = tab(
    '<html><body><p>Seen</p><svg data-kept-moves=""><path d="M0"/></svg></body></html>',
  )
  t.load()
  let bird = t.document.querySelector('path')!
  bird.setAttribute('d', 'M1')
  await t.wait()
  t.hide()
  assertEquals(t.sent.length, 1)
  t.document.querySelector('p')!.textContent = 'Seen, changed'
  bird.setAttribute('d', 'M2')
  t.leave()
  assertEquals(t.sent.length, 2)
})

test('of two parts taking turns, the inert one is no part of the picture and its changes are none, until it shows', async () => {
  let t = tab(
    '<html><body><div data-kept-turns><p>Home</p></div><div data-kept-turns inert><p>Workspace</p></div></body></html>',
  )
  t.load()
  let [home, workspace] = t.document.querySelectorAll('[data-kept-turns]')
  assertEquals(
    t.sent[0].html,
    '<!doctype html><html><body><div data-kept-turns=""><p>Home</p></div></body></html>',
  )
  // An attribute: linkedom names a childList record's target as the root.
  workspace.querySelector('p')!.setAttribute('title', 'updated')
  await t.wait()
  t.hide()
  assertEquals(t.sent.length, 1)
  workspace.removeAttribute('inert')
  home.setAttribute('inert', '')
  t.leave()
  assertEquals(t.sent.length, 2)
  assertEquals(t.sent[1].html.includes('title="updated"'), true)
  assertEquals(t.sent[1].html.includes('Home'), false)
})

test('hiding or scrolling inside an inactive view leaves the kept page current', () => {
  let t = tab(
    `<html><body><p>Home</p><section data-kept-turns inert ${SCROLL}="end" data-at="0 100"><div><p>Workspace</p></div></section></body></html>`,
  )
  let workspace = t.document.querySelector('section')!
  let pane = workspace.querySelector('div')!
  let reads = 0
  Object.defineProperty(workspace, 'scrollTop', { get: () => (reads++, 0) })
  t.load()
  assertEquals(reads, 0)
  pane.toggleAttribute('hidden', true)
  t.leave()
  assertEquals(t.sent.length, 1)
  t.scroll(workspace)
  t.leave()
  assertEquals(t.sent.length, 1)
  workspace.toggleAttribute('inert', false)
  t.leave()
  assertEquals(t.sent.length, 2)
  assertEquals(t.sent[1].html.includes('Workspace'), false)
  pane.toggleAttribute('hidden', false)
  t.leave()
  assertEquals(t.sent.length, 3)
  assertEquals(t.sent[2].html.includes('Workspace'), true)
  t.scroll(workspace)
  t.leave()
  assertEquals(t.sent.length, 4)
})

test('a dirty page reuses its picture on full navigation and refreshes it if shown again', async () => {
  let t = tab('<html><body><p>Seen</p></body></html>')
  t.load()
  let p = t.document.querySelector('p')!
  p.textContent = 'Seen, changed'
  await Promise.resolve()
  t.hide()
  t.unload()
  await t.wait()
  assertEquals(t.sent.length, 1)
  t.show()
  await t.wait()
  assertEquals(t.sent.map((s) => /<p>(.*?)<\/p>/.exec(s.html)?.[1]), [
    'Seen',
    'Seen, changed',
  ])
})

test('a first visit is kept as soon as its worker takes control, before the page is hidden', () => {
  let t = tab(
    `<html><body><nav>Side</nav><main ${OWN}>Updates</main></body></html>`,
    false,
  )
  t.load()
  assertEquals(t.sent, [])
  t.claim()
  assertEquals(t.sent.length, 1)
  assertEquals(t.sent[0].html.includes('Updates'), true)
  assertEquals(t.sent[0].shell?.includes('Updates'), false)
})

test('a temporary opening frame never replaces the kept picture of its page', () => {
  let t = tab(
    '<html><body><main data-opening>Waiting</main></body></html>',
    true,
    '[data-opening]',
  )
  t.load()
  t.hide()
  t.leave()
  assertEquals(t.sent, [])

  t.document.querySelector('main')!.outerHTML = '<main>Conversation</main>'
  t.arrive()
  assertEquals(t.sent.length, 1)
  assertEquals(t.sent[0].html.includes('Conversation'), true)
})

test('navigation never keeps the next selection over the old page or the loading frame', async () => {
  let t = tab('<html><body><nav>Apps</nav><main>Apps</main></body></html>')
  let tell = (type: string, from?: string) =>
    t.document.dispatchEvent(
      new t.document.defaultView!.CustomEvent(type, { detail: { from } }),
    )
  let main = t.document.querySelector('main')!
  let nav = t.document.querySelector('nav')!
  t.load()
  tell(CHOOSING)
  nav.textContent = 'People'
  t.leave()
  t.href = 'https://yaks.app/people'
  main.textContent = 'Loading'
  tell(PAGE, 'framed')
  await t.wait()
  t.leave()
  assertEquals(t.sent.length, 1)
  main.textContent = 'People'
  tell(PAGE, 'fresh')
  await t.wait()
  tell(CHOOSING)
  nav.textContent = main.textContent = 'Chat'
  t.href = 'https://yaks.app/chat'
  tell(SHOWN, 'drawn')
  await t.wait()
  assertEquals(
    t.sent.map(({ keep, html }) => [
      new URL(keep).pathname,
      parseHTML(html).document.body.textContent,
    ]),
    [['/checks', 'AppsApps'], ['/people', 'PeoplePeople'], [
      '/chat',
      'ChatChat',
    ]],
  )
})

test('a page with parts of its own sends its shell beside it, those parts empty', () => {
  let t = tab(
    `<html><body><nav>Side</nav><h1 ${OWN}>Chat</h1><main ${OWN}><p>Hi</p></main></body></html>`,
  )
  t.load()
  assertEquals(
    t.sent[0].shell,
    `<!doctype html><html><body><nav>Side</nav><h1 ${OWN}=""></h1><main ${OWN}=""></main></body></html>`,
  )
})

test('a kept picture registers nothing and sends nothing', () => {
  let t = tab(`<html ${KEPT}="1"><body><p>Seen before</p></body></html>`)
  t.load()
  t.hide()
  assertEquals([t.registered, t.sent], [[], []])
})

let transcript =
  `<html><head></head><body><main ${SCROLL}="end"><p id="row-a">First</p><p>Newest</p></main></body></html>`

let scrolls = (html: string, hash = ''): number[] => {
  let { document } = parseHTML(picture(html, 1))
  let pane = document.querySelector('main')!
  let row = document.getElementById('row-a')!
  let offsets: number[] = []
  Object.defineProperty(pane, 'scrollTop', { set: (at) => offsets.push(at) })
  Object.assign(pane, { scrollHeight: 900, clientHeight: 400 })
  row.scrollIntoView = (opts) => {
    assertEquals(opts, { block: 'center' })
    pane.scrollTop = 80
  }
  let scroller = [...document.querySelectorAll('script')].at(-1)!.textContent
  new Function('document', 'location', scroller)(document, { hash })
  return offsets
}

test('the kept picture of a scrolled conversation restores the saved pane position', () => {
  let t = tab(transcript)
  let pane = t.document.querySelector('main')!
  Object.assign(pane, { scrollTop: 150, scrollHeight: 900, clientHeight: 400 })
  t.load()
  assertEquals(scrolls(t.sent[0].html), [150])
})

test('a fresh picture starts at the newest line or centers the line its link opens', () => {
  assertEquals(scrolls(transcript), [900])
  assertEquals(scrolls(transcript, '#row-a'), [80])
})

test('a kept pane at the top paints without forcing layout to set its offset', () => {
  let atTop = transcript.replace(`${SCROLL}="end"`, `${SCROLL}="0"`)
  assertEquals(scrolls(atTop), [])
  assertEquals(scrolls(atTop, '#row-a'), [80])
})

// A conversation's pane, 700 high at 100, scrolled to `at`, and the ids of
// the rows its picture keeps. Each row is 500 high, the newest last.
let trimmed = (at: string, rows: string, extra = '') => {
  let t = tab(
    `<html><body><main ${SCROLL} data-at="100 700"${extra}>${rows}</main></body></html>`,
  )
  let pane = t.document.querySelector('main')!
  Object.assign(pane, {
    scrollHeight: 9000,
    clientHeight: 700,
    scrollTop: at == 'end' ? 8300 : Number(at),
  })
  t.load()
  let { document } = parseHTML(t.sent[0].html)
  return [
    document.querySelector('main')!.getAttribute(SCROLL),
    [...document.querySelectorAll('[id]')].map((e) => e.id).join(' '),
  ]
}
let row = (id: string, top: number, css = '') =>
  `<p id="${id}" data-at="${top} 500"${
    css ? ` data-css="${css}"` : ''
  }>${id}</p>`

test('leaving in place keeps the latest visible content and pane position without changing the live page', () => {
  let rows = [-1900, -1400, -400, 100, 1400, 2400]
    .map((top, i) => row(`r${i}`, top)).join('')
  let t = tab(
    `<html><body><h1 ${OWN} data-at="0 50">Updates</h1><main ${SCROLL} data-at="100 700">${rows}</main></body></html>`,
  )
  t.load()
  t.document.querySelector('h1')!.textContent = 'Latest updates'
  t.document.getElementById('r3')!.textContent = 'Newest visible update'
  let pane = t.document.querySelector('main')!
  Object.assign(pane, {
    scrollHeight: 9000,
    clientHeight: 700,
    scrollTop: 3000,
  })
  t.leave()
  assertEquals(t.sent.length, 2)

  let kept = parseHTML(t.sent[1].html).document
  assertEquals(kept.querySelector('h1')!.textContent, 'Latest updates')
  assertEquals(kept.getElementById('r3')!.textContent, 'Newest visible update')
  assertEquals(kept.querySelector('main')!.getAttribute(SCROLL), '1500')
  assertEquals(kept.getElementById('r0'), null)
  assertEquals(t.document.getElementById('r0')!.textContent, 'r0')
  assertEquals(pane.scrollTop, 3000)
  let shell = parseHTML(t.sent[1].shell!).document
  assertEquals(shell.querySelector(`h1[${OWN}]`)!.textContent, '')
})

test('a picture of a long conversation keeps only the rows within a screen of what shows', () => {
  let rows = [-2400, -1900, -1400, -900, -400, 100, 600]
    .map((top, i) => row(`r${i}`, top)).join('')
  assertEquals(trimmed('end', rows), ['end', 'r3 r4 r5 r6'])
})

test('a pane scrolled to a place is scrolled less by the rows left out above it', () => {
  let rows = [-1900, -1400, -400, 100, 1400, 2400]
    .map((top, i) => row(`r${i}`, top)).join('')
  assertEquals(trimmed('3000', rows), ['1500', 'r2 r3 r4'])
})

test('rows far off stay where taking them out would move what shows, and the linked row always stays', () => {
  let rows = row('far', -3000) + row('near', 100)
  let grid = (columns: string) =>
    trimmed(
      'end',
      rows,
      ` data-css="display:grid;grid-template-columns:${columns}"`,
    )
  assertEquals(grid('100px 100px'), ['end', 'far near'])
  assertEquals(grid('[start] 343px [end]'), ['end', 'near'])
  let floating = row('far', -3000, 'float:left') +
    row('loose', 4000, 'position:fixed') + row('near', 100)
  assertEquals(trimmed('end', floating), ['end', 'far near'])
  let t = tab(
    `<html><body><main ${SCROLL}="end" data-at="100 700">${
      row('row-a', -3000)
    }${row('near', 100)}</main></body></html>`,
  )
  t.href = 'https://yaks.app/checks#row-a'
  t.load()
  assertEquals(t.sent[0].html.includes('id="row-a"'), true)
})

// A style rule, a group of rules and a rule no selector picks, as a sheet's
// CSSOM lists them.
let rule = (selectorText: string) => ({
  selectorText,
  cssText: `${selectorText} { color: red; }`,
})
let group = (prelude: string, rules: object[], named = false) => ({
  cssRules: rules,
  cssText: `${prelude} {${rules.map((r) => (r as CSSRule).cssText).join('')}}`,
  ...named ? { name: prelude } : {},
})
let whole = (cssText: string) => ({ cssText })

test('a picture carries only the rules of its sheets that may match something in it', () => {
  let t = tab(
    '<html><head><link rel="stylesheet" href="/_yak/pages.css"><link rel="stylesheet" href="https://elsewhere.example/a.css"><link rel="stylesheet" media="not all" href="/_yak/home.css"></head>' +
      '<body><p class="row md:wide">Hi</p></body></html>',
  )
  let [ours, theirs] = t.document.querySelectorAll('link')
  Object.defineProperty(ours, 'sheet', {
    value: {
      href: 'https://yaks.app/_yak/pages.css',
      cssRules: [
        rule(':root'),
        rule('.row'),
        rule('.gone'),
        rule('.row:not(.gone)'),
        rule('.md\\:wide'),
        rule('.row:hover'),
        rule('.row::before'),
        rule('.menu:target'),
        group('@media (width < 700px)', [rule('.row'), rule('.gone')]),
        group('@supports (display: grid)', [rule('.gone')]),
        group('@layer base', [rule('.gone')], true),
        whole('@font-face { src: url(face.woff2); }'),
      ],
    },
  })
  Object.defineProperty(theirs, 'sheet', {
    value: {
      href: 'https://elsewhere.example/a.css',
      get cssRules() {
        throw new DOMException('Cross-origin', 'SecurityError')
      },
    },
  })
  t.load()
  let red = (s: string) => `${s} { color: red; }`
  assertEquals(
    t.sent[0].html,
    '<!doctype html><html><head><style>' +
      red(':root') + red('.row') + red('.row:not(.gone)') +
      red('.md\\:wide') + red('.row:hover') + red('.row::before') +
      `@media (width < 700px) {${red('.row')}}` +
      '@layer base {}' +
      '@font-face { src: url("https://yaks.app/_yak/face.woff2"); }</style>' +
      '<link rel="stylesheet" href="https://elsewhere.example/a.css"></head>' +
      '<body><p class="row md:wide">Hi</p></body></html>',
  )
})

test('a picture carries the rules of other layouts the viewer can start in', () => {
  let t = tab(
    `<html><head><link rel="stylesheet" href="/app.css"></head><body><nav ${CLASSES}="rail on"></nav></body></html>`,
  )
  Object.defineProperty(t.document.querySelector('link'), 'sheet', {
    value: {
      href: 'https://yaks.app/app.css',
      cssRules: [rule('.rail .on'), rule('.unused')],
    },
  })
  t.load()
  let { document } = parseHTML(t.sent[0].html)
  assertEquals(
    document.querySelector('style')?.textContent,
    '.rail .on { color: red; }',
  )
})

test('the first picture waits for the page to be idle', () => {
  let idle: (() => void)[] = []
  let t = tab(
    '<html><body><p>Loaded</p></body></html>',
    true,
    undefined,
    (run) => idle.push(run),
  )
  t.load()
  assertEquals(t.sent, [])
  for (let run of idle.splice(0)) run()
  assertEquals(t.sent.map((s) => s.keep), ['https://yaks.app/checks'])
})
