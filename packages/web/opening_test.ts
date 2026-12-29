import { equal, match, test } from '@yaks/testing'
import { parseHTML } from 'linkedom'
import {
  type Failure,
  failurePage,
  type Opening,
  openingHead,
} from './opening.ts'
import { RECOVER } from './picture.ts'

let site: Opening = {
  name: 'yaks.app',
  background: '#fdf7ee',
  ink: '#523828',
  dark: { background: '#2b231f', ink: '#f1e6d8' },
  mark: '/mark.png',
  report: '/api/report',
  deployment: 'page-deployment',
  deployedAt: '2026-12-02T14:20:00Z',
  retryBlank: true,
}

// A page opening with the head's script run in it, on a clock the test moves:
// `html` is the page as far as it has come, and `head` the head that carries
// the script (the site's own, or a worker's failure page).
let opening = (
  html = `<html><head>${openingHead(site)}</head><body></body></html>`,
  o: {
    reporter?: boolean
    storage?: Map<string, string>
    online?: boolean
    // The status the server answers a file asked for again with, or null for
    // no answer at all.
    answer?: number | null
    visibility?: 'visible' | 'hidden'
  } = {},
) => {
  let { document, window } = parseHTML(html)
  let state = 'loading'
  Object.defineProperty(document, 'readyState', { get: () => state })
  let visibility = o.visibility ?? 'visible'
  Object.defineProperty(document, 'visibilityState', { get: () => visibility })
  let clock = 0
  let timers: { at: number; fn: () => void; id: number }[] = []
  let ids = 0
  let hear = new Map<string, Set<(e: unknown) => void>>()
  let painted = false
  let reports: {
    message: string
    page: string
    cause?: string
    stack?: string
    deployment?: string
  }[] = []
  let resources = new Map<string, object>()
  let navigation = new EventTarget()
  let kept = new Map([
    ['https://yaks.app/.forgot', 1],
    ['https://yaks.app/ada', 1],
  ])
  let reloaded = 0
  let asked: string[] = []
  let storage = o.storage ?? new Map<string, string>()
  // A window of the page's own: linkedom's writes through to the process's.
  let w: Record<PropertyKey, unknown> = {
    PerformanceObserver: { supportedEntryTypes: ['paint'] },
    navigation,
  }
  if (o.reporter === false) w[Symbol.for('yaks.early-report')] = () => []
  let script = html.match(/<script data-yak-opening>([\s\S]*?)<\/script>/)![1]
  new Function(
    'window',
    'top',
    'self',
    'document',
    'navigator',
    'location',
    'performance',
    'setTimeout',
    'clearTimeout',
    'addEventListener',
    'removeEventListener',
    'caches',
    'sessionStorage',
    'fetch',
    script,
  )(
    w,
    w,
    w,
    document,
    {
      onLine: o.online ?? true,
      userAgent: 'Test browser',
      sendBeacon: (_at: string, body: string) => reports.push(JSON.parse(body)),
    },
    {
      href: 'https://yaks.app/ada',
      origin: 'https://yaks.app',
      pathname: '/ada',
      search: '',
      reload: () => reloaded++,
    },
    {
      timeOrigin: 1796222750000,
      getEntriesByName: (name: string, type?: string) =>
        type == 'resource' && resources.has(name)
          ? [resources.get(name)]
          : name == 'first-contentful-paint' && painted
          ? [{}]
          : [],
    },
    (fn: () => void, ms: number) => {
      timers.push({ at: clock + ms, fn, id: ++ids })
      return ids
    },
    (id: number) => timers = timers.filter((t) => t.id != id),
    (type: string, fn: (e: unknown) => void) =>
      hear.set(type, (hear.get(type) ?? new Set()).add(fn)),
    (type: string, fn: (e: unknown) => void) => hear.get(type)?.delete(fn),
    {
      open: () =>
        Promise.resolve({
          keys: () => Promise.resolve([...kept.keys()].map((url) => ({ url }))),
          delete: (r: { url: string }) => kept.delete(r.url),
        }),
    },
    {
      getItem: (key: string) => storage.get(key),
      setItem: (key: string, value: string) => storage.set(key, value),
      removeItem: (key: string) => storage.delete(key),
    },
    (url: string) => {
      asked.push(url)
      let answer = o.answer === undefined ? 404 : o.answer
      return answer == null
        ? Promise.reject(new TypeError('Failed to fetch'))
        : Promise.resolve(new Response(null, { status: answer }))
    },
  )
  let at = (ms: number) => {
    clock = ms
    for (let t of timers.filter((t) => t.at <= ms)) {
      timers = timers.filter((x) => x != t)
      t.fn()
    }
  }
  let fire = (type: string, e: unknown = {}) => {
    for (let fn of hear.get(type) ?? []) fn(e)
  }
  return {
    window: w,
    Event: window.Event,
    document,
    reports,
    resources,
    navigation,
    kept: () => [...kept.keys()],
    reloaded: () => reloaded,
    asked,
    at,
    paint: () => painted = true,
    show: (state: 'visible' | 'hidden') => {
      visibility = state
      document.dispatchEvent(new window.Event('visibilitychange'))
    },
    parsed: (body?: string) => {
      // As the parser does: after what is there already.
      if (body != null) document.body.insertAdjacentHTML('beforeend', body)
      state = 'interactive'
      document.dispatchEvent(new window.Event('readystatechange'))
    },
    loaded: () => {
      state = 'complete'
      fire('load')
      at(clock)
    },
    recover: () => {
      let held: Promise<unknown>[] = []
      document.dispatchEvent(
        new window.CustomEvent(RECOVER, {
          detail: { waitUntil: (work: Promise<unknown>) => held.push(work) },
        }),
      )
      return Promise.all(held)
    },
    // Every answer the page is waiting on, in.
    settled: () => new Promise((done) => setTimeout(done, 0)),
    fire,
    screen: () => {
      let box = document.querySelector('.YakOpening')
      return box && {
        state: box.getAttribute('data-state'),
        words: [...box.querySelectorAll('p')].map((p) => p.textContent),
        again: !!box.querySelector('button'),
        mark: !!box.querySelector('img'),
      }
    },
  }
}

let PAGE = '<h1>Ada</h1><p>' + 'A conversation with words in it. '.repeat(4) +
  '</p>'

test('a page that opens fast shows nothing of its own and reports nothing', () => {
  let p = opening()
  p.at(120)
  p.paint()
  p.parsed(PAGE)
  p.loaded()
  p.at(10_000)
  equal([p.screen(), p.reports], [null, []])
})

test('a page that has painted nothing after 300 ms shows its mark and a quiet bar, gone once it is in', () => {
  let p = opening()
  p.at(299)
  equal(p.screen(), null)
  p.at(300)
  equal(p.screen(), {
    state: 'loading',
    words: [],
    again: false,
    mark: true,
  })
  p.parsed(PAGE)
  p.at(10_000)
  equal([p.screen(), p.reports], [null, []])
})

test('a page held up 4 s says it is slow and offers Try again, then leaves the moment the page is in, keeping its stylesheet, reloading nothing and reporting nothing', () => {
  let p = opening(
    `<html><head>${openingHead(site)}<link rel="stylesheet" href="/s.css">` +
      '</head><body></body></html>',
  )
  p.at(4000)
  equal(p.screen(), {
    state: 'slow',
    words: [
      'yaks.app is taking longer than usual to open this page.',
      'It will show as soon as it arrives.',
    ],
    again: true,
    mark: true,
  })
  p.parsed(PAGE)
  equal(p.screen()?.state, 'slow')
  let sheet = p.document.querySelector('link[rel=stylesheet]')!
  Object.defineProperty(sheet, 'sheet', { value: {} })
  // A file's load reaches the document's capture, never the window. linkedom
  // has no capture phase, so the event bubbles there instead.
  sheet.dispatchEvent(new p.Event('load', { bubbles: true }))
  equal([p.screen(), p.reloaded(), p.reports], [null, 0, []])
})

test('a page in whole gets no screen, even where the browser never says it painted, as in a hidden tab', () => {
  let p = opening()
  p.at(100)
  p.parsed(PAGE)
  p.at(10_000)
  equal(p.screen(), null)
})

test('an open that completes without a paint reports and retries once, then shows recovery', async () => {
  let storage = new Map<string, string>()
  let first = opening(undefined, { storage })
  first.at(12_000)
  equal(first.reloaded(), 0)
  first.parsed()
  first.loaded()
  first.at(16_000)
  await new Promise((done) => setTimeout(done, 0))
  equal(first.reloaded(), 1)
  equal(first.reports.map((r) => r.message), [
    'The page finished loading but painted nothing',
  ])

  let second = opening(undefined, { storage })
  second.parsed()
  second.loaded()
  second.at(4000)
  equal([second.reloaded(), second.screen()?.state], [0, 'failed'])
  equal(second.reports.map((r) => r.message), [
    'The page finished loading but painted nothing',
  ])
})

// A whole page that never says it painted, on a window as `seen` leaves it
// after `head` (the window's visibility when the head ran): its screen,
// reloads and reports 20 s on.
let unpainted = (
  body: string,
  head: 'visible' | 'hidden' = 'visible',
  seen?: (p: ReturnType<typeof opening>) => void,
) => {
  let p = opening(undefined, { visibility: head })
  seen?.(p)
  p.parsed(body)
  p.loaded()
  p.at(20_000)
  return [p.screen(), p.reloaded(), p.reports]
}

test('a page with words or pictures on it is never called blank, though the browser records no paint', () => {
  equal(unpainted(PAGE), [null, 0, []])
  equal(unpainted('<img src="/ada.png" alt="">'), [null, 0, []])
})

test('a page opened hidden, or hidden before it was judged, is not judged by its paint', () => {
  equal(unpainted('', 'hidden', (p) => p.show('visible')), [null, 0, []])
  equal(
    unpainted('', 'visible', (p) => {
      p.show('hidden')
      p.show('visible')
    }),
    [null, 0, []],
  )
})

test('a page that has painted is never covered, however long the rest takes', () => {
  let p = opening()
  p.at(100)
  p.paint()
  p.at(20_000)
  equal([p.screen(), p.reports], [null, []])
})

test("a script of the site's own that failed says the page could not open over a page that drew nothing, else in a line at its foot", () => {
  // A script element as the browser hands one over, its address whole.
  let script = (src: string) => ({
    tagName: 'SCRIPT',
    src: new URL(src, 'https://yaks.app/ada').href,
  })
  let bare = opening()
  bare.paint()
  bare.parsed('<p>Opening…</p>')
  bare.fire('error', { target: script('https://yaks.app/_yak/chat.js') })
  bare.loaded()
  equal(bare.screen(), {
    state: 'failed',
    words: ["yaks.app couldn't open this page.", 'It has been reported.'],
    again: true,
    mark: true,
  })
  let drawn = opening()
  drawn.paint()
  drawn.parsed(PAGE)
  drawn.fire('error', { target: script('/_yak/chat.js') })
  drawn.loaded()
  equal(drawn.screen(), {
    state: 'line',
    words: ["Part of this page didn't load, so it may not work."],
    again: true,
    mark: false,
  })
  let elsewhere = opening()
  elsewhere.parsed()
  elsewhere.fire('error', { target: script('https://ads.example/a.js') })
  elsewhere.loaded()
  equal(elsewhere.screen(), null)
})

test('a failed script is reported here only where the page reporter never ran', () => {
  let failed = (reporter: boolean) => {
    let p = opening(undefined, { reporter })
    p.parsed()
    p.fire('error', {
      target: p.window,
      message: 'TypeError: x is undefined',
      filename: 'https://yaks.app/_yak/chat.js',
    })
    p.loaded()
    return p.reports.map((r) => r.message)
  }
  equal(failed(true), [])
  equal(failed(false), [
    'TypeError: x is undefined at https://yaks.app/_yak/chat.js',
  ])
})

test('the fallback keeps the stack and location of an early script exception', () => {
  let file = 'https://yaks.app/ada'
  let at = `    at ${file}:42:15`
  let frame = '    at open (https://yaks.app/_yak/chat.js:5:7)'
  let reported = (stack?: string) => {
    let p = opening(undefined, { reporter: false })
    p.parsed()
    p.fire('error', {
      target: p.window,
      message: 'Uncaught TypeError: setup is not a function',
      filename: file,
      lineno: 42,
      colno: 15,
      error: stack ? { stack } : null,
    })
    p.loaded()
    return p.reports[0]?.stack
  }
  let stack = `TypeError: setup is not a function\n${frame}`
  equal(reported(`${stack}\n${at}`), `${stack}\n${at}`)
  equal(reported(stack), `${stack}\n${at}`)
  equal(reported(), `Error: Uncaught TypeError: setup is not a function\n${at}`)
})

let failedLoad = (page: ReturnType<typeof opening>) => {
  page.paint()
  page.parsed(PAGE)
  page.fire('error', {
    target: { tagName: 'SCRIPT', src: 'https://yaks.app/_yak/report.js' },
    timeStamp: 200,
  })
  page.loaded()
}

test('the fallback reports resource timing and browser state from the load failure', async () => {
  let page = opening(undefined, { reporter: false })
  let timing = {
    initiatorType: 'script',
    startTime: 50,
    duration: 40,
    requestStart: 60,
    responseStart: 80,
    responseEnd: 90,
    responseStatus: 503,
    transferSize: 400,
  }
  page.resources.set('https://yaks.app/_yak/report.js', timing)
  page.navigation.dispatchEvent(Object.assign(new Event('navigate'), {
    destination: { sameDocument: false },
    signal: new AbortController().signal,
  }))
  page.fire('pagehide', { timeStamp: 100 })
  failedLoad(page)
  await page.settled()
  equal(page.reports.length, 1)
  match(page.reports[0], {
    message:
      'A file the page needs did not load: https://yaks.app/_yak/report.js',
    page: 'https://yaks.app/ada',
    deployment: site.deployment,
    cause: 'Resource load: ' + JSON.stringify({
      at: 200,
      pageStartedAt: 1796222750000,
      deployedAt: site.deployedAt,
      timing,
      online: true,
      visibility: 'visible',
      pagehideAt: 100,
      navigatingAway: true,
      userAgent: 'Test browser',
      passing: false,
    }),
  })
})

test('a missing timing entry is reported unless the page was already leaving', async () => {
  let open = opening(undefined, { reporter: false })
  open.navigation.dispatchEvent(Object.assign(new Event('navigate'), {
    destination: { sameDocument: false },
    signal: new AbortController().signal,
  }))
  failedLoad(open)
  await open.settled()
  equal(
    open.reports[0]?.cause,
    'Resource load: ' + JSON.stringify({
      at: 200,
      pageStartedAt: 1796222750000,
      deployedAt: site.deployedAt,
      timing: null,
      online: true,
      visibility: 'visible',
      pagehideAt: null,
      navigatingAway: true,
      userAgent: 'Test browser',
      passing: false,
    }),
  )
  let leaving = opening(undefined, { reporter: false })
  leaving.fire('pagehide', { timeStamp: 100 })
  leaving.resources.set('https://yaks.app/_yak/report.js', {
    responseStatus: 0,
  })
  failedLoad(leaving)
  await leaving.settled()
  equal([leaving.screen(), leaving.reports], [null, []])
})

test('a missed file the server still serves, or that cannot be asked for again, is the visitor’s own browser or network and reports nothing', async () => {
  let missed = async (answer: number | null) => {
    let page = opening(undefined, { reporter: false, answer })
    page.resources.set('https://yaks.app/_yak/report.js', {
      initiatorType: 'script',
      requestStart: 0,
      responseStart: 0,
      responseStatus: 0,
    })
    failedLoad(page)
    await page.settled()
    return [page.screen()?.state, page.asked, page.reports.length]
  }
  let asked = ['https://yaks.app/_yak/report.js']
  equal(await missed(200), ['line', asked, 0])
  equal(await missed(null), ['line', asked, 0])
  equal(await missed(404), ['line', asked, 1])
  equal(await missed(503), ['line', asked, 1])
})

test('an offline asset failure offers recovery without reporting a bug', () => {
  let page = opening(undefined, { reporter: false, online: false })
  failedLoad(page)
  page.at(10_000)
  equal([page.screen()?.again, page.reports, page.reloaded()], [true, [], 0])
})

test('a failed reporter still files the asset failure if recovery reloads before load', async () => {
  let page = opening(undefined, { reporter: false })
  page.fire('error', {
    target: { tagName: 'SCRIPT', src: 'https://yaks.app/_yak/report.js' },
    timeStamp: 200,
  })
  await page.recover()
  equal(page.reports.length, 1)
  page.loaded()
  await page.settled()
  equal([page.reports.length, page.asked.length], [1, 1])
})

test("a worker's page says at once why the open failed, and reports only what is the site's", () => {
  let shown = (f: Failure) => {
    let p = opening(failurePage(site, f))
    return [
      p.screen()?.state,
      p.screen()?.words,
      p.reports.map((r) => r.message),
    ]
  }
  equal(shown({ state: 'offline', said: 'TypeError: Load failed' }), [
    'offline',
    [
      "You're offline, and this page isn't saved on this device.",
      'Connect to the internet, then try again.',
    ],
    [],
  ])
  equal(shown({ state: 'unreachable', said: 'TypeError: Load failed' }), [
    'unreachable',
    ["yaks.app couldn't be reached.", 'Check your connection, then try again.'],
    ['TypeError: Load failed'],
  ])
  equal(shown({ state: 'failed', said: 'The server answered 502 <&>' }), [
    'failed',
    ["yaks.app couldn't open this page.", 'It has been reported.'],
    ['The server answered 502 <&>'],
  ])
})

test('Try again forgets every kept page and loads the page again', async () => {
  let p = opening(failurePage(site, { state: 'offline', said: '' }))
  ;(p.document.querySelector('.YakOpening button') as unknown as {
    onclick: () => Promise<void>
  }).onclick()
  await new Promise((done) => setTimeout(done, 0))
  equal([p.kept(), p.reloaded()], [['https://yaks.app/.forgot'], 1])
})
