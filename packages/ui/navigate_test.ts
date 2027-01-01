import { assert, assertEquals } from '@std/assert'
import { clock, test } from '@yaks/testing'
import { DOMParser, parseHTML } from 'linkedom'
import type { HistoryEntry } from './history.ts'
import {
  AGAIN,
  AHEAD,
  arrived,
  type Browsing,
  DEPLOY,
  DRAW,
  type Drawing,
  type Entering,
  FRAME,
  FRESH,
  GOING,
  HOLD,
  hold,
  KEPT,
  LEAVE,
  leaving,
  morph,
  NAMES,
  NAVIGATE,
  OWNS,
  PAGE,
  READY,
  SHOWN,
  STALLED,
  start,
  swap,
  type Swapped,
  TITLE,
  visit,
  WARM,
} from './navigate.ts'

let parse = (html: string) =>
  new DOMParser().parseFromString(html, 'text/html') as unknown as Document

// A framed page: the side with an icon beside its link, and the content.
let framed = (here: string, content: string, extra = '') =>
  `<html><head><title>${here}</title>` +
  `<script src="/nav.js" data-navigate></script></head><body class="Framed">` +
  `<a class="Skip" href="#content">Skip</a>` +
  `<nav id="menu"><a href="/apps"${
    here == 'apps' ? ' aria-current="page"' : ''
  }><img src="/a/icon.png?v=1">Apps</a>` +
  `<a href="/updates"${
    here == 'updates' ? ' aria-current="page"' : ''
  }>Updates</a></nav>` +
  `<div id="content" tabindex="-1">${content}</div>${extra}</body></html>`

test('a morph keeps the nodes both pages hold and changes only the rest', () => {
  let doc = parse(framed('apps', '<h1>Apps</h1><ul><li>one</li></ul>'))
  let menu = doc.getElementById('menu')!
  let icon = doc.querySelector('img')!
  let next = parse(framed('updates', '<h1>Updates</h1><p>none</p>'))
  let tally = morph(doc.body, next.body)
  assertEquals(
    doc.getElementById('content')?.innerHTML,
    '<h1>Updates</h1><p>none</p>',
  )
  assert(doc.getElementById('menu') == menu)
  assert(doc.querySelector('img') == icon)
  assertEquals(doc.querySelector('[aria-current]')?.textContent, 'Updates')
  assertEquals(tally, { kept: 12, made: 2, dropped: 3 })
})

test('keyed nodes keep their own node when the list around them moves', () => {
  let doc = parse(
    '<ul><li id="a">A</li><li id="b">B</li><li data-key="c">C</li></ul>',
  )
  let [a, b, c] = doc.querySelectorAll('li')
  morph(
    doc.querySelector('ul')!,
    parse(
      '<ul><li data-key="c">C!</li><li>new</li><li id="a">A</li></ul>',
    ).querySelector('ul')!,
  )
  let now = [...doc.querySelectorAll('li')]
  assertEquals(now.map((li) => li.textContent), ['C!', 'new', 'A'])
  assert(now[0] == c && now[2] == a && !now.includes(b))
})

// A live list of two rows, the second playing a way out the test ends.
let live = () => {
  let doc = parse(
    '<ul data-arrive><li data-key="a">A</li><li data-key="b">B</li></ul>',
  )
  let b = doc.querySelectorAll('li')[1]
  let end!: () => void
  let finished = new Promise<void>((r) => end = r)
  Object.assign(b, {
    getAnimations: () => [{ effect: { getTiming: () => ({}) }, finished }],
  })
  let draw = (rows: string) =>
    morph(
      doc.querySelector('ul')!,
      parse(`<ul data-arrive>${rows}</ul>`).querySelector('ul')!,
    )
  let ended = () => (end(), new Promise((r) => setTimeout(r)))
  return { b, draw, ended }
}

test('a row dropped from a live list plays its way out, then goes', async () => {
  let { b, draw, ended } = live()
  draw('<li data-key="a">A</li>')
  assertEquals([b.isConnected, b.hasAttribute('data-leaving')], [true, true])
  await ended()
  assertEquals(b.isConnected, false)
})

test('a row drawn again on its way out stays', async () => {
  let { b, draw, ended } = live()
  draw('<li data-key="a">A</li>')
  draw('<li data-key="a">A</li><li data-key="b">B</li>')
  await ended()
  assertEquals([b.isConnected, b.hasAttribute('data-leaving')], [true, false])
})

test('a video, sound or frame keeps its node by its address when what is before it changes', () => {
  let doc = parse(
    '<main><h2>A</h2><video src="a.mp4"></video><audio src="b.mp3"></audio><iframe src="/c"></iframe></main>',
  )
  let held = [...doc.querySelectorAll('video,audio,iframe')]
  morph(
    doc.querySelector('main')!,
    parse(
      '<main><h2>A</h2><p>new</p><video src="a.mp4"></video><p>new</p><audio src="b.mp3"></audio><iframe src="/c"></iframe></main>',
    ).querySelector('main')!,
  )
  assertEquals([...doc.querySelectorAll('video,audio,iframe')], held)
})

test('a region a script keeps stays as it stands where the next page has it too', () => {
  let doc = parse(
    `<main><p>one</p><div id="dock" ${KEPT}><textarea>x</textarea><b>3</b></div></main>`,
  )
  let dock = doc.getElementById('dock')!
  let field = doc.querySelector('textarea') as HTMLTextAreaElement
  field.value = 'typed'
  dock.setAttribute('data-open', '')
  morph(
    doc.querySelector('main')!,
    parse(
      `<main><p>two</p><div id="dock" ${KEPT}><textarea></textarea></div></main>`,
    )
      .querySelector('main')!,
  )
  assertEquals(doc.querySelector('p')?.textContent, 'two')
  assert(doc.getElementById('dock') == dock)
  assertEquals([field.value, dock.hasAttribute('data-open')], ['typed', true])
  assertEquals(dock.querySelector('b')?.textContent, '3')
  morph(
    doc.querySelector('main')!,
    parse('<main><p>three</p></main>').querySelector('main')!,
  )
  assertEquals(doc.getElementById('dock'), null)
})

test("the attributes a script owns on a list's rows stay as it set them on the rows a morph keeps", () => {
  let list = (rows: string, more = ' hidden') =>
    `<nav ${OWNS}="hidden"><a href="/a">A</a>${rows}<b${more} title="More">…</b></nav>`
  let doc = parse(list('<a href="/b">B</a>'))
  let [a, b] = doc.querySelectorAll('a')
  let more = doc.querySelector('b')!
  b.hidden = true
  more.hidden = false
  morph(
    doc.querySelector('nav')!,
    parse(list('<a href="/b" title="Bee">B</a><a href="/c" hidden>C</a>'))
      .querySelector('nav')!,
  )
  let rows = [...doc.querySelectorAll('nav > *')] as HTMLElement[]
  assert(rows[0] == a && rows[1] == b && rows[3] == more)
  assertEquals(rows.map((r) => r.hidden), [false, true, true, false])
  assertEquals(b.title, 'Bee')
})

test('a menu open through a redraw stays where a script placed it', () => {
  let row = (name: string, style = '') =>
    `<li id="r">${name}<div id="m" popover="auto"${style}>Edit</div></li>`
  let doc = parse(row('Kite'))
  let menu = doc.getElementById('m')!
  menu.setAttribute('style', 'left: 964px; top: 198px;')
  let redraw = (html: string) =>
    morph(doc.getElementById('r')!, parse(html).getElementById('r')!)
  redraw(row('Kites'))
  assertEquals(doc.getElementById('r')!.firstChild!.textContent, 'Kites')
  assert(doc.getElementById('m') == menu)
  assertEquals(menu.getAttribute('style'), 'left: 964px; top: 198px;')
  // A style the new page does say is the page's.
  redraw(row('Kites', ' style="color: red"'))
  assertEquals(menu.getAttribute('style'), 'color: red')
})

test('a form control shows the value its new page says', () => {
  let doc = parse(
    '<form><input name="q" value="a"><textarea>x</textarea></form>',
  )
  let input = doc.querySelector('input') as HTMLInputElement
  input.value = 'typed'
  morph(
    doc.querySelector('form')!,
    parse('<form><input name="q" value="b"><textarea>y</textarea></form>')
      .querySelector('form')!,
  )
  assertEquals(input.value, 'b')
  assertEquals(
    (doc.querySelector('textarea') as HTMLTextAreaElement).value,
    'y',
  )
})

test('a swap runs a script it names for the first time once, and a written one every time', () => {
  let doc = parse(framed('apps', '<p>a</p>'))
  let style = doc.createElement('style')
  doc.head.append(style)
  let ran = new Set(['https://y.test/nav.js'])
  let runs: string[] = []
  let run = (s: Element) =>
    void runs.push(s.getAttribute('src') ?? s.textContent!)
  let page = (body: string, code: string) =>
    parse(
      framed(
        'updates',
        body,
        `<script src="/b.js"></script><script>${code}</script>`,
      ),
    )
  swap(doc, page('<p>b</p>', 'go(1)'), ran, run, 'https://y.test/updates')
  swap(doc, page('<p>c</p>', 'go(2)'), ran, run, 'https://y.test/updates')
  swap(doc, parse(framed('apps', '<p>a</p>')), ran, run, 'https://y.test/apps')
  swap(doc, page('<p>c</p>', 'go(2)'), ran, run, 'https://y.test/updates')
  assertEquals(runs, ['/b.js', 'go(1)', 'go(2)', 'go(2)'])
  assertEquals(doc.title, 'updates')
  assert(style.parentNode == doc.head, 'what a script put in the head stays')
})

// Every promise already settled has run its callbacks.
let settled = () => new Promise((done) => setTimeout(done, 0))

// A window over a page at `path`, its fetches answered from `pages`.
let browsing = (
  pages: Record<string, string>,
  path = '/apps',
  enter?: Browsing['enter'],
  prepare?: Browsing['prepare'],
) => {
  let { document } = parseHTML(pages[new URL(path, 'https://y.test').pathname])
  let doc = document as unknown as Document
  Object.defineProperty(doc, 'readyState', { value: 'complete' })
  let at = new URL(path, 'https://y.test')
  let loaded: string[] = []
  let fetched: string[] = []
  let stopped: string[] = []
  let scrolls: ScrollToOptions[] = []
  let again = new Set<string>()
  let statuses = new Map<string, number>()
  let locations = new Map<string, string>()
  let stalls = new Map<string, number>()
  let slow = false
  let waiting: (() => void)[] = []
  let entries: HistoryEntry[] = []
  let pop: ((e: HistoryEntry) => void) | undefined
  let location = {
    get href() {
      return at.href
    },
    get origin() {
      return at.origin
    },
    get pathname() {
      return at.pathname
    },
    get search() {
      return at.search
    },
    get hash() {
      return at.hash
    },
    assign: (to: string) => void loaded.push(to),
    replace: (to: string) => {
      loaded.push(to)
      at = new URL(to, at)
    },
  }
  let win = {
    document: doc,
    location,
    addEventListener: (
      type: string,
      fn: EventListener,
      o?: AddEventListenerOptions,
    ) => doc.addEventListener(type, fn, o),
    fetch: (url: string, init: RequestInit = {}) => {
      let headers = new Headers(init.headers)
      let ahead = headers.get(AHEAD)
      fetched.push(ahead ? `${url} ${ahead}` : url)
      let to = new URL(url)
      let answer = () => {
        let html = pages[to.pathname]
        let stall = stalls.get(to.pathname) ?? 0
        if (stall) stalls.set(to.pathname, stall - 1)
        // A body half sent on a connection that died: it never ends.
        let half = new ReadableStream({
          start: (c) => c.enqueue(new TextEncoder().encode('<html>')),
        })
        return new Response(stall ? half : html ?? 'gone', {
          status: statuses.get(to.pathname),
          headers: {
            'content-type': html ? 'text/html' : 'text/plain',
            ...again.has(to.pathname) ? { [AGAIN]: '1' } : {},
            ...headers.has(NAVIGATE) && locations.has(to.pathname)
              ? { 'content-location': locations.get(to.pathname)! }
              : {},
          },
        })
      }
      if (!slow) return Promise.resolve(answer())
      // Held back until `answer()`, and refused once its asker stops.
      return new Promise((done, fail) => {
        let answered = false
        waiting.push(() => {
          answered = true
          done(answer())
        })
        init.signal?.addEventListener('abort', () => {
          if (answered) return
          stopped.push(url)
          fail(new DOMException('stopped', 'AbortError'))
        })
      })
    },
    scrollTo: (options: ScrollToOptions) => void scrolls.push(options),
    requestIdleCallback: (fn: () => void) => setTimeout(fn, 0),
    DOMParser,
    enter,
    prepare,
  } as unknown as Parameters<typeof start>[0]
  let history = {
    read: () => ({ path: at.pathname, state: null }),
    write: (e: HistoryEntry) => {
      entries.push(e)
      at = new URL(e.path, at)
    },
    listen: (fn: (e: HistoryEntry) => void) => {
      pop = fn
      return () => {}
    },
    back: () => {},
    forward: () => {},
  }
  let swapped = new Promise<Swapped>((done) =>
    doc.addEventListener(PAGE, (e) => done((e as CustomEvent<Swapped>).detail))
  )
  let drawn: Swapped[] = []
  doc.addEventListener(PAGE, (e) => drawn.push((e as CustomEvent).detail))
  let left = 0
  doc.addEventListener(LEAVE, () => left++)
  let time = 0
  let timers = clock()
  let go = start(win, history, () => time + timers.now(), timers.after)
  let view = doc.defaultView as unknown as typeof globalThis
  let press = (type: string, selector: string, init: MouseEventInit = {}) => {
    let e = new view.Event(type, { bubbles: true, cancelable: true })
    Object.assign(e, init)
    doc.querySelector(selector)!.dispatchEvent(e)
    return e.defaultPrevented
  }
  let click = (selector: string, init: MouseEventInit = {}) =>
    press('click', selector, init)
  let back = (path: string) => {
    at = new URL(path, at)
    pop!({ path, state: null })
  }
  return {
    doc,
    loaded,
    fetched,
    scrolls,
    entries,
    swapped,
    drawn,
    press,
    click,
    back,
    go,
    left: () => left,
    tick: (ms: number) => void (time += ms),
    advance: timers.advance,
    pending: timers.pending,
    stopped,
    again,
    statuses,
    locations,
    stalls,
    // Answers wait until `answer` sends them.
    slow: () => void (slow = true),
    answer: async () => {
      for (let send of waiting.splice(0)) send()
      await settled()
    },
  }
}

let site = {
  '/apps': framed('apps', '<h1>Apps</h1>'),
  '/updates': framed('updates', '<h1>Updates</h1>'),
  '/home': '<html><body>the home page</body></html>',
}

test('a ready link prepares its document before the click and opens it without fetching again', async () => {
  let chat = framed('chat', '<textarea></textarea>')
  let entered: string[] = []
  let prepared: string[][] = []
  let openings: Entering[] = []
  let b = browsing(
    {
      '/':
        `<a id="chat" href="/chat" ${READY}>Chat</a><a href="/help">Help</a>`,
      '/chat': chat,
    },
    '/',
    (html, opening) => {
      entered.push(html)
      openings.push(opening)
    },
    (page, at) => prepared.push([page.title, at.href]),
  )
  await settled()
  assertEquals(b.fetched, ['https://y.test/chat prefetch'])
  assertEquals(prepared, [['chat', 'https://y.test/chat']])
  assertEquals(b.click('a[href="/help"]'), false)
  assert(b.click('#chat'))
  await settled()
  assertEquals(entered, [chat])
  assertEquals(openings.map(({ from, wait }) => [from, wait]), [['held', 0]])
  assertEquals(b.fetched, ['https://y.test/chat prefetch'])
  assertEquals(b.entries.map((e) => e.path), ['/chat'])
  assertEquals(b.loaded, [])
})

test('a ready document still opens instantly while its refresh is pending', async () => {
  let chat = framed('chat', '<textarea></textarea>')
  let entered: string[] = []
  let b = browsing(
    {
      '/': `<a href="/chat" ${READY}>Chat</a>`,
      '/chat': chat,
    },
    '/',
    (html) => entered.push(html),
  )
  await settled()
  b.slow()
  await b.advance(FRESH)
  assertEquals(b.fetched, Array(2).fill('https://y.test/chat prefetch'))
  assert(b.click('a'))
  await settled()
  assertEquals(entered, [chat])
  assertEquals(b.loaded, [])
  await b.answer()
  assertEquals(b.pending(), 0, 'no refreshes after entering the chat')
})

test('a failed refresh leaves the ready document available until a usable answer replaces it', async () => {
  let before = framed('chat', '<h1>Before</h1>')
  let after = framed('chat', '<h1>After</h1>')
  let pages = { '/': `<a href="/chat" ${READY}>Chat</a>`, '/chat': before }
  let entered: string[] = []
  let b = browsing(pages, '/', (html) => entered.push(html))
  await settled()
  b.statuses.set('/chat', 503)
  await b.advance(FRESH)
  await settled()
  b.statuses.delete('/chat')
  pages['/chat'] = after
  await b.advance(FRESH)
  await settled()
  assert(b.click('a'))
  await settled()
  assertEquals(entered, [after])
  assertEquals(b.fetched, Array(3).fill('https://y.test/chat prefetch'))
})

test('a link can warm a worker while keeping the browser in charge of opening it', async () => {
  let b = browsing({
    '/': `<a id="app" href="https://space.y.test/box/" target="_self"
      ${WARM}="https://space.y.test/box/_web/warm">Box</a>`,
  }, '/')
  await settled()
  assertEquals(b.fetched, ['https://space.y.test/box/_web/warm'])
  b.press('touchstart', '#app')
  assertEquals(b.fetched.length, 1)
  b.tick(FRESH)
  b.press('touchstart', '#app')
  assertEquals(b.fetched.length, 2)
  assertEquals(b.click('#app'), false)
})

test('a ready document falls back to native navigation when the server revokes access', async () => {
  let entered: string[] = []
  let b = browsing(
    {
      '/': `<a href="/chat" ${READY}>Chat</a>`,
      '/chat': framed('chat', '<textarea></textarea>'),
    },
    '/',
    (html) => entered.push(html),
  )
  await settled()
  b.statuses.set('/chat', 403)
  await b.advance(FRESH)
  await settled()
  assert(b.click('a'))
  await settled()
  assertEquals(entered, [])
  assertEquals(b.loaded, ['https://y.test/chat'])
})

test('a proposed page waits for its answer and checks attention again before drawing', async () => {
  let b = browsing(site)
  let reading = true
  b.slow()
  let opened = visit(
    b.doc,
    new URL('https://y.test/updates'),
    () => reading,
    () => b.doc.querySelector('main'),
  )
  reading = false
  await b.answer()
  assertEquals(await opened, 'deferred')
  assertEquals(b.entries, [])
  reading = true
  assertEquals(
    await visit(
      b.doc,
      new URL('https://y.test/updates'),
      () => reading,
      () => b.doc.querySelector('main'),
    ),
    'opened',
  )
  assertEquals(b.entries.map((entry) => entry.path), ['/updates'])
  b.back('/apps')
  await b.answer()
  assertEquals(b.doc.title, 'apps')
})

test('a proposed app refetches a held page missing its destination and reports if the fresh page still lacks it', async () => {
  let pages = {
    ...site,
    '/apps': framed('apps', '<a href="/updates" data-ready>Updates</a>'),
  }
  let b = browsing(pages)
  await settled()
  assertEquals(b.fetched, ['https://y.test/updates prefetch'])
  let at = new URL('https://y.test/updates')
  let open = () =>
    visit(
      b.doc,
      at,
      () => true,
      () => b.doc.querySelector('#app'),
      (page) =>
        page.querySelector('#app')?.getAttribute('data-app') == 'recipes',
    )
  pages['/updates'] = framed(
    'recipes',
    '<div id="app" data-app="recipes"></div>',
  )
  assertEquals(await open(), 'opened')
  assertEquals(b.entries.map((entry) => entry.path), ['/updates'])
  assertEquals(
    await visit(
      b.doc,
      new URL('https://y.test/apps?app=missing'),
      () => true,
      () => b.doc.querySelector('#app'),
      (page) => !!page.querySelector('#app'),
    ),
    'destination absent from page',
  )
  assertEquals(b.entries.map((entry) => entry.path), ['/updates'])
})

test('a click on a link of the site swaps its page in and keeps the shell', async () => {
  let b = browsing(site)
  let menu = b.doc.getElementById('menu')
  assert(b.click('a[href="/updates"]'))
  let { tally, url } = await b.swapped
  assertEquals(url, 'https://y.test/updates')
  assertEquals(b.doc.querySelector('h1')?.textContent, 'Updates')
  assert(b.doc.getElementById('menu') == menu)
  assertEquals(b.entries.map((e) => e.path), ['/updates'])
  assertEquals(b.loaded, [])
  assertEquals(b.left(), 1)
  assertEquals(b.scrolls, [{ top: 0, left: 0, behavior: 'instant' }])
  assertEquals(tally.made, 0, 'the heading is the same node, its words changed')
})

test('a fetched page can put its resolved address in history without redirecting', async () => {
  let b = browsing({
    ...site,
    '/apps': framed('apps', '<a href="/switch?app=old#ask">Switch</a>'),
    '/switch': framed('chat', '<h1>Conversation</h1>'),
  })
  b.locations.set('/switch', '/operator?app=copy')
  assert(b.click('a[href^="/switch"]'))
  assertEquals((await b.swapped).url, 'https://y.test/operator?app=copy#ask')
  assertEquals(b.entries.map((e) => e.path), ['/operator?app=copy#ask'])
  assertEquals(b.fetched, ['https://y.test/switch?app=old#ask'])
  assertEquals(b.doc.querySelector('h1')?.textContent, 'Conversation')
})

test('a layer the address opened closes when its page is left', async () => {
  let b = browsing(site, '/apps#menu')
  b.click('a[href="/updates"]')
  await b.swapped
  assertEquals(b.loaded, ['https://y.test/apps#'])
  assertEquals(b.entries.map((e) => e.path), ['/updates'])
})

test('a link the navigator cannot swap in is followed as a link', async () => {
  let b = browsing({
    ...site,
    '/apps': framed('apps', '<a id="x" href="/home">Home</a>'),
  })
  await b.go(new URL('https://y.test/home'))
  await b.go(new URL('https://y.test/nowhere'))
  assertEquals(b.loaded, ['https://y.test/home', 'https://y.test/nowhere'])
  assertEquals(b.left(), 0)
})

test('a swap that fails loads the page as a document', async () => {
  let b = browsing(site)
  b.doc.addEventListener(LEAVE, () => {
    throw new Error('a script could not let go')
  })
  let reported: unknown[] = []
  let was = globalThis.reportError
  globalThis.reportError = (e: unknown) => void reported.push(e)
  try {
    await b.go(new URL('https://y.test/updates'))
  } finally {
    globalThis.reportError = was
  }
  assertEquals(b.loaded, ['https://y.test/updates'])
  assertEquals(reported.length, 1)
})

test('a click the browser owns is left to it', () => {
  let b = browsing({
    ...site,
    '/apps': framed(
      'apps',
      '<a id="hash" href="#menu">Menu</a><a id="close" href="#">Close</a><a id="new" href="/updates" target="_blank">New</a>' +
        '<a id="far" href="https://elsewhere.test/">Far</a>',
    ),
  })
  assertEquals(
    ['#hash', '#close', '#new', '#far'].map((s) => b.click(s)),
    [false, false, false, false],
  )
  assertEquals(b.click('a[href="/updates"]', { metaKey: true }), false)
  assertEquals(b.fetched, [])
})

test('a page holding a script that stays is left by loading the next', () => {
  let b = browsing({
    ...site,
    '/apps': framed(
      'apps',
      '<p>chat</p>',
      '<script data-stays>talk()</script>',
    ),
  })
  b.click('a[href="/updates"]')
  assertEquals(b.loaded, ['https://y.test/updates'])
  assertEquals(b.fetched, [])
})

test('a page holding a script that stays still draws in place what it draws itself', () => {
  let b = browsing({
    ...site,
    '/apps': framed(
      'apps',
      '<p>chat</p><a href="/apps?app=packing">Packing</a>',
      '<script data-stays>talk()</script>',
    ),
  })
  b.doc.addEventListener(DRAW, (e) => {
    let { detail } = e as CustomEvent<Drawing>
    if (detail.to.search) detail.draw = () => {}
  })
  b.click('a[href="/apps?app=packing"]')
  assertEquals(b.entries.map((e) => e.path), ['/apps?app=packing'])
  assertEquals(b.loaded, [])
  b.click('a[href="/updates"]')
  assertEquals(b.loaded, ['https://y.test/updates'])
  assertEquals(b.fetched, [])
})

// The site as `deploy` draws it.
let drawnBy = (deploy: string, words = '') => {
  let mark = `<script src="/deploy.js" ${DEPLOY}="${deploy}"></script>`
  let ready = `<a id="ready" href="/updates" ${READY}>Updates</a>`
  return {
    '/apps': framed('apps', `<h1>Apps</h1>${ready}`, mark),
    '/updates': framed('updates', `<h1>Updates${words}</h1>`, mark),
  }
}

test('a page another deploy drew is loaded whole, and one the same deploy drew is laid over', async () => {
  for (let [deploy, loaded] of [['a', []], ['b', ['/updates']]] as const) {
    let b = browsing({
      '/apps': framed('apps', '', `<script ${DEPLOY}="a"></script>`),
      '/updates': drawnBy(deploy)['/updates'],
    })
    b.click('a[href="/updates"]')
    await settled()
    assertEquals(b.loaded, loaded.map((path) => `https://y.test${path}`))
  }
})

test('a proposed page another deploy drew is deferred', async () => {
  let b = browsing({ ...drawnBy('a'), '/updates': drawnBy('b')['/updates'] })
  let to = new URL('https://y.test/updates')
  assertEquals(await visit(b.doc, to, () => true, () => null), 'deferred')
  assertEquals([b.loaded, b.entries], [[], []])
})

test('a held page on screen is not reloaded when its refresh comes from a newer deploy', async () => {
  let pages = drawnBy('a')
  let b = browsing(pages)
  await settled()
  assertEquals(b.fetched, ['https://y.test/updates prefetch'])
  b.again.add('/updates')
  pages['/updates'] = drawnBy('b', ' again')['/updates']
  b.tick(3_600_000)
  b.click('#ready')
  await settled()
  await settled()
  assertEquals(b.fetched.length, 2)
  assertEquals(b.loaded, [])
  assertEquals(b.doc.querySelector('h1')?.textContent, 'Updates')
})

test('Back swaps the page it comes to without a new history entry', async () => {
  let b = browsing(site, '/updates')
  b.back('/apps')
  await b.swapped
  assertEquals(b.doc.querySelector('h1')?.textContent, 'Apps')
  assertEquals(b.entries, [])
})

// The page's focus on `selector`, and whether each blur found it on the page.
let focusing = (doc: Document, selector: string) => {
  let held: Element | null = doc.querySelector(selector)
  let blurs: boolean[] = []
  Object.defineProperty(doc, 'activeElement', { get: () => held ?? doc.body })
  Object.assign(held!, {
    blur: () => (blurs.push(held!.isConnected), held = null),
  })
  return blurs
}

test('a press lets go of the focus before the page changes, and Back keeps it', async () => {
  let pages = {
    ...site,
    '/apps': framed('apps', '<a id="go" href="/updates">Go</a>'),
  }
  let b = browsing(pages)
  let blurs = focusing(b.doc, '#go')
  b.click('#go')
  await b.swapped
  assertEquals(blurs, [true], 'blurred while it stood on the page')
  let c = browsing(pages, '/updates')
  let kept = focusing(c.doc, 'a[href="/apps"]')
  c.back('/apps')
  await c.swapped
  assertEquals(kept, [])
})

test('a page touched ahead draws in the click, then, its answer asking, its opened answer lays over it where it changed', async () => {
  let pages = { ...site }
  let b = browsing(pages)
  b.again.add('/updates')
  b.press('touchstart', 'a[href="/updates"]')
  await settled()
  assertEquals(b.fetched, ['https://y.test/updates prefetch'])
  pages['/updates'] = framed('updates', '<h1>Updates</h1><p>read</p>')
  b.click('a[href="/updates"]')
  await settled()
  assertEquals(b.drawn.map((d) => [d.from, d.phases.wait]), [
    ['held', 0],
    ['fresh', 0],
  ])
  assertEquals(b.fetched.at(-1), 'https://y.test/updates')
  assertEquals(b.doc.querySelector('p')?.textContent, 'read')
  assertEquals(b.entries.map((e) => e.path), ['/updates'])
})

test('a page opened before draws at once, and is asked for again once it is old', async () => {
  let b = browsing(site)
  await b.go(new URL('https://y.test/updates'))
  await b.go(new URL('https://y.test/apps'))
  await b.go(new URL('https://y.test/updates'))
  assertEquals(
    b.fetched.length,
    2,
    'the page opened just now is not asked again',
  )
  b.tick(FRESH)
  await b.go(new URL('https://y.test/apps'))
  await settled()
  assertEquals(b.drawn.map((d) => d.from), ['fetch', 'fetch', 'held', 'held'])
  assertEquals(
    b.fetched.length,
    3,
    'asked again, and the same page laid over nothing',
  )
})

test('pressing a link to a page held long ago draws it at once, and asks for it after', async () => {
  let b = browsing(site)
  await b.go(new URL('https://y.test/updates'))
  await b.go(new URL('https://y.test/apps'))
  b.tick(FRESH)
  b.press('mousedown', 'a[href="/updates"]')
  assertEquals(b.fetched.length, 2, 'the press asks for nothing held')
  b.click('a[href="/updates"]')
  await settled()
  assertEquals(b.drawn.at(-1)!.from, 'held')
  assertEquals(b.drawn.at(-1)!.phases.wait, 0)
  assertEquals(b.fetched.length, 3)
})

test('a page a link marked ready leads to is held once its page is drawn, and a press draws it at once', async () => {
  let ready = (here: string, content: string) =>
    framed(here, content).replace(
      '<a href="/updates"',
      `<a ${READY} href="/updates"`,
    )
  let pages = { ...site, '/apps': ready('apps', '<h1>Apps</h1>') }
  let b = browsing(pages)
  await settled()
  assertEquals(b.fetched, ['https://y.test/updates prefetch'])
  b.tick(FRESH)
  b.click('a[href="/updates"]')
  await settled()
  assertEquals(b.drawn.map((d) => [d.from, d.phases.wait]), [['held', 0]])
  assertEquals(b.fetched.length, 2, 'asked again once drawn, being old')
  await b.go(new URL('https://y.test/apps'))
  await settled()
  assertEquals(b.fetched.length, 3, 'held already: not asked again')
})

test('the menu warms pages behind its views one at a time, and a press draws without waiting', async () => {
  let b = browsing({
    ...site,
    '/apps': framed(
      'apps',
      '',
      `
      <a ${HOLD} href="/view">Drawn here</a>
      <a ${HOLD} href="/updates">Updates</a>
      <a ${HOLD} href="/connections">Connections</a>
      <a ${HOLD} href="/hidden" hidden>Hidden</a>
    `,
    ),
    '/connections': framed('connections', '<h1>Connections</h1>'),
  })
  b.doc.addEventListener(DRAW, (e) => {
    let { detail } = e as CustomEvent<Drawing>
    if (detail.to.pathname == '/view') detail.draw = () => {}
  })
  b.slow()
  await settled()
  assertEquals(b.fetched, ['https://y.test/updates prefetch'])
  await b.answer()
  assertEquals(b.fetched, [
    'https://y.test/updates prefetch',
    'https://y.test/connections prefetch',
  ])
  await b.answer()
  b.click('a[href="/connections"]')
  let { from, phases } = await b.swapped
  assertEquals([from, phases.wait], ['held', 0])
  assertEquals(b.fetched.length, 2)
})

// A desk whose pages under /desk share a frame: a heading over nothing.
let desk = (here: string) =>
  framed(
    here,
    `<b ${TITLE}>${here}</b><div class="Body"><template ${FRAME}="/desk">` +
      `<h1 ${TITLE}></h1></template><h1>${here}</h1><p>rows of ${here}</p>` +
      `<a ${NAMES}="Bee" href="/desk/b">b</a></div>`,
    `<a ${HOLD} href="/desk/b">B</a><a ${HOLD} href="/updates">Updates</a>`,
  )
let desks = { ...site, '/desk/a': desk('a'), '/desk/b': desk('b') }

test('a press on a page under a frame draws its frame at once, titled as the link names it, and lays the page over it as it comes', async () => {
  let b = browsing(desks, '/desk/a')
  b.slow()
  b.click(`a[${NAMES}]`)
  assertEquals(b.drawn.map((d) => d.from), ['framed'])
  assertEquals(b.entries.map((e) => e.path), ['/desk/b'])
  assertEquals(b.doc.querySelector('.Body > h1')?.textContent, 'Bee')
  assertEquals(b.doc.querySelector('.Body > p'), null)
  await b.answer()
  assertEquals(b.drawn.map((d) => d.from), ['framed', 'fresh'])
  assertEquals(b.entries.length, 1, 'the address moved once')
  assertEquals(b.doc.querySelector('.Body > p')?.textContent, 'rows of b')
})

test('a page whose body never ends is asked for again, and the first whole answer is laid over its frame', async () => {
  // The next asking may go out on the same dead connection.
  for (let dead of [1, 2, 3]) {
    let b = browsing(desks, '/desk/a')
    b.stalls.set('/desk/b', dead)
    b.click(`a[${NAMES}]`)
    await settled()
    assertEquals(b.drawn.map((d) => d.from), ['framed'])
    await b.advance(dead * STALLED - 1)
    await settled()
    assertEquals(b.drawn.map((d) => d.from), ['framed'])
    await b.advance(1)
    await settled()
    assertEquals(b.drawn.map((d) => d.from), ['framed', 'fresh'])
    assertEquals(b.doc.querySelector('.Body > p')?.textContent, 'rows of b')
    let asked = () => b.fetched.filter((f) => f.includes('/desk/b')).length
    assertEquals(asked(), dead + 1)
    assertEquals(b.loaded, [])
  }
})

test('a page that came, or was let go of, is not asked for again', async () => {
  let b = browsing(site)
  b.click('a[href="/updates"]')
  await settled()
  assertEquals(b.pending(), 0)
  let c = browsing(site)
  c.slow()
  c.press('mousedown', 'a[href="/updates"]')
  c.press('mousedown', 'img')
  c.press('focusout', 'a[href="/apps"]')
  await settled()
  assertEquals(c.pending(), 0)
})

test('a page holding a script that stays draws the frame of the page it loads at once', () => {
  let stays = desk('a').replace(
    '</body>',
    '<script data-stays></script></body>',
  )
  for (let ahead of [false, true]) {
    let b = browsing({ ...desks, '/desk/a': stays }, '/desk/a')
    if (ahead) b.press('mousedown', `a[${NAMES}]`)
    b.click(`a[${NAMES}]`)
    assertEquals(b.loaded, ['https://y.test/desk/b'])
    assertEquals(b.fetched, [], 'nothing asked ahead it would not draw')
    assertEquals(b.entries, [], 'the next document moves the address')
    assertEquals(b.doc.querySelector('.Body > h1')?.textContent, 'Bee')
    assertEquals(b.doc.querySelector('.Body > p'), null)
  }
})

test('a page come to stay lets go of a page asked ahead before loading it', () => {
  let b = browsing(site)
  b.slow()
  b.press('mousedown', 'a[href="/updates"]')
  b.doc.body.append(b.doc.createElement('script'))
  b.doc.body.lastElementChild!.setAttribute('data-stays', '')
  b.click('a[href="/updates"]')
  assertEquals(b.stopped, ['https://y.test/updates'])
  assertEquals(b.loaded, ['https://y.test/updates'])
})

test('switching Connections to another space shows loading before its page arrives', async () => {
  let current = '/manage/one/connections'
  let target = '/manage/two/connections'
  let other = '/manage/three/connections'
  let link = (href: string, id: string) =>
    `<a id="${id}" href="${href}">Switch</a>`
  let b = browsing({
    [current]: framed(
      'Connections',
      `<div class="Body"><template ${FRAME}="/manage/one"><h1 ${TITLE}></h1></template>` +
        `<template ${FRAME}="${target} ${other}"><h1 ${TITLE}>Connections</h1>` +
        `<p role="status">Loading connections…</p></template>` +
        `<h1>Connections in One</h1><p id="old">Rows of One</p>` +
        link(`${target}#openrouter`, 'openrouter') + '</div>',
      link(other, 'space-three'),
    ),
    [target]: framed(
      'Connections in Two',
      '<p id="openrouter">Rows of Two</p>',
    ),
    [other]: framed('Connections in Three', '<p>Rows of Three</p>'),
  }, current)
  // A cold destination (with a modal requested), followed by another
  // selection before the first server answer. Neither may block the click.
  b.slow()
  b.click('#openrouter')
  assertEquals(b.drawn.map((d) => [d.from, d.phases.wait]), [['framed', 0]])
  assertEquals(b.entries.map((e) => e.path), [`${target}#openrouter`])
  assertEquals(b.doc.querySelector('.Body > h1')?.textContent, 'Connections')
  assertEquals(
    b.doc.querySelector('[role="status"]')?.textContent,
    'Loading connections…',
  )
  assertEquals(b.doc.querySelector('#old'), null)
  b.click('#space-three')
  assertEquals(b.drawn.map((d) => d.from), ['framed', 'framed'])
  assertEquals(b.doc.querySelectorAll(`template[${FRAME}]`).length, 2)
  await b.answer()
  assertEquals(b.fetched, [
    `https://y.test${target}#openrouter`,
    `https://y.test${other}`,
  ])
  assertEquals(b.drawn.map((d) => d.from), ['framed', 'framed', 'fresh'])
  assertEquals(b.doc.getElementById('content')?.textContent, 'Rows of Three')
  assertEquals(b.entries.map((e) => e.path), [`${target}#openrouter`, other])
})

test('a press on a page under a frame keeps the look ahead it started, though its frame takes the focus', async () => {
  let b = browsing(desks, '/desk/a')
  b.slow()
  let side = `a[${HOLD}][href="/desk/b"]`
  b.press('mousedown', side)
  b.doc.addEventListener(LEAVE, () => b.press('focusout', side), { once: true })
  b.click(side)
  await b.answer()
  assertEquals(b.stopped, [])
  assertEquals(b.loaded, [])
  assertEquals(b.drawn.map((d) => d.from), ['framed', 'fresh'])
})

test('a link under a frame is held as the browser idles, and a press once its page came draws it whole', async () => {
  let b = browsing(desks, '/desk/a')
  await settled()
  await settled()
  assertEquals(b.fetched, [
    'https://y.test/desk/b prefetch',
    'https://y.test/updates prefetch',
  ])
  b.click(`a[${NAMES}]`)
  assertEquals((await b.swapped).from, 'held')
  assertEquals(b.doc.querySelector('.Body > p')?.textContent, 'rows of b')
})

test('a press on a page held but not come yet draws its frame at once, and lays the page over it from the one fetch', async () => {
  let b = browsing(desks, '/desk/a')
  b.slow()
  await settled()
  assertEquals(b.fetched, ['https://y.test/desk/b prefetch'])
  b.click(`a[${NAMES}]`)
  assertEquals(b.drawn.map((d) => d.from), ['framed'])
  assertEquals(b.doc.querySelector('.Body > h1')?.textContent, 'Bee')
  await b.answer()
  assertEquals(b.drawn.map((d) => d.from), ['framed', 'fresh'])
  assertEquals(b.doc.querySelector('.Body > p')?.textContent, 'rows of b')
  assertEquals(b.fetched.filter((f) => f.includes('/desk/b')).length, 1)
})

test('a pointer that moves on before its page comes lets it go, and one look ahead stands at a time', async () => {
  let b = browsing(site)
  b.slow()
  b.press('mousedown', 'a[href="/updates"]')
  b.press('mousedown', 'img')
  assertEquals(b.stopped, ['https://y.test/updates'], 'another look ahead')
  let out = Object.assign(
    new (b.doc.defaultView as unknown as typeof globalThis).Event(
      'pointerout',
      { bubbles: true },
    ),
    { pointerType: 'mouse' },
  )
  b.doc.querySelector('a[href="/updates"]')!.dispatchEvent(out)
  assertEquals(b.stopped, ['https://y.test/updates'], 'not its own')
  b.doc.querySelector('a[href="/apps"]')!.dispatchEvent(out)
  assertEquals(b.stopped, ['https://y.test/updates', 'https://y.test/apps'])
  await b.answer()
  b.click('a[href="/updates"]')
  await b.answer()
  assertEquals(b.drawn.map((d) => d.from), ['fetch'])
})

test('a page looked ahead at and opened soon after is asked for once, unless its answer asks again', async () => {
  let b = browsing(site)
  b.again.add('/apps')
  b.press('touchstart', 'a[href="/updates"]')
  await settled()
  b.click('a[href="/updates"]')
  await settled()
  b.press('touchstart', 'a[href="/apps"]')
  await settled()
  b.click('a[href="/apps"]')
  await settled()
  assertEquals(b.fetched, [
    'https://y.test/updates prefetch',
    'https://y.test/apps prefetch',
    'https://y.test/apps',
  ])
})

test('a click on a page not yet held shows itself at once: its link the current one, the content waiting', async () => {
  let b = browsing(site)
  b.slow()
  let gone = 0
  b.doc.addEventListener(GOING, () => gone++)
  b.click('a[href="/updates"]')
  assertEquals(gone, 1)
  assertEquals(
    b.doc.querySelector('[aria-current="page"]')?.getAttribute('href'),
    '/updates',
  )
  assertEquals(
    b.doc.getElementById('content')?.getAttribute('aria-busy'),
    'true',
  )
  await b.answer()
  assertEquals(
    b.doc.getElementById('content')?.hasAttribute('aria-busy'),
    false,
  )
  assertEquals(b.doc.querySelector('h1')?.textContent, 'Updates')
})

test('a click from an open menu on a page not yet held closes the menu and names the page in its first frame', async () => {
  let page = (here: string, title: string) =>
    framed(here, `<h1>${here}</h1>`).replace(
      '<nav id="menu">',
      `<b ${TITLE}>${title}</b><nav id="menu">`,
    ).replace('href="/updates"', `href="/updates" ${NAMES}="Updates"`)
  let b = browsing(
    { '/apps': page('apps', 'Apps'), '/updates': page('updates', 'Updates') },
    '/apps#menu',
  )
  b.slow()
  b.click('a[href="/updates"]')
  assertEquals(b.loaded, ['https://y.test/apps#'])
  assertEquals(b.doc.querySelector(`[${TITLE}]`)?.textContent, 'Updates')
  await b.answer()
  assertEquals(b.loaded, ['https://y.test/apps#'], 'the menu closes once')
  assertEquals(b.doc.querySelector('h1')?.textContent, 'updates')
})

test('a touch the browser takes for a scroll lets go of the page it looked ahead at', () => {
  let b = browsing(site)
  b.slow()
  b.press('touchstart', 'a[href="/updates"]')
  b.press('pointercancel', 'a[href="/updates"]')
  assertEquals(b.stopped, ['https://y.test/updates'])
})

test('sending a form makes every page held old: drawn at once, then asked for again', async () => {
  let b = browsing(site)
  b.press('mousedown', 'a[href="/updates"]')
  await settled()
  b.press('submit', 'nav')
  await b.go(new URL('https://y.test/updates'))
  await settled()
  assertEquals(b.drawn.map((d) => d.from), ['held'])
  assertEquals(b.fetched, [
    'https://y.test/updates prefetch',
    'https://y.test/updates',
  ])
})

test('a page that draws the address itself is drawn in place: nothing fetched, nothing leaves or runs again, the address moved', async () => {
  let b = browsing({
    '/apps': framed('apps', '<h1>Apps</h1><script>go()</script>'),
  })
  let written = b.doc.querySelector('script:not([src])')
  let left = b.left()
  let shown: string[] = []
  b.doc.addEventListener(
    SHOWN,
    (e) => shown.push((e as CustomEvent).detail.from),
  )
  b.doc.addEventListener(DRAW, (e) => {
    let asked = (e as CustomEvent<Drawing>).detail
    if (asked.to.pathname != '/updates') return
    asked.draw = () => b.doc.querySelector('h1')!.textContent = 'Updates'
  })
  b.press('touchstart', 'a[href="/updates"]')
  b.click('a[href="/updates"]')
  await settled()
  assertEquals(b.fetched, [], 'not even ahead')
  assertEquals(b.doc.querySelector('h1')?.textContent, 'Updates')
  assert(written?.isConnected, 'its script stands as it ran')
  assertEquals(b.left(), left, 'nothing left')
  assertEquals(b.entries.map((e) => e.path), ['/updates'])
  assertEquals(shown, ['drawn'])
  assertEquals(b.drawn, [], 'no page came')
  b.back('/apps')
  await settled()
  assertEquals(
    b.fetched,
    ['https://y.test/apps'],
    'Back to a page it does not draw',
  )
})

test('a script binds what each page brings once, and lets go when its page leaves', () => {
  let doc = parse(framed('apps', '<b class="x">1</b>'))
  let seen: string[] = []
  arrived('.x', (e) => seen.push(e.textContent!), doc)
  let signal = leaving(doc)
  morph(
    doc.body,
    parse(framed('apps', '<b class="x">1</b><b class="x">2</b>')).body,
  )
  let view = doc.defaultView as unknown as typeof globalThis
  doc.dispatchEvent(new view.Event(LEAVE))
  doc.dispatchEvent(new view.Event(PAGE))
  assertEquals(seen, ['1', '2'])
  assert(signal.aborted)
})

test('an element is bound once across copies of a script: a newer copy takes over what it can let go', () => {
  let doc = parse(framed('apps', '<b class="x">1</b><i id="dock"></i>'))
  let seen: string[] = []
  arrived('.x', (e) => seen.push(`old ${e.textContent}`), doc)
  arrived('.x', (e) => seen.push(`new ${e.textContent}`), doc)
  let dock = doc.getElementById('dock')!
  let bind = (copy: string) => () => {
    seen.push(`${copy} binds`)
    return () => seen.push(`${copy} lets go`)
  }
  assertEquals([
    hold(dock, '#dock', bind('old')),
    hold(dock, '#dock', bind('new')),
  ], [true, true])
  assertEquals(seen, ['old 1', 'old binds', 'old lets go', 'new binds'])
})
