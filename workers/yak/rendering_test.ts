import { clock, test } from '@yaks/testing'
import {
  assert,
  assertEquals,
  assertInstanceOf,
  assertRejects,
  assertStringIncludes,
} from '@std/assert'
import type { Clock } from '@yaks/fp'
import {
  allowed,
  answer,
  BROWSE_MOST,
  type Browser,
  browseReply,
  BrowserTimeout,
  type BrowserTiming,
  type Browsing,
  capture,
  CHECK,
  CONNECT,
  type Cookie,
  DRAWN_READ,
  FIND,
  type Message,
  MOST,
  OPEN,
  type Page,
  QUIET,
  READ,
  RELEASE,
  RENDER,
  type Session,
  STEP,
  type Step,
} from '@yaks/browser/visit'
import { DATA, REVEAL } from '@yaks/browser/limits'
import { render, seen } from '@yaks/browser/render'
import { actions } from '@yaks/browser/testing'
import { type Audit, report } from '@yaks/browser/preview-audit'
import { within } from '@yaks/workerd/defects'
import type { Bundle } from '@yaks/graph'
import { parseHTML } from 'linkedom'

let view = { width: 390, height: 844, wait: 0 }

// The page's main world runs its own scripts; only the audit's isolated
// world answers axe-core, the way Chrome keeps the two realms apart.
let devtools = (
  main: (expression: string) => unknown,
  world: (expression: string) => unknown,
  stop: () => void = () => {},
) => {
  let worlds = 0
  let cdp: Session = {
    on: () => {},
    send: (method, params) => {
      if (method == 'Runtime.terminateExecution') {
        stop()
        return Promise.resolve({})
      }
      if (method == 'Page.getFrameTree') {
        return Promise.resolve({ frameTree: { frame: { id: 'main' } } })
      }
      if (method == 'Page.createIsolatedWorld') {
        return Promise.resolve({ executionContextId: ++worlds })
      }
      let { expression, contextId } = params as {
        expression: string
        contextId?: number
      }
      try {
        let value = contextId ? world(expression) : main(expression)
        return Promise.resolve(value).then((value) => ({ result: { value } }))
      } catch (e) {
        return Promise.resolve({
          result: {},
          exceptionDetails: {
            text: 'Uncaught',
            exception: { description: (e as Error).stack },
          },
        })
      }
    },
  }
  return cdp
}
// A page that reaches past a phone's window, as @yaks/browser/preview-fit
// measures it.
let WIDE = { page: 470, window: 390, past: ['div.today (470 px)'] }
let axe = (expression: string) =>
  expression.includes('innerText')
    ? 'Meetings\nAgenda'
    : expression.includes('axe.run(document')
    ? {
      violations: [{
        id: 'image-alt',
        help: 'Add alternative text',
        impact: 'critical',
        nodes: [{ html: '<img src=photo.png>', target: ['img'] }],
      }],
      incomplete: [],
    }
    : expression.includes('(document, window)')
    ? WIDE
    : undefined
let page = (
  options: {
    loading?: Error
    screenshot?: Error
    main?: (expression: string) => unknown
    world?: (expression: string) => unknown
    missing?: string
    /** A selector whose press opens a confirm, as input does, returning only
     * once it is dismissed. */
    confirm?: string
    /** Hears DevTools stop the script the page's thread runs. */
    stop?: () => void
    /** The page draws with WebGL, as it loads or as `#start` is pressed.
     * Only a lab session gives it a context. */
    webgl?: 'load' | 'press'
    /** Cloudflare has no lab session to give. */
    noLab?: boolean
    /** The window what runs in each new document sees. */
    window?: object
  } = {},
) => {
  let log: string[] = []
  let shots = 0
  let cdp = devtools(options.main ?? axe, options.world ?? axe, options.stop)
  let hear = new Map<string, (value: unknown) => void>()
  let viewport: unknown
  let cookies: Cookie[] = []
  let opened: Cookie[] | undefined
  let closed = false
  let acts = actions((line) => log.push(line))
  let labs: boolean[] = []
  // What the visit has run in each new document, and the page's own ask for
  // a WebGL context, run over it.
  let scripts: string[] = []
  let draw = () => {
    let lab = labs.at(-1)
    class Canvas {
      getContext(_kind: string) {
        return lab ? {} : null
      }
    }
    let said = {
      debug: (text: string) =>
        hear.get('console')?.(
          { type: () => 'debug', text: () => text } satisfies Message,
        ),
    }
    for (let script of scripts.splice(0)) {
      new Function(
        'HTMLCanvasElement',
        'OffscreenCanvas',
        'console',
        'globalThis',
        script,
      )(Canvas, class extends Canvas {}, said, options.window ?? {})
    }
    new Canvas().getContext('webgl2')
  }
  let p: Page = {
    ...acts,
    evaluateOnNewDocument: (script) => {
      scripts.push(script)
      return Promise.resolve()
    },
    waitForSelector: async (s, o) => {
      if (s == options.missing) {
        throw new Error(`Waiting for selector \`${s}\` failed`)
      }
      let el = (await acts.waitForSelector(s, o))!
      if (s == '#start' && options.webgl == 'press') {
        return { ...el, tap: async () => (await el.tap(), draw()) }
      }
      if (s != options.confirm) return el
      let tap = () =>
        new Promise<void>((dismiss) =>
          hear.get('dialog')?.({
            type: () => 'confirm',
            message: () => 'Delete it?',
            dismiss: () => (log.push('dismiss'), dismiss(), Promise.resolve()),
          })
        )
      return { ...el, tap }
    },
    on: (event: string, fn: (value: never) => void) => {
      let previous = hear.get(event)
      let listener = fn as (value: unknown) => void
      hear.set(event, (value) => {
        previous?.(value)
        listener(value)
      })
    },
    setViewport: (v) => {
      viewport = v
      log.push(`view ${v.width}x${v.height}${v.hasTouch ? ' touch' : ''}`)
      return Promise.resolve()
    },
    emulateMediaFeatures: (features) => {
      log.push(features.map((f) => `${f.name} ${f.value}`).join(', '))
      return Promise.resolve()
    },
    setCookie: (...c) => {
      cookies.push(...c)
      return Promise.resolve()
    },
    goto: () => {
      // The page's own load, then a sheet it asks for.
      for (let navigation of [true, false]) {
        let request = {
          isNavigationRequest: () => navigation,
          frame: () => p.mainFrame(),
          respond: (
            { body }: { body: string },
          ) => (log.push(`answer ${body}`), Promise.resolve()),
          continue: () => (log.push('continue'), Promise.resolve()),
        }
        hear.get('request')?.(request)
        if (navigation && options.loading) hear.get('requestfailed')?.(request)
      }
      opened = [...cookies]
      hear.get('console')?.(
        { type: () => 'log', text: () => 'page ready' } satisfies Message,
      )
      hear.get('console')?.(
        {
          type: () => 'error',
          text: () => 'Failed to load resource: net::ERR_FAILED',
          location: () => ({ url: 'https://a.yaks.app/cdn-cgi/speculation' }),
        } satisfies Message,
      )
      hear.get('pageerror')?.(new Error('page exception'))
      if (options.webgl == 'load') draw()
      if (!options.loading) hear.get('domcontentloaded')?.(undefined)
      return options.loading
        ? Promise.reject(options.loading)
        : Promise.resolve({ status: () => 200 })
    },
    createCDPSession: () => Promise.resolve(cdp),
    screenshot: () =>
      options.screenshot
        ? Promise.reject(options.screenshot)
        : Promise.resolve(shots++ ? `png-${shots}` : 'png-bytes'),
  }
  let browser: Browser = {
    newPage: () => Promise.resolve(p),
  }
  let released: string[] = []
  let browsing: Browsing = {
    acquire: (_signal, _keepAlive, lab) => {
      labs.push(lab)
      return lab && options.noLab
        ? Promise.reject(new Error('no lab sessions'))
        : Promise.resolve('session')
    },
    connect: () => Promise.resolve(browser),
    release: (id) => {
      closed = true
      released.push(id)
      return Promise.resolve()
    },
    axe: { source: '', version: 'test' },
  }
  return {
    p,
    browser,
    browsing,
    hear,
    viewport: () => viewport,
    opened: () => opened,
    closed: () => closed,
    released,
    log,
    labs,
  }
}

// The kernel's BROWSER binding, answered by yak-browser over these fakes.
let bound = (browsing: Browsing, time?: Clock) => ({
  BROWSER: { fetch: answer(browsing, time) },
  CLOCK: time,
})
let reported = <T>(run: () => Promise<T>) => {
  let reports: Bundle[] = []
  return within(
    { ERRORS: { send: (rows) => (reports.push(...rows), Promise.resolve()) } },
    { request: 'app_preview' },
    async () => ({ result: await run(), reports: JSON.stringify(reports) }),
  )
}

test('draft rendering captures loading diagnostics at the requested viewport and closes', async () => {
  let p = page()
  let result = await capture(
    p.browsing,
    { url: 'https://private.invalid/', view },
  )
  assertEquals(p.viewport(), { width: 390, height: 844 })
  assertEquals(result.image, 'png-bytes')
  assertEquals((result.accessibility as Audit).problems[0].rule, 'image-alt')
  assertEquals(result.fit, WIDE)
  assertEquals(result.console, [{ type: 'log', text: 'page ready' }])
  assertStringIncludes(result.errors[0], 'page exception')
  // The page's stack reaches the caller's errors, which `admin browse` prints.
  assertStringIncludes(result.errors[0], 'Error: page exception\n    at ')
  assertEquals(result.status, 200)
  assertEquals(p.closed(), true)
})

test('a preview takes a lab session only for a page refused WebGL', async () => {
  let url = 'https://private.invalid/'
  let flat = page()
  let seen = await capture(flat.browsing, { url, view })
  assertEquals([flat.labs, seen.softwareGL], [[false], undefined])
  let game = page({ webgl: 'load' })
  let drawn = await capture(game.browsing, { url, view })
  assertEquals([game.labs, drawn.softwareGL], [[false, true], true])
  assertEquals(drawn.console, [{ type: 'log', text: 'page ready' }])
  assertEquals(game.released.length, 2)
})

test('steps are taken again for WebGL only where they write nothing live', async () => {
  let url = 'https://private.invalid/'
  let phone = { ...view, touch: true }
  let steps = [{ tap: '#start' }, { tap: '#next' }]
  let draft = page({ webgl: 'press' })
  let drawn = await capture(draft.browsing, {
    url,
    view: phone,
    steps,
    repeatable: true,
  })
  assertEquals([draft.labs, drawn.softwareGL], [[false, true], true])
  let live = page({ webgl: 'press' })
  let flat = await capture(live.browsing, { url, view: phone, steps })
  assertEquals(live.labs, [false])
  assertEquals(live.log.filter((l) => l == 'tap #start').length, 1)
  assertStringIncludes(flat.errors.join('\n'), 'not drawn here')
})

test('a preview is seen without its 3D when no lab session opens', async () => {
  let game = page({ webgl: 'load', noLab: true })
  let seen = await capture(game.browsing, {
    url: 'https://private.invalid/',
    view,
  })
  assertEquals([game.labs, seen.softwareGL], [[false, true, false], undefined])
  assertStringIncludes(seen.errors.join('\n'), 'did not open')
})

test('a page opens with the cookies it was sent and answers its visible text', async () => {
  let p = page()
  let signIn: Cookie = {
    name: 'yak_session',
    value: 'sealed',
    domain: 'town.yaks.app',
    path: '/',
    secure: true,
    httpOnly: true,
  }
  let result = await capture(p.browsing, {
    url: 'https://town.yaks.app/',
    view,
    cookies: [signIn],
  })
  assertEquals(p.opened(), [signIn])
  assertEquals(result.text, 'Meetings\nAgenda')
})

test('browse reads bounded visible text and both kinds of timing from the page', async () => {
  let url = 'https://checks.yaks.app/settings'
  let next = 'https://checks.yaks.app/domains'
  let load = {
    name: url,
    domainLookupStart: 1,
    domainLookupEnd: 2,
    connectStart: 2,
    connectEnd: 9.5,
    requestStart: 10,
    responseStart: 25.34,
    responseEnd: 28,
    encodedBodySize: 2048,
    domContentLoadedEventEnd: 36.13,
    serverTiming: [{ name: 'kernel', duration: 12.67 }],
  }
  let file = (
    name: string,
    responseEnd: number,
    transferSize: number,
    renderBlockingStatus = 'non-blocking',
  ) => ({
    name: 'https://checks.yaks.app' + name,
    responseEnd,
    encodedBodySize: 1024,
    transferSize,
    renderBlockingStatus,
  })
  let files = [
    file('/pages.abc.css', 30, 1100, 'blocking'),
    file('/_talk.abc.js', 50, 0),
    file('/frames.js', 40, 1100),
  ]
  let head = 'a'.repeat(2000), tail = 'b'.repeat(4000)
  let document = { body: { innerText: `${head}middle${tail}` } }
  let performance = {
    getEntriesByType: (type: string) =>
      type == 'navigation' ? [load] : type == 'resource' ? files : [],
    getEntriesByName: (name: string) => {
      if (name == url) return [load]
      if (name == next) {
        return [{ serverTiming: [{ name: 'kernel', duration: 4.34 }] }]
      }
      if (name == 'first-contentful-paint') return [{ startTime: 71.04 }]
      if (name == 'yak-usable') return [{ startTime: 60.06 }]
      return name == 'yak-page'
        ? [{
          name,
          duration: 12.34,
          detail: { url: next, frame: 5.67, made: 'partial' },
        }]
        : []
    },
  }
  let p = page({
    world: (expression) =>
      new Function(
        'document',
        'performance',
        'location',
        `return (${expression})`,
      )(document, performance, { href: url }),
  })
  let result = await capture(p.browsing, { url, view, audit: false })
  assertEquals(result.text, `${head}\n… 6 characters left out …\n${tail}`)
  assertEquals(result.timings, [
    {
      name: 'load',
      url,
      ms: 36.1,
      parts: {
        dns: 1,
        connect: 7.5,
        wait: 15.3,
        read: 2.7,
        kb: 2,
        build: 8.1,
        paint: 71,
      },
      server: { kernel: 12.7 },
    },
    {
      name: 'css',
      url,
      ms: 30,
      parts: { files: 1, kb: 1, cached: 0, blocking: 1 },
      server: {},
    },
    {
      name: 'js',
      url,
      ms: 50,
      parts: { files: 2, kb: 2, cached: 1, blocking: 0 },
      server: {},
    },
    { name: 'usable', url, ms: 71, parts: { ready: 60.1 }, server: {} },
    {
      name: 'yak-page',
      url: next,
      ms: 12.3,
      parts: { frame: 5.7, made: 'partial' },
      server: { kernel: 4.3 },
    },
  ])

  Object.assign(load, { domContentLoadedEventEnd: 25001 })
  Object.assign(files[1], {
    name: files[1].name + '?not-a-diagnostic',
    startTime: 35,
    requestStart: 24500,
    responseStart: 24990,
    responseEnd: 25000,
    duration: 24965,
    nextHopProtocol: 'http/1.1',
  })
  Object.assign(files[2], { startTime: 35, duration: 5 })
  let slow = await capture(p.browsing, { url, view, audit: false })
  assertEquals(slow.timings?.filter((t) => t.name == 'script')[0], {
    name: 'script',
    url: '/_talk.abc.js',
    ms: 25000,
    parts: {
      start: 35,
      beforeRequest: 24465,
      wait: 490,
      read: 10,
      protocol: 'http/1.1',
      bytes: 0,
    },
    server: {},
  })
})

test('the timing read takes the long frames of a page that never runs a callback', async () => {
  let url = 'https://checks.yaks.app/game'
  let long = 'data:text/javascript,' + 'a'.repeat(5000)
  let frames = [{
    startTime: 100,
    duration: 900,
    renderStart: 600,
    styleAndLayoutStart: 950,
    scripts: [{
      invoker: long,
      sourceFunctionName: 'draw',
      sourceURL: 'https://checks.yaks.app/js/game.js?v=1',
      sourceCharPosition: 7,
      duration: 500,
      forcedStyleAndLayoutDuration: 2,
    }],
  }]
  let watching = 0
  class Observer {
    static supportedEntryTypes = ['long-animation-frame']
    observe() {
      watching++
    }
    takeRecords() {
      return frames
    }
    disconnect() {
      watching--
    }
  }
  let p = page({
    world: (expression) =>
      expression.includes('getEntriesByType')
        ? new Function(
          'performance',
          'PerformanceObserver',
          'location',
          'setTimeout',
          `return (${expression})`,
        )(
          { getEntriesByType: () => [], getEntriesByName: () => [] },
          Observer,
          { href: url },
          () => {},
        )
        : axe(expression),
  })
  let result = await capture(p.browsing, { url, view, audit: false })
  assertEquals(result.diagnosticsIncomplete, undefined)
  assertEquals(result.timings, [{
    name: 'frame',
    url,
    ms: 900,
    parts: {
      at: 100,
      render: 400,
      layout: 50,
      script1: `${long.slice(0, 200)} draw@game.js:7 500ms forced 2ms`,
    },
    server: {},
  }])
  assertEquals(watching, 0)
})

test('a read that runs out of time says what the reads before it took', async () => {
  let time = clock()
  let p = page({
    webgl: 'load',
    world: (expression) =>
      expression.includes('combobox')
        ? new Promise((done) => time.after(4000, () => done(['button#go'])))
        : expression.includes('PerformanceObserver')
        ? new Promise(() => {})
        : axe(expression),
  })
  let running = capture(
    p.browsing,
    { url: 'https://x.invalid/', view },
    undefined,
    time,
  )
  await time.advance(4000)
  await time.advance(DRAWN_READ - 4000)
  let result = await running
  assertEquals(
    result.diagnosticsIncomplete,
    "The browser's own read while reading page timings timed out after 10 seconds (before it: reading visible controls 4.0 s)",
  )
  assertEquals(time.pending(), 0)
})

// What a visit tells DevTools beyond reading its page, in order, from a
// browser whose site has one service worker registered.
let told = (p: ReturnType<typeof page>) => {
  let sent: string[] = []
  let { createCDPSession } = p.p
  p.p.createCDPSession = async () => {
    let cdp = await createCDPSession()
    let hear = new Map<string, (said: unknown) => void>()
    return {
      on: (event, fn) => hear.set(event, fn),
      send: (method, params) => {
        if (method.startsWith('Runtime') || method.startsWith('Page')) {
          return cdp.send(method, params)
        }
        sent.push(`${method} ${JSON.stringify(params ?? {})}`)
        hear.get('ServiceWorker.workerRegistrationUpdated')?.({
          registrations: [{
            registrationId: '7',
            scopeURL: 'https://yaks.app/',
            isDeleted: false,
          }],
        })
        return Promise.resolve({})
      },
    }
  }
  return sent
}

test('a slow phone opens the page cold, then again through what it cached', async () => {
  let p = page()
  let sent = told(p)
  let { goto } = p.p
  let went: string[] = []
  p.p.goto = (url, o) => (went.push(url), goto(url, o))
  await capture(p.browsing, {
    url: 'https://yaks.app/checks',
    view: { ...view, cpu: 4, network: 'fast-4g', cold: true },
    steps: [{ open: '/checks?again' }],
    audit: false,
  })
  assertEquals(sent, [
    'Network.clearBrowserCache {}',
    'Storage.clearDataForOrigin {"origin":"https://yaks.app","storageTypes":"cache_storage,indexeddb,service_workers,local_storage"}',
    'Emulation.setCPUThrottlingRate {"rate":4}',
    'Network.enable {}',
    'Network.emulateNetworkConditions {"offline":false,"latency":165,"downloadThroughput":1012500,"uploadThroughput":168750}',
  ])
  assertEquals(went, [
    'https://yaks.app/checks',
    'https://yaks.app/checks?again',
  ])
})

test('an open step the page cannot load is said on the errors, and the visit still ends with its screenshot', async () => {
  let p = page()
  let { goto } = p.p
  let opens = 0
  p.p.goto = (url, o) =>
    opens++
      ? Promise.reject(new Error(`net::ERR_INTERNET_DISCONNECTED at ${url}`))
      : goto(url, o)
  let result = await capture(p.browsing, {
    url: 'https://yaks.app/checks',
    view,
    steps: [{ open: '/checks' }, { shot: 'offline' }],
    audit: false,
  })
  assertEquals([result.status, result.image, result.shots], [
    0,
    'png-bytes',
    [],
  ])
  assertStringIncludes(
    result.errors.join('\n'),
    'step 1 {"open":"/checks"}: Error: net::ERR_INTERNET_DISCONNECTED at https://yaks.app/checks',
  )
  assertEquals(p.closed(), true)
})

test("a visit pushes a message to its site's service worker, and takes it and the page off the network", async () => {
  let p = page()
  let sent = told(p)
  p.p.browser = () => ({
    targets: () => [
      { type: () => 'page', createCDPSession: p.p.createCDPSession },
      { type: () => 'service_worker', createCDPSession: p.p.createCDPSession },
    ],
  })
  await capture(p.browsing, {
    url: 'https://yaks.app/checks',
    view,
    steps: [{ push: { url: '/checks' } }, { offline: true }],
    audit: false,
  })
  let offline =
    'Network.emulateNetworkConditions {"offline":true,"latency":0,"downloadThroughput":-1,"uploadThroughput":-1}'
  assertEquals(sent, [
    'ServiceWorker.enable {}',
    'ServiceWorker.deliverPushMessage {"origin":"https://yaks.app","registrationId":"7","data":"{\\"url\\":\\"/checks\\"}"}',
    'Network.enable {}',
    offline,
    'Network.enable {}',
    offline,
  ])
})

test('an eval step says what its expression came to in the page, or what it threw', async () => {
  let p = page({
    main: (e) => {
      if (e == 'boom') throw new Error('boom\n    at page')
      return e == 'document.title' ? 'Checks' : axe(e)
    },
  })
  let got = await capture(p.browsing, {
    url: 'https://yaks.app/checks',
    view,
    steps: [{ eval: 'document.title' }, { eval: 'boom' }],
    audit: false,
  })
  assertEquals(got.evaluated, ['"Checks"', 'error: Error: boom'])
})

test('an eval that never settles is stopped and says so on its line, and the visit goes on', async () => {
  let time = clock()
  let asked = Promise.withResolvers<void>()
  // The expression holds the page's thread: nothing else answers until it stops.
  let held = Promise.withResolvers<void>()
  let p = page({
    main: (e) => {
      if (e == 'document.title') return held.promise.then(() => 'Checks')
      if (e != 'forever') return axe(e)
      asked.resolve()
      return new Promise(() => {})
    },
    stop: held.resolve,
  })
  let visit = capture(
    p.browsing,
    {
      url: 'https://yaks.app/checks',
      view,
      steps: [{ eval: 'forever' }, { eval: 'document.title' }],
      audit: false,
    },
    undefined,
    time,
  )
  await asked.promise
  await time.advance(STEP)
  let got = await visit
  assertEquals(got.evaluated, [
    `error: did not settle within ${STEP / 1000} seconds`,
    '"Checks"',
  ])
})

test('a page brought from a checkout answers its first load, and the site the rest', async () => {
  let p = page()
  await capture(p.browsing, {
    url: 'https://checks.yaks.app/',
    view,
    html: '<p>draft</p>',
  })
  assertEquals(p.log.slice(1, 4), [
    'intercept true',
    'answer <p>draft</p>',
    'continue',
  ])
})

test('a visit takes its steps in order on a phone, and keeps each named screenshot', async () => {
  let p = page()
  let text = 'A whole draft\nincluding accents and emoji. Café 🌱'
  let result = await capture(p.browsing, {
    url: 'https://checks.yaks.app/',
    view: { ...view, touch: true },
    steps: [
      { tap: 'textarea' },
      { keyboard: 336 },
      { clear: 'textarea' },
      { type: text, into: 'textarea' },
      { shot: 'typed' },
      { press: 'Enter' },
      { swipe: [10, 400, 300, 400] },
      { keyboard: 0 },
    ],
  })
  assertEquals(p.log.filter((l) => !l.startsWith('move')), [
    'view 390x844 touch',
    'find textarea',
    'tap textarea',
    'view 390x508 touch',
    'find textarea',
    'focus textarea',
    'down Control',
    'press a',
    'up Control',
    'press Backspace',
    'find textarea',
    'focus textarea',
    `type ${text}`,
    'press Enter',
    'touch 10,400',
    'lift',
    'view 390x844 touch',
  ])
  assertEquals(p.log.filter((l) => l.startsWith('move')).at(-1), 'move 300,400')
  assertEquals(result.shots, [{ name: 'typed', image: 'png-bytes' }])
  assertEquals(result.accessibility != null, true)
  assertEquals(result.image, 'png-2')
})

for (let dark of [true, false]) {
  let scheme = dark ? 'dark' : 'light'
  test(`a visit in the ${scheme} theme asks for it before the page loads`, async () => {
    let p = page()
    await capture(p.browsing, {
      url: 'https://checks.yaks.app/',
      view: { ...view, dark },
    })
    assertEquals(p.log.slice(0, 2), [
      'view 390x844',
      `prefers-color-scheme ${scheme}`,
    ])
  })
}

test('a visit that asks for no audit reads its text and runs no check', async () => {
  let p = page()
  let result = await capture(p.browsing, {
    url: 'https://checks.yaks.app/',
    view,
    audit: false,
  })
  assertEquals(result.accessibility, undefined)
  assertEquals(result.text, 'Meetings\nAgenda')
})

test('a preview can run steps and return diagnostics without taking a screenshot', async () => {
  let p = page()
  let rendered = await render(bound(p.browsing), {
    url: 'https://x.invalid/',
    view,
    steps: [{ press: 'Enter' }],
    screenshot: false,
  })
  assertEquals(rendered.image, '')
  assertStringIncludes(p.log.join('\n'), 'press Enter')
  assertEquals(rendered.status, 200)
})

test("a step that fails ends the steps, is the visit's error, and the page is still pictured", async () => {
  let p = page({ missing: '#send' })
  let result = await capture(p.browsing, {
    url: 'https://checks.yaks.app/',
    view,
    steps: [{ tap: '#send' }, { press: 'Enter' }],
  })
  assertEquals(p.log.includes('press Enter'), false)
  assertStringIncludes(result.errors.at(-1)!, 'step 1 {"tap":"#send"}')
  assertStringIncludes(result.errors.at(-1)!, 'Waiting for selector')
  assertEquals(result.image, 'png-bytes')
})

test('a dialog a step opens is dismissed and listed, and the steps go on', async () => {
  let p = page({ confirm: '#delete' })
  let result = await capture(p.browsing, {
    url: 'https://checks.yaks.app/',
    view: { ...view, touch: true },
    steps: [{ tap: '#delete' }, { press: 'Enter' }],
  })
  assertEquals(p.log.slice(-3), ['find #delete', 'dismiss', 'press Enter'])
  assertEquals(result.dialogs, [{ type: 'confirm', message: 'Delete it?' }])
})

test('a desktop visit keeps driving its original tab after a link opens another', async () => {
  let p = page()
  let find = p.p.waitForSelector
  let foreground = true
  let moved = false
  let pressed = false
  let clicks: string[] = []
  let selector = ''
  p.p.bringToFront = () =>
    Promise.resolve().then(() => {
      foreground = true
    })
  p.p.waitForSelector = async (s, options) => {
    let el = (await find(s, options))!
    return {
      ...el,
      hover: () =>
        Promise.resolve().then(() => {
          if (!foreground) throw new Error('viewport observer stalled')
          selector = s
          moved = true
        }),
    }
  }
  p.p.mouse.down = () => {
    if (!moved) throw new Error('mouse still moving')
    return Promise.resolve().then(() => {
      pressed = true
    })
  }
  p.p.mouse.up = () => {
    if (!pressed) throw new Error('mouse still pressing')
    clicks.push(selector)
    foreground = selector != '#new-tab'
    moved = pressed = false
    return Promise.resolve()
  }
  await capture(p.browsing, {
    url: 'https://checks.yaks.app/',
    view,
    steps: [{ tap: '#new-tab' }, { tap: '#original' }],
  })
  assertEquals(clicks, ['#new-tab', '#original'])
})

test('a link visit photographs the destination after its document loads', async () => {
  let p = page()
  let time = clock()
  let clicked = Promise.withResolvers<void>()
  let destination = 'opening'
  p.p.mouse.up = () => {
    p.hear.get('request')?.({
      isNavigationRequest: () => true,
      frame: p.p.mainFrame,
    })
    clicked.resolve()
    return Promise.resolve()
  }
  let pictures: string[] = []
  p.p.screenshot = () => {
    pictures.push(destination)
    return Promise.resolve(destination)
  }
  let visit = capture(
    p.browsing,
    {
      url: 'https://checks.yaks.app/',
      view,
      steps: [{ tap: '#link' }, { shot: 'destination' }],
      audit: false,
    },
    undefined,
    time,
  )
  await clicked.promise
  await time.advance(0)
  assertEquals(pictures, [])
  destination = 'arrived'
  p.hear.get('domcontentloaded')?.(undefined)
  let result = await visit
  assertEquals(result.shots, [{ name: 'destination', image: 'arrived' }])
  assertEquals(result.image, 'arrived')
})

test('a page that extends Object.prototype still gets its accessibility audit', async () => {
  // orbits adds an enumerable Object.prototype.tap, which axe-core's color
  // spaces read as a fourth coordinate when it loads in that world.
  let p = page({
    main: () => {
      throw new TypeError("Cannot read properties of undefined (reading '0')")
    },
  })
  let result = await capture(
    p.browsing,
    { url: 'https://private.invalid/', view },
  )
  assertEquals(result.image, 'png-bytes')
  assertEquals((result.accessibility as Audit).problems[0].rule, 'image-alt')
})

test('a check that throws keeps the preview and the kernel reports its failure', async () => {
  let p = page({
    world: () => {
      throw new RangeError('axe gave up')
    },
  })
  let { result, reports } = await reported(() =>
    render(bound(p.browsing), { url: 'https://x.invalid/', view })
  )
  assertEquals(result.image, 'png-bytes')
  assertEquals(result.console, [{ type: 'log', text: 'page ready' }])
  assertStringIncludes(result.errors[0], 'page exception')
  assertStringIncludes(report(result.accessibility), 'RangeError: axe gave up')
  assertStringIncludes(reports, 'axe gave up')
  assertEquals(p.closed(), true)
})

// Puppeteer allocates the stack before Chrome answers, then updates the message.
let protocol = (detail: string, originalMessage = detail) =>
  Object.assign(new Error(`Protocol error (Runtime.evaluate): ${detail}`), {
    stack: 'Error: ProtocolError\n    at CallbackRegistry.create',
    originalMessage,
  })

let navigating = (p: ReturnType<typeof page>) =>
  p.hear.get('request')?.({
    isNavigationRequest: () => true,
    frame: p.p.mainFrame,
  })

test('a visit without steps waits for a redirect already in progress after goto', async () => {
  let p = page()
  let time = clock()
  let goto = p.p.goto
  p.p.goto = async (...args) => {
    let response = await goto(...args)
    navigating(p)
    return response
  }
  let arrived = false
  p.p.screenshot = () => Promise.resolve(arrived ? 'destination' : 'loading')
  let visit = capture(
    p.browsing,
    {
      url: 'https://checks.yaks.app/',
      view,
      audit: false,
    },
    undefined,
    time,
  )
  await time.advance(0)
  arrived = true
  p.hear.get('domcontentloaded')?.(undefined)
  assertEquals((await visit).image, 'destination')
})

test('a preview captures the main response when an embedded frame holds up goto', async () => {
  let p = page()
  let hear = (event: string, value?: unknown) => p.hear.get(event)?.(value)
  p.p.goto = () => {
    let request = (frame: unknown, status: number) => {
      let asked = { isNavigationRequest: () => true, frame: () => frame }
      hear('request', asked)
      return () =>
        hear('response', {
          request: () => asked,
          status: () => status,
          url: () => 'https://x.invalid/',
        })
    }
    request(p.p.mainFrame(), 302)()
    let main = request(p.p.mainFrame(), 201)
    request({}, 200)()
    hear('domcontentloaded')
    main()
    return new Promise(() => {})
  }
  let result = await render(bound(p.browsing), {
    url: 'https://x.invalid/',
    view,
  })
  assertEquals(result.status, 201)
  assertEquals(result.image, 'png-bytes')
  assertEquals(p.released, ['session'])
})

test('a preview captures a stalled document and skips its browser steps', async () => {
  let p = page()
  let time = clock()
  p.p.goto = (_, { timeout }) => {
    let request = { isNavigationRequest: () => true, frame: p.p.mainFrame }
    p.hear.get('request')?.(request)
    p.hear.get('response')?.({
      request: () => request,
      status: () => 200,
      url: () => 'https://x.invalid/',
    })
    return new Promise((_done, reject) => {
      time.after(
        timeout,
        () => reject(new Error(`Navigation timeout of ${timeout} ms exceeded`)),
      )
    })
  }
  let running = render(bound(p.browsing, time), {
    url: 'https://x.invalid/',
    view,
    steps: [{ press: 'Enter' }],
  })
  await time.advance(10_000)
  let result = await running
  assertEquals([result.status, result.loading, result.image, result.text], [
    200,
    'document',
    'png-bytes',
    'Meetings\nAgenda',
  ])
  assertEquals(result.browserTiming, {
    opening: 0,
    page: 10_000,
    diagnostics: 0,
    waited: 0,
  })
  assertEquals(p.log.includes('press Enter'), false)
  assertEquals(time.pending(), 0)
})

test('a preview identifies outstanding data requests at capture', async () => {
  let p = page()
  let goto = p.p.goto
  p.p.goto = async (...args) => {
    let response = await goto(...args)
    let data = (path: string) => ({
      resourceType: () => 'fetch',
      url: () => `https://x.invalid/${path}`,
      isNavigationRequest: () => false,
      frame: p.p.mainFrame,
    })
    let finished = data('ready')
    p.hear.get('request')?.(finished)
    p.hear.get('requestfinished')?.(finished)
    p.hear.get('request')?.(data('waiting'))
    return response
  }
  let result = await render(bound(p.browsing), {
    url: 'https://x.invalid/',
    view,
  })
  assertEquals([result.image, result.loading], ['png-bytes', 'data'])
})

// How long a page's wait of 1000 ms took, when its load left requests of
// these kinds open, each ending that many ms after it loaded (or never).
let waitedOut = async (
  settle: boolean,
  ...open: [kind: string, ends?: number][]
) => {
  let p = page()
  let time = clock()
  let goto = p.p.goto
  p.p.goto = async (...args) => {
    let response = await goto(...args)
    for (let [kind, ends] of open) {
      let asked = {
        resourceType: () => kind,
        url: () => `https://x.invalid/${kind}`,
        isNavigationRequest: () => false,
        frame: p.p.mainFrame,
      }
      p.hear.get('request')?.(asked)
      if (ends != null) {
        time.after(ends, () => p.hear.get('requestfinished')?.(asked))
      }
    }
    return response
  }
  let running = capture(
    p.browsing,
    { url: 'https://x.invalid/', view: { ...view, wait: 1000, settle } },
    undefined,
    time,
  )
  await time.advance(DATA)
  return (await running).browserTiming!.waited
}

test('a settling wait ends once what the page draws has loaded for a while', async () => {
  assertEquals(await waitedOut(true), QUIET)
  assertEquals(
    await waitedOut(true, ['fetch', 300], ['image', 100]),
    300 + QUIET,
  )
  assertEquals(await waitedOut(true, ['other'], ['eventsource']), QUIET)
  assertEquals(await waitedOut(true, ['fetch', 900]), 900 + QUIET)
  assertEquals(await waitedOut(true, ['script']), 1000)
  assertEquals(await waitedOut(false), 1000)
})

test('a settling wait holds for data the page is still asking for', async () => {
  assertEquals(await waitedOut(true, ['fetch', 2400]), 2400 + QUIET)
  assertEquals(await waitedOut(true, ['xhr']), DATA)
  assertEquals(await waitedOut(false, ['fetch', 2400]), 1000)
})

// A preview of a page that stays out of sight until `at` ms: when its picture
// was taken, and when its text was read.
let unseenUntil = async (at: number, screenshot?: boolean) => {
  let time = clock()
  let start = time.now()
  let took: number | undefined
  let read: number | undefined
  let p = page({
    world: (expression) => {
      if (expression.includes('documentElement).visibility')) {
        return time.now() - start < at
      }
      if (expression.includes('body?.innerText')) read ??= time.now() - start
      return axe(expression)
    },
  })
  let photograph = p.p.screenshot
  p.p.screenshot = (options) => {
    took = time.now() - start
    return photograph(options)
  }
  let running = capture(
    p.browsing,
    {
      url: 'https://x.invalid/',
      view: { ...view, wait: 1000, settle: true },
      screenshot,
    },
    undefined,
    time,
  )
  // Each look at the page sets the timer for the next.
  for (let i = 0; i < 100; i++) await time.advance(50)
  let { image } = await running
  return { image, took, read }
}

test('a page still holding its first paint is pictured and read once it shows', async () => {
  assertEquals(await unseenUntil(1700), {
    image: 'png-bytes',
    took: 1700,
    read: 1700,
  })
  assertEquals(await unseenUntil(1700, false), {
    image: '',
    took: undefined,
    read: 1700,
  })
  assertEquals((await unseenUntil(0)).took, QUIET)
  // One that never shows is pictured as it is.
  assertEquals((await unseenUntil(Infinity)).took, QUIET + REVEAL)
})

test('a slow first navigation retries before running the requested steps', async () => {
  let first = page()
  let next = page()
  let time = clock()
  let attempts = 0
  first.p.goto = (_, { timeout }) =>
    new Promise((_done, reject) => {
      time.after(timeout, () =>
        reject(new Error(`Navigation timeout of ${timeout} ms exceeded`)))
    })
  let browsing = {
    ...first.browsing,
    connect: () => Promise.resolve(attempts++ ? next.browser : first.browser),
  }
  let running = reported(() =>
    render(bound(browsing, time), {
      url: 'https://x.invalid/',
      view,
      steps: [{ press: 'Enter' }],
    })
  )
  await time.advance(10_000)
  let { result, reports } = await running
  assertEquals(result.image, 'png-bytes')
  assertEquals(first.log.includes('press Enter'), false)
  assertEquals(next.log.filter((line) => line == 'press Enter'), [
    'press Enter',
  ])
  assertEquals(first.released, ['session', 'session'])
  assertEquals(reports, '[]')
  assertEquals(time.pending(), 0)
})

test('interrupted named and final screenshots retry after a reload without repeating steps', async () => {
  let p = page()
  let time = clock()
  let attempts = 0
  p.p.screenshot = () => {
    if (++attempts % 2) {
      navigating(p)
      return Promise.reject(protocol('Inspected target navigated or closed'))
    }
    return Promise.resolve(`destination ${attempts}`)
  }
  let visit = capture(
    p.browsing,
    {
      url: 'https://checks.yaks.app/',
      view,
      steps: [{ press: 'Enter' }, { shot: 'after-enter' }],
      audit: false,
    },
    undefined,
    time,
  )
  visit.catch(() => {})
  for (let pending of [1, 3]) {
    await time.advance(0)
    assertEquals(attempts, pending)
    p.hear.get('domcontentloaded')?.(undefined)
  }
  let result = await visit
  assertEquals(result.shots, [{ name: 'after-enter', image: 'destination 2' }])
  assertEquals(result.image, 'destination 4')
  assertEquals(p.log.filter((line) => line == 'press Enter'), ['press Enter'])
  assertEquals(p.released, ['session'])
})

test('navigation during eval leaves its diagnostic and still captures the destination', async () => {
  let p = page()
  let cdp = await p.p.createCDPSession()
  let send = cdp.send
  let times = 0
  cdp.send = (method, params) => {
    if (method != 'Runtime.evaluate' || params?.expression != 'reload()') {
      return send(method, params)
    }
    times++
    navigating(p)
    p.hear.get('domcontentloaded')?.(undefined)
    return Promise.reject(protocol('Inspected target navigated or closed'))
  }
  let result = await capture(p.browsing, {
    url: 'https://checks.yaks.app/',
    view,
    steps: [{ eval: 'reload()' }],
    audit: false,
  })
  assertEquals(times, 1)
  assertEquals(result.image, 'png-bytes')
  assertEquals(result.evaluated, [
    'error: Protocol error (Runtime.evaluate): Inspected target navigated or closed',
  ])
})

test('an eval whose value Chrome cannot copy says so, and the visit goes on', async () => {
  let p = page({ main: (e) => e == 'document.title' ? 'Checks' : axe(e) })
  let cdp = await p.p.createCDPSession()
  let send = cdp.send
  let refusals: Record<string, string> = {
    window: 'Object reference chain is too long',
    'document.all': "Object couldn't be returned by value",
  }
  cdp.send = (method, params) => {
    let refusal = refusals[String(params?.expression)]
    return refusal ? Promise.reject(protocol(refusal)) : send(method, params)
  }
  let result = await capture(p.browsing, {
    url: 'https://checks.yaks.app/',
    view,
    steps: [
      { eval: 'window' },
      { eval: 'document.all' },
      { eval: 'document.title' },
    ],
    audit: false,
  })
  let said =
    'error: the value refers to itself or nests too deep to return as JSON; return the plain fields you need'
  assertEquals(result.evaluated, [said, said, '"Checks"'])
  assertEquals(result.image, 'png-bytes')
})

for (
  let [error, interrupted, explanation] of [
    [protocol('Target closed', ''), 'target', 'browser closed or detached'],
    [
      protocol('Session with given id not found.'),
      'target',
      'browser closed or detached',
    ],
    [
      protocol('Execution context was destroyed.'),
      'document',
      'page navigated or closed',
    ],
  ] as const
) {
  test(`an interrupted audit keeps the screenshot when ${error.message}`, async () => {
    let p = page()
    let cdp = await p.p.createCDPSession()
    let send = cdp.send
    cdp.send = (method, params) =>
      method == 'Runtime.evaluate' &&
        String(params?.expression).includes('axe.run(document')
        ? Promise.reject(error)
        : send(method, params)
    let { result, reports } = await reported(() =>
      render(bound(p.browsing), { url: 'https://x.invalid/', view })
    )
    assertEquals(result.image, 'png-bytes')
    assertEquals(result.text, 'Meetings\nAgenda')
    assertEquals(result.accessibility, { interrupted })
    assertStringIncludes(
      report(result.accessibility).toLowerCase(),
      explanation,
    )
    assertEquals(reports, '[]')
    assertEquals(p.closed(), true)
  })
}

test('an unexpected protocol error reaches the tracker with the browser reply', async () => {
  let p = page()
  let cdp = await p.p.createCDPSession()
  let send = cdp.send
  cdp.send = (method, params) =>
    method == 'Runtime.evaluate'
      ? Promise.reject(protocol('Internal error'))
      : send(method, params)
  let { result, reports } = await reported(() =>
    render(bound(p.browsing), { url: 'https://x.invalid/', view })
  )
  assertEquals(result.image, 'png-bytes')
  assertStringIncludes(
    reports,
    'Protocol error (Runtime.evaluate): Internal error',
  )
})

test('a check that passes reports nothing', async () => {
  let { result, reports } = await reported(() =>
    render(bound(page().browsing), { url: 'https://x.invalid/', view })
  )
  assertEquals((result.accessibility as Audit).problems[0].rule, 'image-alt')
  assertEquals(reports, '[]')
})

test('the audit runs the script it is given in its own world', async () => {
  let ran: string[] = []
  let p = page({
    world: (expression) => (ran.push(expression), axe(expression)),
  })
  let result = await capture(
    {
      ...p.browsing,
      axe: { source: 'S', version: '9' },
    },
    { url: 'https://x.invalid/', view },
  )
  assert(ran.includes('S'))
  assertEquals((result.accessibility as Audit).engine, 'axe-core 9')
})

test('an axe run that stalls returns an incomplete check with the preview', async () => {
  let p = page({
    world: (expression) =>
      expression.includes('axe.run(document')
        ? new Promise(() => {})
        : axe(expression),
  })
  let time = clock()
  let running = reported(() =>
    render(bound(p.browsing, time), { url: 'https://x.invalid/', view })
  )
  await time.advance(CHECK)
  let { result, reports } = await running
  assertEquals(result.image, 'png-bytes')
  assertEquals(result.text, 'Meetings\nAgenda')
  assertEquals(result.fit, WIDE)
  assertStringIncludes(
    report(result.accessibility!),
    'the check was incomplete. Accessibility check while running axe-core',
  )
  assertEquals(reports, '[]')
  assertEquals(p.released, ['session'])
  assertEquals(time.pending(), 0)
})

// Chrome in a document sandboxed without `allow-scripts`: what DevTools
// evaluates answers, and what waits on a callback never does.
let sandboxed = (scripted: boolean) => {
  let blocked = "Blocked script execution in 'https://x.invalid/' because " +
    "the document's frame is sandboxed and the 'allow-scripts' permission is not set."
  let p = page({
    world: (expression) => {
      if (/axe\.run\(document|requestAnimationFrame/.test(expression)) {
        return new Promise(() => {})
      }
      if (expression.includes('getEntriesByType')) {
        return expression.includes('if (!(true ||') ? [] : new Promise(() => {})
      }
      return expression.includes("querySelector('script')")
        ? scripted
        : axe(expression)
    },
  })
  p.p.goto = () => {
    let request = {
      url: () => 'https://x.invalid/',
      isNavigationRequest: () => true,
      frame: () => p.p.mainFrame(),
    }
    let response = {
      url: request.url,
      status: () => 200,
      headers: () => ({
        'content-security-policy': "sandbox; script-src 'none'",
      }),
      request: () => request,
    }
    p.hear.get('request')?.(request)
    p.hear.get('response')?.(response)
    p.hear.get('console')?.(
      { type: () => 'error', text: () => blocked } satisfies Message,
    )
    p.hear.get('console')?.(
      { type: () => 'error', text: () => 'a font failed' } satisfies Message,
    )
    p.hear.get('domcontentloaded')?.(undefined)
    return Promise.resolve(response)
  }
  return { p, blocked }
}

for (let scripted of [false, true]) {
  test(`a document whose sandbox allows no scripts is read without waiting on any (its own scripts: ${scripted})`, async () => {
    let { p, blocked } = sandboxed(scripted)
    let time = clock()
    let { result, reports } = await reported(() =>
      render(bound(p.browsing, time), {
        url: 'https://x.invalid/',
        view,
        scroll: true,
      })
    )
    assertEquals(result.text, 'Meetings\nAgenda')
    assertEquals(result.fit, WIDE)
    assertEquals(result.errors, [])
    assertEquals(
      result.console.map((m) => m.text),
      [...scripted ? [blocked] : [], 'a font failed'],
    )
    assertEquals(
      report(result.accessibility),
      "Accessibility (WCAG 2.1 AA): the check was incomplete. The document's sandbox allows no scripts, which axe-core needs.",
    )
    assertEquals('scripted' in result || 'inert' in result, false)
    assertEquals(reports, '[]')
    assertEquals(time.pending(), 0)
  })
}

test('a slow WebGL preview distinguishes incomplete diagnostics from page errors', async () => {
  let p = page({
    webgl: 'load',
    world: (expression) =>
      expression.includes('PerformanceObserver')
        ? new Promise(() => {})
        : expression.includes('combobox')
        ? ['button#go']
        : axe(expression),
  })
  let time = clock()
  let running = reported(() =>
    render(bound(p.browsing, time), { url: 'https://x.invalid/', view })
  )
  await time.advance(DRAWN_READ)
  let { result, reports } = await running
  assertEquals(result.softwareGL, true)
  assertEquals(result.status, 200)
  assertEquals(result.image, 'png-bytes')
  assertEquals((result.accessibility as Audit).problems[0].rule, 'image-alt')
  assertEquals(result.text, 'Meetings\nAgenda')
  assertEquals(result.fit, WIDE)
  assertEquals(result.elements, ['button#go'])
  assertEquals(result.timings, undefined)
  assertEquals(result.errors.length, 1)
  assertStringIncludes(result.errors[0], 'page exception')
  assertEquals(
    result.diagnosticsIncomplete,
    "The browser's own read while reading page timings timed out after 10 seconds",
  )
  assertEquals(reports, '[]')
  assertEquals(time.pending(), 0)
})

test('a preview drawn on the CPU gives its page reads longer', async () => {
  let time = clock()
  let p = page({
    webgl: 'load',
    world: (expression) =>
      expression.includes('combobox')
        ? new Promise((done) =>
          time.after(READ + 1000, () => done(['button#go']))
        )
        : axe(expression),
  })
  let running = capture(
    p.browsing,
    { url: 'https://x.invalid/', view },
    undefined,
    time,
  )
  await time.advance(READ + 1000)
  let result = await running
  assertEquals([result.softwareGL, result.elements], [true, ['button#go']])
  assertEquals(time.pending(), 0)
  assert(DRAWN_READ > READ + 1000)
})

test("a preview drawn on the CPU stops the page's animation after its picture and before its check", async () => {
  let time = clock()
  let win = { requestAnimationFrame: (_: () => void) => 1 }
  let pictured = false
  // A loop keeps the function it started with, as `frameLoop` does.
  let kept = win.requestAnimationFrame
  let p = page({
    webgl: 'load',
    window: win,
    main: (expression) => {
      if (!expression.includes('yakStill')) return axe(expression)
      assert(pictured)
      return new Function('globalThis', `return ${expression}`)(win)
    },
    // The page's frames hold its thread for as long as it is given them.
    world: (expression) =>
      expression.includes('axe.run(document') && kept(() => {})
        ? new Promise(() => {})
        : axe(expression),
  })
  let { goto } = p.p
  p.p.goto = async (...args) => {
    let loaded = await goto(...args)
    kept = win.requestAnimationFrame
    return loaded
  }
  let { screenshot } = p.p
  p.p.screenshot = (...args) => (pictured = true, screenshot(...args))
  let result = await capture(
    p.browsing,
    { url: 'https://x.invalid/', view },
    undefined,
    time,
  )
  assertEquals(result.softwareGL, true)
  assertEquals(result.text, 'Meetings\nAgenda')
  assertEquals((result.accessibility as Audit).problems[0].rule, 'image-alt')
  assertEquals(time.pending(), 0)
})

for (let gone of [1, 2]) {
  test(`a browse whose page navigates under ${gone} of its reads files no fault`, async () => {
    let p = page()
    let cdp = await p.p.createCDPSession()
    let send = cdp.send
    let reads = 0
    cdp.send = (method, params) =>
      method == 'Runtime.evaluate' &&
        String(params?.expression).includes('innerText') && ++reads <= gone
        ? Promise.reject(protocol('Cannot find context with specified id'))
        : send(method, params)
    let faults: unknown[] = []
    let result = await capture(
      p.browsing,
      { url: 'https://checks.yaks.app/', view, audit: false },
      undefined,
      undefined,
      { report: (e) => faults.push(e) },
    )
    assertEquals(faults, [])
    assertEquals(reads, 2)
    assertEquals(result.image, 'png-bytes')
    assertEquals(result.text, gone == 1 ? 'Meetings\nAgenda' : '')
    assertEquals(
      result.errors.some((e) => e.includes('Cannot find context')),
      gone == 2,
    )
  })
}

test('a browse whose timing read stalls answers its text and tells only the caller', async () => {
  let p = page({
    world: (expression) =>
      expression.includes('PerformanceObserver')
        ? new Promise(() => {})
        : axe(expression),
  })
  let time = clock()
  let faults: unknown[] = []
  let running = capture(
    p.browsing,
    { url: 'https://checks.yaks.app/', view, audit: false },
    undefined,
    time,
    { report: (e) => faults.push(e) },
  )
  await time.advance(READ)
  let result = await running
  assertEquals(result.text, 'Meetings\nAgenda')
  assertStringIncludes(result.diagnosticsIncomplete!, 'reading page timings')
  assertEquals(result.errors.length, 1)
  assertStringIncludes(result.errors[0], 'page exception')
  assertEquals(faults, [])
  assertEquals(time.pending(), 0)
})

test('the preview audits the drawn page while its assets and frames are still pending', async () => {
  let time = clock()
  let p = page({
    world: (source) => {
      if (!source.includes('axe.run(document')) return axe(source)
      let engine = {
        run: (_: unknown, options: { preload?: boolean; iframes?: boolean }) =>
          options.preload === false && options.iframes === false
            ? Promise.resolve(axe(source))
            : new Promise(() => {}),
      }
      return new Function('axe', 'document', `return ${source}`)(engine, {})
    },
  })
  let running = capture(
    p.browsing,
    { url: 'https://x.invalid/', view },
    undefined,
    time,
  )
  await time.advance(CHECK)
  let result = await running
  assertEquals(result.image, 'png-bytes')
  assertEquals((result.accessibility as Audit).problems[0].rule, 'image-alt')
  assertEquals(result.text, 'Meetings\nAgenda')
  assertEquals(result.fit, WIDE)
  assertEquals(result.duration, 0)
})

test('a slow load leaves the check its own time', async () => {
  let time = clock()
  let after = <T>(ms: number, value: () => T | Promise<T>) =>
    new Promise<T>((done) => time.after(ms, () => done(value())))
  let p = page({
    world: (expression) =>
      expression.includes('axe.run(document')
        ? after(CHECK - 1000, () => axe(expression))
        : axe(expression),
  })
  let { goto } = p.p
  p.p.goto = (...args) => after(RENDER - 1000, () => goto(...args))
  let running = capture(
    p.browsing,
    { url: 'https://x.invalid/', view },
    undefined,
    time,
  )
  await time.advance(RENDER - 1000)
  await time.advance(CHECK - 1000)
  let result = await running
  assertEquals((result.accessibility as Audit).problems[0].rule, 'image-alt')
  assertEquals(result.duration, RENDER + CHECK - 2000)
})

test('a failed check is reported with the space and app it previewed', async () => {
  let p = page({
    world: () => {
      throw new RangeError('axe gave up')
    },
  })
  let { reports } = await reported(() =>
    render(bound(p.browsing), { url: 'https://x.invalid/', view }, undefined, {
      space: 'jeff',
      app: 'jolly-wedding',
    })
  )
  assertStringIncludes(reports, 'jolly-wedding')
})

test('a failed page load still returns the screenshot and its error', async () => {
  let p = page({ loading: new Error('net::ERR_NAME_NOT_RESOLVED') })
  let result = await capture(
    p.browsing,
    { url: 'https://private.invalid/', view },
  )
  assertEquals(result.image, 'png-bytes')
  assertEquals((result.accessibility as Audit).problems[0].rule, 'image-alt')
  assertEquals(result.status, 0)
  assertStringIncludes(result.errors[1], 'net::ERR_NAME_NOT_RESOLVED')
  assertEquals(p.closed(), true)
})

test('a screenshot failure closes its browser and the kernel charges its time', async () => {
  let p = page({ screenshot: new Error('browser unavailable') })
  let time = clock()
  let duration = 0
  p.browsing.release = async () => {
    await time.advance(200)
  }
  let browsing = {
    ...p.browsing,
    connect: async () => {
      await time.advance(100)
      return p.browser
    },
  }
  await assertRejects(
    () =>
      render(
        bound(browsing, time),
        { url: 'https://private.invalid/', view },
        (ms) => {
          duration = ms
          return Promise.resolve()
        },
      ),
    Error,
    'browser unavailable',
  )
  assertEquals(duration, 300)
  assertEquals(time.pending(), 0)
})

// A connect that fails `misses` times, then opens the page's browser.
let flaky = (misses: number) => {
  let p = page()
  let sessions: string[] = []
  let lifecycle: string[] = []
  let next = 0
  let browsing: Browsing = {
    ...p.browsing,
    acquire: () => {
      let id = `session ${next++}`
      lifecycle.push(`acquire ${id}`)
      return Promise.resolve(id)
    },
    connect: (session) => {
      sessions.push(session)
      return sessions.length > misses
        ? Promise.resolve(p.browser)
        : Promise.reject(
          new Error(
            `Unable to connect to existing session ${session}: Cannot read properties of null (reading 'accept')`,
          ),
        )
    },
    release: (id) => {
      lifecycle.push(`release ${id}`)
      return p.browsing.release(id)
    },
  }
  return { p, browsing, sessions, lifecycle }
}
// Each pause between connects, one turn of the clock apiece.
let paused = async (time: ReturnType<typeof clock>) => {
  for (let pause of [250, 500, 1000]) await time.advance(pause)
}

test('a session not ready yet is connected to again', async () => {
  let { p, browsing, sessions } = flaky(2)
  let time = clock()
  let rendering = capture(
    browsing,
    { url: 'https://x.invalid/', view },
    undefined,
    time,
  )
  await paused(time)
  assertEquals((await rendering).image, 'png-bytes')
  assertEquals(sessions, ['session 0', 'session 0', 'session 0'])
  assertEquals(p.closed(), true)
})

test('a browse visit replaces a session that never connects before taking its steps', async () => {
  let { p, browsing, sessions, lifecycle } = flaky(4)
  let time = clock()
  let rendering = reported(() =>
    seen(bound(browsing, time), {
      url: 'https://x.invalid/',
      view,
      audit: false,
      steps: [{ press: 'Enter' }],
    })
  )
  rendering.catch(() => {})
  await paused(time)
  let { result, reports } = await rendering
  assertEquals(result.image, 'png-bytes')
  assertEquals(p.log.filter((line) => line == 'press Enter'), ['press Enter'])
  assertEquals(sessions, [...Array(4).fill('session 0'), 'session 1'])
  assertEquals(lifecycle, [
    'acquire session 0',
    'release session 0',
    'acquire session 1',
    'release session 1',
  ])
  assertStringIncludes(
    reports,
    'Replacing a browser session that could not connect',
  )
  assertEquals(time.pending(), 0)
})

test('two sessions that never connect fail the preview and are both released', async () => {
  let { browsing, sessions, p } = flaky(Infinity)
  let time = clock()
  let rendering = capture(
    browsing,
    { url: 'https://x.invalid/', view },
    undefined,
    time,
  )
  let failed = assertRejects(
    () => rendering,
    Error,
    'Could not connect to a fresh browser session',
  )
  await paused(time)
  await paused(time)
  await failed
  assertEquals(sessions, [
    ...Array(4).fill('session 0'),
    ...Array(4).fill('session 1'),
  ])
  assertEquals(p.released, ['session 0', 'session 1'])
  assertEquals(time.pending(), 0)
})

test('an acquisition that answers after the timeout releases its session without connecting', async () => {
  let p = page()
  let time = clock()
  let held: Promise<void>[] = []
  let connects = 0
  let next = 0
  p.browsing.acquire = () => {
    let id = `late ${++next}`
    return new Promise((resolve) => time.after(OPEN + 100, () => resolve(id)))
  }
  p.browsing.connect = () => {
    connects++
    return Promise.resolve(p.browser)
  }
  let running = capture(
    p.browsing,
    { url: 'https://x.invalid/', view, audit: false },
    undefined,
    time,
    {
      hold: (work) => held.push(work),
    },
  )
  let failed = assertRejects(
    () => running,
    Error,
    'Acquiring a browser session timed out',
  )
  // The first allocation times out and a fresh one is asked for; that one
  // times out too, and both late sessions are released unconnected.
  await time.advance(OPEN)
  await time.advance(100)
  await time.advance(OPEN - 100)
  await failed
  await time.advance(100)
  await Promise.all(held)
  assertEquals([connects, p.released, time.pending()], [
    0,
    ['late 1', 'late 2'],
    0,
  ])
})

test('a browser visit whose first allocation times out opens a fresh session', async () => {
  let p = page()
  let time = clock()
  let held: Promise<void>[] = []
  let sessions = 0
  let connections: string[] = []
  p.browsing.acquire = () =>
    ++sessions == 1
      ? new Promise((done) => time.after(OPEN + 100, () => done('slow')))
      : Promise.resolve('fresh')
  p.browsing.connect = (id) => {
    connections.push(id)
    return Promise.resolve(p.browser)
  }
  let running = capture(
    p.browsing,
    { url: 'https://x.invalid/', view, audit: false },
    undefined,
    time,
    { hold: (work) => held.push(work) },
  )
  await time.advance(OPEN)
  await time.advance(100)
  let result = await running
  await Promise.all(held)
  assertEquals(result.image, 'png-bytes')
  assertEquals(connections, ['fresh'])
  assertEquals(p.released, ['fresh', 'slow'])
  assertEquals(time.pending(), 0)
})

test('a stalled connection releases by session ID even when release stalls', async () => {
  let p = page()
  let time = clock()
  let acquiring = 100
  let next = 0
  let connections: [string, AbortSignal][] = []
  let released: string[] = []
  let errors: string[] = []
  p.browsing.acquire = () => {
    let id = `session ${++next}`
    return next == 1
      ? new Promise((resolve) => time.after(acquiring, () => resolve(id)))
      : Promise.resolve(id)
  }
  p.browsing.connect = (id, stop) => {
    connections.push([id, stop])
    return new Promise(() => {})
  }
  p.browsing.release = (id) => {
    released.push(id)
    return id == 'session 1' ? new Promise(() => {}) : Promise.resolve()
  }
  let failure: unknown
  void capture(
    p.browsing,
    { url: 'https://x.invalid/', view, audit: false },
    undefined,
    time,
    {
      report: (error) => errors.push((error as Error).message),
    },
  ).catch((error) => {
    failure = error
  })
  await time.advance(acquiring)
  await time.advance(CONNECT)
  await time.advance(RELEASE)
  await time.advance(OPEN - acquiring - CONNECT - RELEASE)
  // Neither session opened, so the visit tries once more on fresh ones.
  await time.advance(CONNECT)
  await time.advance(CONNECT)
  await time.advance(0)
  assertEquals(connections.map(([id, stop]) => [id, stop.aborted]), [
    ['session 1', true],
    ['session 2', true],
    ['session 3', true],
    ['session 4', true],
  ])
  assertEquals(released, [
    'session 1',
    'session 2',
    'session 3',
    'session 4',
  ])
  assertInstanceOf(failure, BrowserTimeout)
  assertStringIncludes(
    failure.message,
    'Connecting to the browser session timed out',
  )
  assertEquals(errors.length, 1)
  assertStringIncludes(errors[0], 'Releasing the browser session timed out')
  assertEquals(time.pending(), 0)
})

test('a preview retries on a fresh session when acquisition consumed the first connection budget', async () => {
  let p = page()
  let time = clock()
  let sessions = 0
  let connections: string[] = []
  p.browsing.acquire = () =>
    ++sessions == 1
      ? new Promise((done) => time.after(OPEN - 1_200, () => done('slow')))
      : Promise.resolve('fresh')
  p.browsing.connect = (id) => {
    connections.push(id)
    return id == 'slow' ? new Promise(() => {}) : Promise.resolve(p.browser)
  }
  let running = reported(() =>
    render(bound(p.browsing, time), { url: 'https://x.invalid/', view })
  )
  await time.advance(OPEN - 1_200)
  await time.advance(1_200)
  let { result, reports } = await running
  assertEquals(result.image, 'png-bytes')
  assertEquals(connections, ['slow', 'fresh'])
  assertEquals(p.released, connections)
  assertEquals(reports, '[]')
  assertEquals(time.pending(), 0)
})

test('a lost screenshot session is released and the read-only visit starts on a fresh one', async () => {
  let first = page({
    screenshot: Object.assign(
      new Error(
        'Protocol error (Page.bringToFront): Session closed. Most likely the page has been closed.',
      ),
      { originalMessage: '' },
    ),
  })
  let second = page()
  let next = 0
  let released: string[] = []
  let faults: string[] = []
  let browsing: Browsing = {
    ...first.browsing,
    acquire: () => Promise.resolve(String(++next)),
    connect: (id) =>
      Promise.resolve(id == '1' ? first.browser : second.browser),
    release: (id) => {
      released.push(id)
      return Promise.resolve()
    },
  }
  let result = await capture(
    browsing,
    { url: 'https://x.invalid/', view },
    undefined,
    clock(),
    {
      report: (error) => faults.push((error as Error).message),
    },
  )
  assertEquals(result.image, 'png-bytes')
  assertEquals(released, ['1', '2'])
  assertEquals(faults, [
    'The browser session closed while taking the final screenshot',
  ])

  next = 0
  released.length = 0
  await assertRejects(
    () =>
      capture(
        browsing,
        { url: 'https://x.invalid/', view, steps: [{ press: 'Enter' }] },
      ),
    Error,
    'The browser session closed while taking the final screenshot',
  )
  assertEquals(released, ['1'])
  assertEquals(first.log.filter((line) => line == 'press Enter'), [
    'press Enter',
  ])
})

test('a browse session stays alive through 35 seconds of planned waits', async () => {
  let p = page({
    main: (expression) =>
      expression == 'document.title' ? 'Connections' : axe(expression),
  })
  let time = clock()
  let idle = 0
  let expires = 0
  let opened = 0
  let attached: number[] = []
  p.browsing.acquire = (_, keepAlive) => {
    opened++
    // The old browser Worker acquired sessions with a 30-second idle limit.
    idle = keepAlive ?? 30_000
    expires = time.now() + idle
    return Promise.resolve('session')
  }
  let session = await p.p.createCDPSession()
  p.p.createCDPSession = () => {
    if (time.now() >= expires) {
      return Promise.reject(
        new Error(
          'Protocol error (Target.attachToTarget): No target with given id found',
        ),
      )
    }
    attached.push(time.now())
    expires = time.now() + idle
    return Promise.resolve(session)
  }
  let visit = capture(
    p.browsing,
    {
      url: 'https://x.invalid/',
      view,
      audit: false,
      steps: [
        { eval: 'document.title' },
        ...Array.from({ length: 5 }, () => ({ wait: 7_000 })),
        { open: '/connections' },
        { wait: 1_500 },
        { eval: 'document.title' },
      ],
    },
    undefined,
    time,
  )
  visit.catch(() => {})
  // Let each wait schedule the next before advancing the clock again.
  for (let i = 0; i < 5; i++) await time.advance(7_000)
  await time.advance(1_500)
  let result = await visit
  assertEquals(result.evaluated, ['"Connections"', '"Connections"'])
  assertEquals(result.image, 'png-bytes')
  assertEquals(result.duration, 36_500)
  // Both evals and the final diagnostics.
  assertEquals(attached, [0, 36_500, 36_500])
  assertEquals(opened, 1)
  assertEquals(p.released, ['session'])
  assertEquals(time.pending(), 0)
})

test('a long visit stops at its deadline without taking the remaining steps', async () => {
  let p = page()
  let time = clock()
  let running = capture(
    p.browsing,
    {
      url: 'https://x.invalid/',
      view,
      steps: [{ wait: 2 * MOST }, { press: 'Enter' }],
    },
    undefined,
    time,
  )
  let failed = assertRejects(
    () => running,
    Error,
    `Step 1 asks to wait ${2 * MOST} ms`,
  )
  await failed
  assertEquals(p.log.filter((line) => line == 'press Enter'), [])
  assertEquals(p.released, ['session'])
  assertEquals(time.pending(), 0)
})

test('a named screenshot that stalls reports the failed operation', async () => {
  let p = page()
  let time = clock()
  p.p.screenshot = () => new Promise(() => {})
  let running = capture(
    p.browsing,
    {
      url: 'https://x.invalid/',
      view,
      steps: [{ shot: 'opened' }],
      audit: false,
    },
    undefined,
    time,
  )
  let failed = assertRejects(
    () => running,
    Error,
    'taking step 1 (taking a screenshot) timed out',
  )
  await time.advance(BROWSE_MOST)
  await failed
  assertEquals(p.released, ['session'])
})

for (let audit of [false, undefined]) {
  test(`a planned wait after a slow load leaves time for the screenshot (audit ${audit})`, async () => {
    let p = page()
    let time = clock()
    let waiting = Promise.withResolvers<void>()
    let clockForVisit = {
      ...time,
      after: (ms: number, run: () => void) => {
        let cancel = time.after(ms, run)
        if (ms == 12_000) waiting.resolve()
        return cancel
      },
    }
    p.p.goto = async () => {
      await time.advance(9_000)
      return { status: () => 200 }
    }
    let visit = capture(
      p.browsing,
      {
        url: 'https://x.invalid/',
        view,
        steps: [{ wait: 12_000 }, { shot: 'after' }],
        audit,
      },
      undefined,
      clockForVisit,
    )
    await Promise.race([waiting.promise, visit])
    await time.advance(12_000)
    let result = await visit
    assertEquals(result.shots, [{ name: 'after', image: 'png-bytes' }])
    assertEquals(
      result.browserTiming?.waited,
      audit === false ? undefined : 12_000,
    )
    assertEquals(p.released, ['session'])
  })
}

for (
  let [selector, finding] of [
    [
      '[data-not-now]',
      'matched 1 hidden element(s): input[data-not-now] (no layout box). Show one',
    ],
    ['button[data-reveal]', 'The page had no elements with [data-reveal].'],
    [
      '.section-top .button-row button:nth-of-type(2)',
      'No element matched the selector.',
    ],
    [
      'button::-p-text(Study this pack)',
      'No visible element matched this Puppeteer selector within the wait. ' +
      'Compare its text with the visible controls and page text below',
    ],
    ['button > > nothing', 'The selector is not valid CSS: '],
    [
      '[data-pack-id="missing"]',
      'The page had 1 element(s) with [data-pack-id].',
    ],
  ]
) {
  test(`a visit deadline reports what the page had when waiting for ${selector}`, async () => {
    let study = selector.includes('::-p-text')
    let { document } = parseHTML(
      '<html><head><title>Card box</title></head><body class="loading">' +
        '<nav aria-label="Packs"></nav><main><h1>Still loading</h1>' +
        '<div role="alert">Could not load cards</div>' +
        '<button class="retry" data-retry>Refresh</button>' +
        (study
          ? Array.from({ length: 20 }, (_, i) => `<button>Pack ${i}</button>`)
            .join('') +
            '<button id="mobile-packs">Study due cards</button>'
          : '') +
        '<input data-not-now><div data-pack-id="retained">Study pack</div></main></body></html>',
    )
    for (let el of document.querySelectorAll('h1, button, div, nav, main')) {
      el.getClientRects = () => [{}] as unknown as DOMRectList
    }
    document.querySelector('input')!.getClientRects = () =>
      [] as unknown as DOMRectList
    let p = page({
      world: (expression) =>
        new Function(
          'document',
          'CSS',
          'getComputedStyle',
          'location',
          'return ' + expression,
        )(
          document,
          { escape: (value: string) => value },
          () => ({ visibility: 'visible' }),
          { pathname: '/card-box/~preview-secret/' },
        ),
    })
    let steps: Step[] = [
      ...Array.from({ length: 6 }, () => ({ shot: 'before' })),
      { tap: selector },
      { press: 'Enter' },
      { into: '#private', type: 'private input' },
    ]
    let time = clock()
    let waiting: AbortSignal | undefined
    // The page's setup uses all but the last second of the visit's own time.
    p.p.setViewport = () =>
      time.advance(allowed({ audit: false, steps }) - 1_000)
    p.p.waitForSelector = (_, options) => {
      waiting = options.signal
      return time.advance(options.timeout).then(() => null)
    }
    let response = await answer(p.browsing, time)(
      new Request('https://x.invalid/', {
        method: 'POST',
        body: JSON.stringify({
          url: 'https://x.invalid/',
          view,
          audit: false,
          steps,
        }),
      }),
    )
    assertEquals(response.status, 400)
    let body = await response.json()
    assertEquals(body.refusal, 'browser_wait_expired')
    assertEquals(
      body.refusalSummary,
      `Step 7 waited 1 s for a visible element matching ${
        JSON.stringify(selector)
      }.`,
    )
    assertStringIncludes(body.failed, 'Page title: Card box')
    assertStringIncludes(
      body.failed,
      'Visible landmarks: nav — Packs; main — Still loading',
    )
    assertStringIncludes(body.failed, 'Visible alerts: Could not load cards')
    assertStringIncludes(body.failed, 'page exception')
    assertStringIncludes(body.failed, 'Error: page exception\n    at ')
    if (study) {
      assertStringIncludes(
        body.failed,
        'button#mobile-packs — "Study due cards"',
      )
    } else {
      assertStringIncludes(body.failed, 'button.retry[data-retry] — "Refresh"')
    }
    assertStringIncludes(body.failed, finding)
    if (selector == '[data-not-now]') {
      assertEquals(body.failed.includes('The page had no IDs.'), false)
    } else if (!study) {
      assertStringIncludes(body.failed, 'The page had no IDs.')
    }
    assertStringIncludes(body.failed, 'Page path: /card-box/~<preview>/')
    assertEquals(body.failed.includes('preview-secret'), false)
    if (selector.includes('data-pack-id')) {
      assertEquals(body.failed.includes('retained'), false)
    }
    assertStringIncludes(body.failed, 'Check steps[6]')
    assertStringIncludes(body.failed, 'Step 8 (press) was not run.')
    assertStringIncludes(body.failed, 'Step 9 (type) was not run.')
    assertEquals(body.failed.includes('private input'), false)
    assertEquals(body.refusalSummary.includes('Still loading'), false)
    assertEquals(body.faults, undefined)
    assertEquals(p.log.includes('press Enter'), false)
    assertEquals(p.released, ['session'])
    assertEquals(waiting?.aborted, true)
  })
}

// A step that waits out its element is the caller's wait, and the preview it
// ends says where its time went all the same (T-5232).
test('a refused preview says where its time went, a step waiting out its element among its waits', async () => {
  let p = page()
  let time = clock()
  p.p.goto = () => time.advance(700).then(() => ({ status: () => 200 }))
  p.p.waitForSelector = (_, { timeout }) =>
    time.advance(timeout).then(() => null)
  let timing: BrowserTiming | undefined
  await assertRejects(
    () =>
      render(
        bound(p.browsing, time),
        { url: 'https://x.invalid/', view, steps: [{ tap: '#gone' }] },
        undefined,
        undefined,
        (t) => timing = t,
      ),
    Error,
    'Step 1 waited 5 s',
  )
  assertEquals(timing, {
    opening: 0,
    page: 700 + FIND,
    diagnostics: 0,
    waited: FIND,
  })
})

test('a preview blocked on app data names the failed request in the selector refusal', async () => {
  let p = page({
    world: () => ({
      path: '/',
      lines: ['Page title: Archive'],
      controls: [],
      text: 'Opening the archive…',
    }),
  })
  let goto = p.p.goto
  p.p.goto = async (...args) => {
    let response = await goto(...args)
    p.hear.get('response')?.({
      url: () => 'https://x.invalid/site/~private/api/query?q=private',
      status: () => 503,
    })
    return response
  }
  p.p.waitForSelector = () => Promise.resolve(null)
  let failed = await assertRejects(
    () =>
      render(bound(p.browsing), {
        url: 'https://x.invalid/site/~private/',
        view,
        steps: [{ tap: '#map' }],
      }),
    Error,
    'Step 1 waited',
  )
  assertStringIncludes(failed.message, 'Opening the archive…')
  assertStringIncludes(
    failed.message,
    'HTTP 503 for /site/~<preview>/api/query',
  )
  assertEquals(failed.message.includes('~private'), false)
  assertEquals(failed.message.includes('q=private'), false)
})

test('a preview of an HTTP error captures it without attempting clicks', async () => {
  let p = page()
  p.p.goto = () => Promise.resolve({ status: () => 503 })
  let result = await capture(p.browsing, {
    url: 'https://x.invalid/',
    view,
    steps: [{ tap: '#map' }],
  })
  assertEquals(result.status, 503)
  assertEquals(result.image, 'png-bytes')
  assertStringIncludes(
    result.errors.join('\n'),
    'HTTP 503. Browser steps did not run.',
  )
  assertEquals(p.log.some((line) => line.includes('#map')), false)
})

// A deploy between the draft's build and the browser's request leaves the link
// building again, and it answers with its holding page meanwhile.
let holding = (answers: (time: number) => boolean) => {
  let p = page()
  let time = clock()
  let loads = 0
  let load = (ready: boolean) => {
    let request = {
      url: () => 'https://x.invalid/site/~private/',
      isNavigationRequest: () => true,
      frame: () => p.p.mainFrame(),
      respond: () => Promise.resolve(),
      continue: () => Promise.resolve(),
    }
    p.hear.get('request')?.(request)
    p.hear.get('response')?.({
      url: request.url,
      request: () => request,
      status: () => ready ? 200 : 202,
      headers: () => ready ? {} : { 'retry-after': '2' },
    })
    p.hear.get('domcontentloaded')?.(undefined)
  }
  p.p.goto = async (_, { timeout }) => {
    loads++
    // The link holds each ask for 10 s of the build before it answers.
    await time.advance(Math.min(timeout, 10_200))
    if (timeout < 10_200) {
      throw new Error(`Navigation timeout of ${timeout} ms exceeded`)
    }
    let ready = answers(loads)
    load(ready)
    return { status: () => ready ? 200 : 202 }
  }
  // The wait between visits passes as soon as it is asked for.
  let passing = {
    ...time,
    after: (ms: number, run: () => void) => {
      let cancel = time.after(ms, run)
      if (ms == 2_000) queueMicrotask(() => void time.advance(ms))
      return cancel
    },
  }
  return { p, loads: () => loads, load, time: passing }
}

let drafted = {
  url: 'https://x.invalid/site/~private/',
  view,
  repeatable: true,
}

test('a preview of a draft still being built loads it again and takes its steps on the page', async () => {
  let { p, loads, time } = holding((load) => load > 1)
  let result = await render(bound(p.browsing, time), {
    ...drafted,
    steps: [{ tap: '#map' }],
  })
  assertEquals([result.status, loads()], [200, 2])
  assertEquals(result.errors, [])
  assertEquals(p.log.filter((line) => line == 'find #map').length, 1)
  assertEquals(p.released, ['session', 'session'])
})

test('a preview whose open page reloads into the holding page starts again', async () => {
  // Met at the picture, and once the picture is taken, while the page is read.
  for (let late of [false, true]) {
    let { p, loads, time, load } = holding(() => true)
    let shoot = p.p.screenshot
    p.p.screenshot = async (...args) => {
      let image = await shoot(...args)
      if (late && loads() == 1) {
        load(false)
        // The holding page refreshes into the app before the visit ends.
        load(true)
      }
      return image
    }
    let find = p.p.waitForSelector
    p.p.waitForSelector = (...args) => {
      if (!late && loads() == 1) load(false)
      return find(...args)
    }
    let result = await render(bound(p.browsing, time), {
      ...drafted,
      steps: [{ tap: '#map' }],
    })
    assertEquals([result.status, loads()], [200, 2])
    assertEquals(p.released, ['session', 'session'])
  }
})

test('a preview of a draft that is never built is refused, with no picture and no step taken', async () => {
  let { p, loads, time } = holding(() => false)
  await assertRejects(
    () =>
      render(bound(p.browsing, time), { ...drafted, steps: [{ tap: '#map' }] }),
    Error,
    'The draft was still being built',
  )
  assertEquals(loads(), 3)
  assertEquals(p.log.some((line) => line.includes('#map')), false)
})

test('the kernel bounds even a browser binding that never replies', async () => {
  let time = clock()
  let signal: AbortSignal | undefined
  let charged = 0
  let BROWSER = {
    fetch: (req: Request): Promise<Response> => {
      signal = req.signal
      return new Promise(() => {})
    },
  }
  let reply = browseReply({ view })
  let running = seen({ BROWSER, CLOCK: time }, {
    url: 'https://x.invalid/',
    view,
    audit: false,
  }, (ms) => {
    charged = ms
    return Promise.resolve()
  })
  let failed = assertRejects(
    () => running,
    Error,
    'Waiting for the browser service to answer timed out',
  )
  await time.advance(reply)
  await failed
  assertEquals([signal?.aborted, charged, time.pending()], [
    true,
    reply,
    0,
  ])
})

test('a yak-browser that cannot say is charged the time the kernel waited', async () => {
  let time = clock()
  let duration = 0
  let BROWSER = {
    fetch: async () => {
      await time.advance(700)
      return new Response('worker exceeded its CPU', { status: 503 })
    },
  }
  await assertRejects(
    () =>
      render(
        { BROWSER, CLOCK: time },
        { url: 'https://x.invalid/', view },
        (ms) => {
          duration = ms
          return Promise.resolve()
        },
      ),
    Error,
    'yak-browser 503',
  )
  assertEquals(duration, 700)
})

test('draft diagnostics are bounded while collecting messages during load', async () => {
  let p = page()
  p.p.goto = () => {
    for (let n = 0; n < 150; n++) {
      p.hear.get('console')?.({
        type: () => 'log',
        text: () => 'x'.repeat(3000),
      })
      p.hear.get('pageerror')?.('x'.repeat(3000))
    }
    return Promise.resolve({ status: () => 200 })
  }
  let result = await capture(
    p.browsing,
    { url: 'https://private.invalid/', view },
  )
  assertEquals(result.console.length, 100)
  assertEquals(result.console[0].text.length, 2000)
  assertEquals(result.errors.length, 100)
  assertEquals(result.errors[0].length, 2000)
})

test('a stalled screenshot releases its browser and accounts for elapsed time', async () => {
  let p = page()
  let time = clock()
  let used = 0
  p.p.screenshot = () => new Promise(() => {})
  let running = capture(
    p.browsing,
    { url: 'https://private.invalid/', view },
    (ms) => {
      used = ms
      return Promise.resolve()
    },
    time,
  )
  let failed = assertRejects(
    () => running,
    Error,
    'taking the final screenshot timed out',
  )
  await time.advance(15_000)
  await failed
  assertEquals(p.closed(), true)
  assertEquals(used, 15_000)
  assertEquals(time.pending(), 0)
})
