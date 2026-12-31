// The page reporter (page.js) as a page runs it: a fresh copy is run as a
// classic script over a stand-in window, a resource error is fired at its
// capture listener or a fetch is made through its wrapper, and what it asked
// the server and what it sent to the report door are read.
import { clock, equal, test } from '@yaks/testing'
import { broken, thrown } from './report.ts'
import { mint } from '@yaks/graph'
import { parseHTML } from 'linkedom'

let at = 'https://ada.yaks.app/cookbook/'
let file = `${at}api/assets/80230632-aacf-41d8-8e97-f2477f05e38c/styles.css?v=5`
// Named beside this file, so a change to the reporter runs these again.
let code = await Deno.readTextFile(new URL('./page.js', import.meta.url))
// The globals a page gives it. The script is compiled once, as the file
// loads; each page runs a fresh copy, closures and all.
let globals = [
  'document',
  'location',
  'navigator',
  'self',
  'globalThis',
  'fetch',
  'addEventListener',
  'removeEventListener',
  'setTimeout',
  'clearTimeout',
  'performance',
  'Date',
  'Array',
] as const
let reporter = new Function(...globals, code)

type El = { tagName: string; href?: string; src?: string; type?: string }

// A page whose server answers each address with the status `files` gives it,
// or with a 200 carrying the text it gives, and drops the connection for any
// other.
type Script = { src: string; type?: string; crossOrigin?: string }

type Files = Record<string, number | string | Promise<Response>>

// A page with markup of its own: its root, and the change the test hands
// every MutationObserver the reporter made (`changed`).
type Change = { type?: string; target: Node | null; addedNodes?: Node[] }
type Dom = { root: Element; changed?: (records: Change[]) => void }

let page = (
  files: Files,
  scripts: Script[] = [],
  builtins: { Array: unknown } = { Array },
  dom?: Dom,
  yakTrail?: string,
) => {
  let asked: string[] = []
  let sent: Blob[] = []
  let heard = new Map<string, (e: unknown) => unknown>()
  let shown: { textContent: string }[] = []
  let time = clock()
  // The wall clock runs with the page's own, and on alone while the computer
  // sleeps (`sleep`), as a laptop's does with its lid shut.
  let asleep = 0
  let wall = () => 1_764_000_000_000 + time.now() + asleep
  let sleep = (ms: number) => void (asleep += ms)
  let server = (input: string | Request, init?: RequestInit) => {
    let url = typeof input == 'string' ? input : input.url
    if (url.endsWith('/api/report')) {
      sent.push(init?.body as Blob)
      return Promise.resolve(new Response(null, { status: 204 }))
    }
    asked.push(url)
    // A page that stopped waiting hears why: fetch rejects with the reason.
    let signal = init?.signal ??
      (typeof input == 'string' ? null : input.signal)
    if (signal?.aborted) return Promise.reject(signal.reason)
    let got = files[url]
    if (got == null) return Promise.reject(new TypeError('Load failed'))
    if (typeof got == 'object') return got
    return Promise.resolve(
      typeof got == 'string'
        ? new Response(got)
        : new Response('body', { status: got }),
    )
  }
  // The window the script runs in: `fetch` is whatever the window holds by
  // then, as a page's own global is.
  let win: {
    origin: string
    fetch: typeof server
    console: { error: (...args: unknown[]) => void }
    MutationObserver?: unknown
  } = {
    origin: new URL(at).origin,
    fetch: server,
    console: { error: () => {} },
    ...dom
      ? {
        MutationObserver: class {
          constructor(on: (records: unknown[]) => void) {
            let before = dom!.changed
            dom!.changed = (records) => {
              before?.(records)
              on(records.map((r) => ({
                addedNodes: [],
                removedNodes: [],
                ...r,
              })))
            }
          }
          observe() {}
        },
      }
      : {},
  }
  let scope = {
    document: {
      currentScript: {
        dataset: { yakAt: '/cookbook/', yakVersion: '5', yakTrail },
      },
      baseURI: at,
      scripts,
      documentElement: dom?.root,
      addEventListener() {},
      readyState: 'complete',
      body: {
        innerText: 'A cookbook with plenty on the page. '.repeat(4),
        append: (el: { textContent: string }) => shown.push(el),
      },
      createElement: () => ({
        style: {},
        textContent: '',
        setAttribute() {},
        remove() {
          shown.splice(shown.indexOf(this), 1)
        },
      }),
    },
    location: new URL(at),
    navigator: { userAgent: 'Test Browser/1.0' },
    self: win,
    globalThis: win,
    fetch: (url: string, init?: RequestInit) => win.fetch(url, init),
    addEventListener: (type: string, on: (e: unknown) => unknown) =>
      heard.set(type, on),
    removeEventListener: () => {},
    // The page's timers run on a clock of its own, which these cases never
    // advance: the soft state's wait is left undrawn.
    setTimeout: (f: () => void, ms = 0) => time.after(ms, f),
    clearTimeout: (cancel?: () => void) => cancel?.(),
    performance: { now: time.now },
    Date: class extends Date {
      static override now = wall
    },
    ...builtins,
  }
  reporter(...globals.map((name) => scope[name]))
  let bodies = () =>
    Promise.all(sent.map(async (b) => JSON.parse(await b.text())))
  let said = async () => (await bodies()).map((b) => b.message)
  let lines = () => shown.map((el) => el.textContent)
  return { win, heard, asked, said, bodies, lines, time, sleep }
}

// Fire `el`'s failed load. The listener answers with its handling, settled
// once the miss is filed or let go.
let load = async (el: El, files: Files) => {
  let p = page(files)
  await p.heard.get('error')!({ target: el })
  return { asked: p.asked, said: await p.said() }
}

// The page fetches `url` and asks nothing more for ten seconds: what its
// caller heard, and what was filed.
let call = async (
  url: string,
  files: Files,
  signal?: AbortSignal,
) => {
  let p = page(files)
  let heard = await p.win.fetch(url, { signal })
    .then((r) => r.status, (e) => e?.message ?? e)
  await p.time.advance(10_000)
  return { heard, said: await p.said() }
}

// A script throws, and the browser places it at `filename`, line `lineno`.
let threw = async (filename: string, lineno: number) => {
  let p = page({})
  let error = new ReferenceError("Can't find variable: __firefox__")
  await p.heard.get('error')!({ target: p.win, error, filename, lineno })
  return await p.said()
}

test("a browser's own script failing on the page's first line is not filed", async () =>
  equal(await threw(`${at}#top`, 1), []))

test("the page's own script failing past its first line is filed", async () =>
  equal(await threw(at, 300), ["Can't find variable: __firefox__"]))

test("a script file of the page's failing on its first line is filed", async () =>
  equal(await threw(`${at}app.js`, 1), ["Can't find variable: __firefox__"]))

test('a reported error includes the cause the page observed', async () => {
  let p = page({})
  let error = new Error('Socket did not recover', {
    cause: 'Handshake closed with code 1006',
  })
  await p.heard.get('error')!({
    target: p.win,
    error,
    filename: at,
    lineno: 25,
  })
  equal((await p.bodies()).map((body) => [body.message, body.cause]), [
    ['Socket did not recover', 'Handshake closed with code 1006'],
  ])
})

test('a browser older than pages support files nothing', async () => {
  // Chrome before 110 and Safari before 16 have no Array's toSorted.
  let p = page({}, [], { Array: { prototype: {} } })
  let error = new TypeError('Object.hasOwn is not a function')
  await p.heard.get('error')!({ target: p.win, error, filename: at, lineno: 9 })
  equal(await p.said(), [])
})

test('a failure the browser raises with no error is filed by its message', async () => {
  let p = page({})
  let message = 'ResizeObserver loop completed with undelivered notifications.'
  p.heard.get('error')!({ target: p.win, error: null, message, filename: at })
  equal(await p.said(), [message])
})

test('a ResizeObserver loop is filed with the window and the sizes told around it', async () => {
  let p = page({})
  let message = 'ResizeObserver loop completed with undelivered notifications.'
  let { document } = parseHTML(
    '<form id="ask" class="Talk_Box Form"></form><section class="Pane"></section>',
  )
  let tell = (at: string, height: number, run: () => void) => ({
    at: p.time.now(),
    run,
    entries: [{
      target: document.querySelector(at),
      contentRect: { width: 300, height },
    }],
  })
  let told = [tell('form', 76, () => {})]
  Object.assign(p.win, {
    innerWidth: 390,
    innerHeight: 844,
    [Symbol.for('yaks.resizes')]: told,
  })
  await p.time.advance(2000)
  told.push(tell('form', 140, function lift() {}))
  p.heard.get('error')!({ target: p.win, error: null, message, filename: at })
  await p.time.advance(16)
  told.push(tell('section', 416, function hold() {}))
  await p.time.advance(1000)
  let [body] = await p.bodies()
  equal([body.message, body.cause], [
    message,
    'Window 390x844\nSizes told, in ms from the notice:\n' +
    '0 form#ask.Talk_Box.Form 300x140 to function lift() {}\n' +
    '16 section.Pane 300x416 to function hold() {}',
  ])
})

test('an error logged to the console is filed with what it was wrapped around', async () => {
  let p = page({})
  let error = new Error('Dropped: wss://box.test/ws closed (1006)', {
    cause: 'it has not reopened: 7 attempts',
  })
  p.win.console.error(`live client — ${error.message}`, error)
  equal((await p.bodies()).map((b) => [b.message, b.cause]), [[
    'live client — Dropped: wss://box.test/ws closed (1006)',
    'it has not reopened: 7 attempts',
  ]])
})

test('a page can file a caught refusal it surfaces with write tags', async () => {
  let p = page({})
  let report = Reflect.get(p.win, Symbol.for('yaks.report-caught'))
  let tags = { write: 'outbox:one', refusal: 'Refused' }
  report(Error('The answer was refused'), 'web sync', tags)
  let [hit] = broken(JSON.stringify(await p.bodies()))
  let [error, context] = thrown(hit, { user_id: 'ada' })
  equal([error.message, context.mechanism, context.tags], [
    'web sync: The answer was refused',
    'catch',
    {
      'page.place': 'web sync',
      'page.write': tags.write,
      'page.refusal': tags.refusal,
      entrypoint: 'browser report',
      request: 'page /cookbook/',
      user_id: 'ada',
    },
  ])
})

// A script from another origin throws, and the browser hides all but this.
let muted = async (scripts: Script[]) => {
  let p = page({}, scripts)
  let message = 'Script error.'
  p.heard.get('error')!({ target: p.win, error: null, message, lineno: 0 })
  return (await p.bodies()).map((b) => [b.message, b.stack])
}

test('a muted script error keeps its browser and script loading modes', async () => {
  let scripts = [
    { src: `${at}main.js`, type: 'module' },
    { src: 'https://cdn.test/lib.js', crossOrigin: 'anonymous' },
    { src: 'https://ads.test/tag.js' },
    { src: '' },
  ]
  equal(await muted(scripts), [[
    'Script error.',
    `    at ${at}\n    at https://cdn.test/lib.js\n` +
    '    at https://ads.test/tag.js\n' +
    'Browser: Test Browser/1.0\n' +
    `Scripts: [{"src":"${at}main.js","type":"module","crossOrigin":""},` +
    '{"src":"https://cdn.test/lib.js","type":"classic","crossOrigin":"anonymous"},' +
    '{"src":"https://ads.test/tag.js","type":"classic","crossOrigin":""},' +
    '{"src":"","type":"classic","crossOrigin":""}]',
  ]])
})

test('a muted script error on a page that loaded none from elsewhere is not filed', async () =>
  equal(
    await muted([
      { src: `${at}main.js`, type: 'module' },
      { src: '' },
      { src: 'https://yaks.test/_yak/report.1.js', crossOrigin: 'anonymous' },
    ]),
    [],
  ))

let link = { tagName: 'LINK', href: file }

test('a stylesheet whose file answers was dropped, not missing', async () =>
  equal(await load(link, { [file]: 200 }), { asked: [file], said: [] }))

test("a script another origin refuses is not the page's to report", async () => {
  let src = 'https://static.cloudflareinsights.com/beacon.min.js/v1'
  equal(await load({ tagName: 'SCRIPT', src }, { [src]: 404 }), {
    asked: [],
    said: [],
  })
})

test('a stylesheet the server refuses is reported', async () =>
  equal(await load(link, { [file]: 404 }), {
    asked: [file],
    said: [`failed to load link ${file}`],
  }))

test('a resource failure already filed by the server is reported once', async () => {
  let src = `${at}api/blob/${'a'.repeat(64)}`
  let response = new Response(null, {
    status: 404,
    headers: { 'x-yak-filed': '1' },
  })
  equal(
    await load({ tagName: 'IMG', src }, {
      [src]: Promise.resolve(response),
    }),
    { asked: [src], said: [] },
  )
})

test('a miss that cannot be asked about is not reported', async () =>
  equal(await load(link, {}), { asked: [file], said: [] }))

let entry = file.replace('styles.css', 'app.js')
let dep = (name: string) => file.replace('styles.css?v=5', name)
let module = (files: Files) =>
  load({ tagName: 'SCRIPT', type: 'module', src: entry }, files)
let source = `import { hl } from './hl.js'
import './repl.js'
export * from "../x/more.js"
import { marked } from 'marked'
let s = 'not an import'`

let more = `${at}api/assets/x/more.js`

test('a module whose graph answers was stopped, not missing', async () =>
  equal(
    await module({
      [entry]: source,
      [dep('hl.js')]: 200,
      [dep('repl.js')]: "import './hl.js'",
      [more]: 200,
    }),
    { asked: [entry, dep('hl.js'), dep('repl.js'), more], said: [] },
  ))

test('a module is reported, naming its entry, when an import is refused', async () => {
  let p = page({ [entry]: source, [dep('hl.js')]: 404 })
  await p.heard.get('error')!({
    target: { tagName: 'SCRIPT', type: 'module', src: entry },
  })
  equal(
    (await p.bodies()).map(({ message, url }) => ({ message, url })),
    [{ message: `failed to load script ${entry}`, url: dep('hl.js') }],
  )
})

test('a module importing what no browser loads is reported, naming the import', async () => {
  let p = page({
    [entry]: `import'./repl.js';import"node:fs"`,
    [dep('repl.js')]: 'import{x}from"node:module"',
  })
  await p.heard.get('error')!({
    target: { tagName: 'SCRIPT', type: 'module', src: entry },
  })
  equal(
    (await p.bodies()).map(({ message, url }) => ({ message, url })),
    [{ message: `failed to load script ${entry}`, url: 'node:module' }],
  )
})

test('a module whose entry is refused is reported', async () =>
  equal(await module({ [entry]: 404 }), {
    asked: [entry],
    said: [`failed to load script ${entry}`],
  }))

test('a refused file is reported with the answer that refused it', async () => {
  let refused = () =>
    Promise.resolve(
      new Response('blocked', {
        status: 403,
        headers: {
          server: 'cloudflare',
          'cf-ray': 'a6e29997cd2c10de-MIA',
          'content-type': 'text/html',
        },
      }),
    )
  let asked = 'Asked again: ' + JSON.stringify({
    status: 403,
    server: 'cloudflare',
    'cf-ray': 'a6e29997cd2c10de-MIA',
    'content-type': 'text/html',
    userAgent: 'Test Browser/1.0',
  })
  let p = page({ [entry]: refused(), [file]: refused() })
  let script = { tagName: 'SCRIPT', type: 'module', src: entry }
  await p.heard.get('error')!({ target: script })
  await p.heard.get('error')!({ target: link })
  equal((await p.bodies()).map((b) => b.cause), [asked, asked])
})

test("a refused file's report carries the reason its server gave", async () => {
  let message = 'its worker answered 404 for /site.css'
  let p = page({
    [file]: Promise.resolve(
      Response.json({ error: { code: 'not_a_reader', message } }, {
        status: 401,
      }),
    ),
  })
  await p.heard.get('error')!({ target: link })
  let [{ cause }] = await p.bodies()
  equal(JSON.parse(cause.replace('Asked again: ', '')).message, message)
})

test('a module that cannot be asked about is not reported', async () =>
  equal(await module({}), { asked: [entry], said: [] }))

let release = `${at}api/release?version=5`

test('a no that names the occurrence its server filed sends the trail there', async () => {
  let eid = mint()
  let p = page({
    [release]: Promise.resolve(
      new Response('{"say":"The sign-in could not start.","no":true}', {
        status: 400,
        headers: { 'x-yak-filed': eid },
      }),
    ),
  })
  await p.win.fetch(release)
  let sent = await p.bodies()
  equal(sent.map((b) => [b.status, b.filed]), [[400, eid]])
  equal(broken(JSON.stringify(sent[0])).map((b) => b.filed), [eid])
})

test('a fetch the server fails is reported', async () =>
  equal(await call(release, { [release]: 500 }), {
    heard: 500,
    said: ['500 /cookbook/api/release: body'],
  }))

// The page asks `release` once for each answer, five seconds apart, the
// server answering each ask as it says (null: no answer; 'late': the page gave
// up waiting): what is filed once the page has been quiet ten seconds, and
// what as it is left at once.
let asks = async (answers: (number | null | 'late')[]) => {
  let late = new DOMException('timed out', 'TimeoutError')
  let run = async (end: (p: ReturnType<typeof page>) => unknown) => {
    let files: Files = {}
    let p = page(files)
    for (let status of answers) {
      if (typeof status != 'number') delete files[release]
      else files[release] = status
      let signal = status == 'late' ? AbortSignal.abort(late) : undefined
      await p.win.fetch(release, { signal }).catch(() => {})
      await p.time.advance(5_000)
    }
    await end(p)
    return await p.said()
  }
  return {
    quiet: await run((p) => p.time.advance(10_000)),
    left: await run((p) => p.heard.get('pagehide')!({})),
  }
}

let failed = '502 /cookbook/api/release: body'
test('a failure the page asks past is not reported', async () =>
  equal(await asks([502, null, 'late', 502, 200]), { quiet: [], left: [] }))

test('a wait given up on that the page asks past is not reported', async () =>
  equal(await asks(['late', 200]), { quiet: [], left: [] }))

test('the socket decides what to report from its reachability probe', async () => {
  let url = new URL('/manage/account/reach/ws', at).href
  let late = new DOMException('signal timed out', 'TimeoutError')
  let p = page({ [url]: 503 })
  let probe = Symbol.for('yaks.reachability-probe')
  let lost = new Request(url, { signal: AbortSignal.abort(late) })
  let answered = new Request(url)
  equal(
    await p.win.fetch(Object.assign(lost, { [probe]: true })).catch(
      (error) => error,
    ),
    late,
  )
  equal(
    (await p.win.fetch(Object.assign(answered, { [probe]: true }))).status,
    503,
  )
  await p.time.advance(60_000)
  equal(await p.said(), [])
})

test('a conversation timeout is filed with its attempt id before a retry', async () => {
  let url = new URL('/manage/ada/operator?talk=chat&from=578', at).href
  let late = new DOMException('signal timed out', 'TimeoutError')
  let id = crypto.randomUUID()
  let first = crypto.randomUUID()
  let wait = Promise.withResolvers<Response>()
  let files = { [url]: wait.promise }
  let reading = page(files)
  let attempt = reading.win.fetch(url, {
    headers: {
      'x-yak-page-request': id,
      'x-yak-page-retry': `${first}:2:1000`,
    },
  }).catch(() => {})
  await reading.time.advance(10_000)
  wait.reject(late)
  await attempt
  let [{ message, tags }] = await reading.bodies()
  equal(message, '/manage/ada/operator: signal timed out')
  equal(tags, {
    page_request: id,
    page_operation: 'GET refresh',
    page_retry: `${first}:2:1000`,
    page_wait_ms: '10000',
  })
  await reading.time.advance(2_000)
  let answer = Promise.withResolvers<Response>()
  files[url] = answer.promise
  let retry = reading.win.fetch(url)
  await reading.time.advance(3_000)
  answer.resolve(new Response('conversation'))
  equal(await (await retry).text(), 'conversation')
  await reading.time.advance(60_000)
  equal(await reading.said(), [message])
})

test('a timeout across a sleep is a dropped connection, not a failure', async () => {
  let url = new URL('/manage/ada/operator?talk=chat&from=578', at).href
  let id = crypto.randomUUID()
  let wait = Promise.withResolvers<Response>()
  let p = page({ [url]: wait.promise })
  let attempt = p.win.fetch(url, { headers: { 'x-yak-page-request': id } })
    .catch(() => {})
  await p.time.advance(4_000)
  p.sleep(197_000)
  await p.time.advance(6_000)
  wait.reject(new DOMException('signal timed out', 'TimeoutError'))
  await attempt
  await p.time.advance(60_000)
  equal(await p.said(), [])
})

test('a timeout reading an Operator body includes headers and server timings', async () => {
  let url = new URL('/manage/ada/operator?talk=chat&line=private', at).href
  let id = crypto.randomUUID()
  let headers = Promise.withResolvers<Response>()
  let p = page({ [url]: headers.promise })
  let stop = new AbortController()
  let attempt = p.win.fetch(url, {
    headers: { 'x-yak-page-request': id },
    signal: stop.signal,
  })
  await p.time.advance(300)
  let stream: ReadableStreamDefaultController
  headers.resolve(
    new Response(
      new ReadableStream({
        start: (controller) => stream = controller,
      }),
      {
        headers: {
          'cf-ray': 'a624bb476affdacc-IAD',
          'server-timing':
            'operator_wait;dur=100;desc="secret", gateway;dur=250',
        },
      },
    ),
  )
  let body = (await attempt).json().catch(() => {})
  await p.time.advance(9_700)
  stop.abort(new DOMException('signal timed out', 'TimeoutError'))
  let error = new DOMException('The operation was aborted', 'AbortError')
  stream!.error(error)
  await body
  await p.heard.get('unhandledrejection')!({ reason: error })
  equal((await p.bodies()).length, 1)
  let [{ message, tags }] = await p.bodies()
  equal(message, '/manage/ada/operator: signal timed out')
  equal(tags, {
    page_request: id,
    page_operation: 'GET line',
    page_headers_ms: '300',
    page_ray: 'a624bb476affdacc-IAD',
    page_server_timing: 'operator_wait;dur=100, gateway;dur=250',
    page_body_ms: '9700',
  })
})

test('the report still goes out within a minute when a retry never answers', async () => {
  let answer = Promise.withResolvers<Response>()
  let files: Files = { [release]: 502 }
  let p = page(files)
  await p.win.fetch(release)
  await p.time.advance(5_000)
  files[release] = answer.promise
  let retry = p.win.fetch(release)
  await p.time.advance(54_000)
  equal(await p.said(), [])
  await p.time.advance(1_000)
  equal(await p.said(), [failed])
  answer.resolve(new Response('release'))
  await retry
})

test('a failure the page asks no more about is reported once', async () =>
  equal(await asks([502, 502]), { quiet: [failed], left: [failed] }))

test('a failure the page keeps asking about is reported within a minute', async () => {
  let p = page({ [release]: 502 })
  for (let s = 0; s < 65; s += 5) {
    await p.win.fetch(release)
    await p.time.advance(5_000)
  }
  equal(await p.said(), [failed])
})

test('a refusal is reported at once', async () => {
  let p = page({ [release]: 403 })
  await p.win.fetch(release)
  equal(await p.said(), ['403 /cookbook/api/release: body'])
})

// What the report door files of what a page says when its server answers a
// fetch, and an uncaught rejection carrying that answer, with a 4xx.
let nos = async (status: number, body: string, headers = {}) => {
  let answer = () => Promise.resolve(new Response(body, { status, headers }))
  let p = page({ [release]: answer() })
  await p.win.fetch(release)
  await p.heard.get('unhandledrejection')!({
    reason: Object.assign(Error('no'), {
      status,
      answer: body,
      refused: 'x-yak-refused' in headers,
    }),
  })
  return broken(JSON.stringify(await p.bodies())).length
}

test('a 4xx is filed unless its answer says somebody meant it', async () => {
  let no = (code: string) => JSON.stringify({ error: { code, message: 'm' } })
  equal(await nos(404, no('not_found')), 2, 'a route that is not there')
  equal(await nos(405, ''), 2, 'an empty answer')
  equal(await nos(404, '<h1>Lost</h1>'), 2, 'a page')
  equal(await nos(403, no('not_a_writer')), 0, 'a refusal')
  equal(await nos(401, '{"error":"Unauthorized"}'), 0, 'signed out')
  equal(await nos(400, '', { 'x-yak-refused': '1' }), 0, 'marked')
})

test('a fetch that never had an answer is its caller’s, not a report', async () =>
  equal(await call(release, {}), { heard: 'Load failed', said: [] }))

test('a fetch the page gave up waiting for is reported', async () => {
  let late = new DOMException('timed out', 'TimeoutError')
  equal(await call(release, {}, AbortSignal.abort(late)), {
    heard: 'timed out',
    said: ['/cookbook/api/release: timed out'],
  })
})

test('a query the page gave up on names its filter, and another door keeps its search to itself', async () => {
  let gone = () =>
    AbortSignal.abort(new DOMException('timed out', 'TimeoutError'))
  let said = async (url: string) => (await call(url, {}, gone())).said
  equal(await said(`${at}api/query?.player&.created.by=ada`), [
    '/cookbook/api/query?.player&.created.by=ada: timed out',
  ])
  equal(await said(`${at}api/release?token=secret`), [
    '/cookbook/api/release: timed out',
  ])
})

test('a fetch the page aborted is not a report', async () =>
  equal(await call(release, {}, AbortSignal.abort('stale')), {
    heard: 'stale',
    said: [],
  }))

// The page fetches `url` and leaves what rejects uncaught, as itself or
// wrapped by `wrap`: what was filed.
let uncaught = async (
  url: string,
  signal?: AbortSignal,
  wrap = (e: unknown) => e,
) => {
  let p = page({})
  let reason = await p.win.fetch(url, { signal }).then(() => null, wrap)
  p.heard.get('unhandledrejection')!({ reason })
  await p.time.advance(10_000)
  return await p.said()
}

test('an uncaught fetch that never had an answer is not filed', async () =>
  equal(await uncaught(release), []))

test('an uncaught error caused by a fetch with no answer is not filed', async () =>
  equal(
    await uncaught(release, undefined, (e) => Error('no data', { cause: e })),
    [],
  ))

test('an uncaught fetch the page gave up waiting for is filed once', async () => {
  let late = new DOMException('timed out', 'TimeoutError')
  equal(await uncaught(release, AbortSignal.abort(late)), [
    '/cookbook/api/release: timed out',
  ])
})

test('a fetch with no answer the page reports itself is not filed', async () => {
  let p = page({})
  let error = await p.win.fetch(release).then(() => null, (e) => e)
  p.heard.get('error')!({ target: p.win, error, filename: at, lineno: 90 })
  equal(await p.said(), [])
})

test('a fetch with no answer the page logs is not filed', async () => {
  let p = page({})
  let error = await p.win.fetch(release).then(() => null, (e) => e)
  p.win.console.error(error)
  equal(await p.said(), [])
})

test('a fetch with no answer the page catches and reports is not filed', async () => {
  let p = page({})
  let report = Reflect.get(p.win, Symbol.for('yaks.report-caught'))
  let error = await p.win.fetch(release).then(() => null, (e) => e)
  report(error, 'app page update')
  report(Error('no page', { cause: error }), 'app page update')
  equal(await p.said(), [])
})

// The page fetches `url`, whose answer's body is `body`, reads it as JSON, and
// reports what that read rejected with each way a page can leave it: what was
// filed, and the crumbs the reporter kept.
let bodied = async (body: BodyInit, url = release) => {
  let p = page({ [url]: Promise.resolve(new Response(body)) })
  let error = await (await p.win.fetch(url)).json().then(() => null, (e) => e)
  let report = Reflect.get(p.win, Symbol.for('yaks.report-caught'))
  await p.heard.get('error')!({ target: p.win, error, filename: at, lineno: 3 })
  await p.heard.get('unhandledrejection')!({ reason: error })
  await report(error, 'chat')
  p.win.console.error(error)
  return await p.said()
}

test('a body whose connection drops partway is not filed', async () =>
  equal(
    await bodied(
      new ReadableStream({
        pull: (c) => c.error(new TypeError('Failed to fetch')),
      }),
    ),
    [],
  ))

test('a body that is not what the page asked for is filed', async () =>
  equal((await bodied('<html>')).length, 4))

// The page's `import()` fails with the browser's words, and the page leaves it
// uncaught (`error`), unhandled (`unhandledrejection`) or reports it itself:
// what was filed.
let imported = async (files: Files, message: string) => {
  let p = page(files)
  let error = new TypeError(message)
  let report = Reflect.get(p.win, Symbol.for('yaks.report-caught'))
  await p.heard.get('error')!({ target: p.win, error, filename: at, lineno: 9 })
  await p.heard.get('unhandledrejection')!({ reason: error })
  await report(Error('no chat', { cause: error }), 'chat')
  return (await p.said()).length
}
let safari = 'Importing a module script failed.'
let chrome = `Failed to fetch dynamically imported module: ${entry}`
let firefox = `error loading dynamically imported module: ${entry}`

test('an import that fails while the server cannot be reached is not filed', async () =>
  equal(
    [await imported({}, safari), await imported({}, chrome)],
    [0, 0],
  ))

test('an import whose graph answers was stopped, not missing', async () =>
  equal(
    await imported({
      [entry]: source,
      [dep('hl.js')]: 200,
      [dep('repl.js')]: 200,
      [more]: 200,
    }, firefox),
    0,
  ))

test('an import the server refuses is filed', async () =>
  equal(await imported({ [entry]: 404 }, chrome), 3))

test('an import that fails naming nothing while the server answers is filed', async () =>
  equal(await imported({ [at]: 200 }, safari), 3))

test('the page says it is reconnecting while the client waits', () => {
  let p = page({})
  let reconnecting = p.heard.get('yak-reconnecting')!
  reconnecting({ detail: true })
  let waiting = p.lines()
  reconnecting({ detail: false })
  equal([waiting, p.lines()], [['Reconnecting…'], []])
})

test('an error the server filed is reported as filed however the page leaves it', async () => {
  let p = page({})
  let filed = Object.assign(Error('The Store is taking longer'), {
    status: 504,
    filed: true,
  })
  let report = Reflect.get(p.win, Symbol.for('yaks.report-caught'))
  p.heard.get('error')!({ target: p.win, error: filed, filename: at })
  p.heard.get('unhandledrejection')!({ reason: filed })
  await report(Error('no tree', { cause: filed }), 'tree')
  p.win.console.error(Error('no tree', { cause: filed }))
  p.heard.get('unhandledrejection')!({ reason: Error('boom') })
  equal(
    (await p.bodies()).map((b) => b.filed ?? false),
    [true, true, true, true, false],
  )
})

test('any other uncaught rejection is filed', async () => {
  let p = page({})
  p.heard.get('unhandledrejection')!({ reason: Error('boom') })
  equal(await p.said(), ['unhandled rejection: boom'])
})

test("a rejection from an embedding program's own bridge is not filed", async () => {
  let p = page({})
  let reject = (reason: unknown) =>
    p.heard.get('unhandledrejection')!({ reason })
  let words = 'Object Not Found Matching Id:1, MethodName:update, ParamCount:4'
  reject(words)
  reject(Error(words))
  reject('Object Not Found')
  equal(await p.said(), [
    `unhandled rejection: ${words}`,
    'unhandled rejection: Object Not Found',
  ])
})

// A Connections page: a card's Connect beside a field holding what was typed,
// and the line the card says what came of a press in.
let connections = () => {
  let { document } = parseHTML(
    `<html><body><section id="gmail-mailbox"><form>` +
      `<input name="note" value="my private words">` +
      `<button>Connect</button><p role="alert"></p></form></section>` +
      `</body></html>`,
  )
  let dom: Dom = { root: document.documentElement }
  let p = page({}, [], { Array }, dom)
  let alert = document.querySelector('[role=alert]')!
  return { p, document, dom, alert }
}

test('a press and what the page then showed go with the next report, and nothing typed does', async () => {
  let { p, document, dom, alert } = connections()
  p.heard.get('click')!({ target: document.querySelector('button') })
  p.heard.get('click')!({ target: document.querySelector('input') })
  alert.textContent = 'The sign-in could not start.'
  dom.changed!([{ target: alert.firstChild }])
  dom.changed!([{ target: alert.firstChild }])
  let report = Reflect.get(p.win, Symbol.for('yaks.report-caught'))
  report(new Error('broker refused'), 'connections press')
  let [body] = await p.bodies()
  equal(
    body.breadcrumbs.filter((c: { category: string }) =>
      c.category != 'navigation'
    ).map((c: { category: string; message: string }) =>
      `${c.category}: ${c.message}`
    ),
    [
      'press: Connect in #gmail-mailbox',
      'shown: The sign-in could not start.',
    ],
  )
})

test('a preview keeps a local feedback trail without starting error reporting', () => {
  let { document } = parseHTML('<a href="/cookbook/menu">Menu</a>')
  let p = page({}, [], { Array }, undefined, '')
  p.heard.get('click')!({ target: document.querySelector('a') })
  let context = Reflect.get(p.win, Symbol.for('yaks.report-context'))
  equal(context(), [{ category: 'press', message: 'Menu to /cookbook/menu' }])
  equal(p.heard.has('error'), false)
})

test('what the person pressed and was shown is the context the Operator reads', () => {
  let { p, document, dom, alert } = connections()
  p.heard.get('click')!({ target: document.querySelector('button') })
  let added = document.createElement('p')
  added.setAttribute('role', 'status')
  added.textContent = 'Connected.'
  alert.after(added)
  dom.changed!([{ target: alert.parentElement, addedNodes: [added] }])
  let context = Reflect.get(p.win, Symbol.for('yaks.report-context'))
  equal(context().map((c: { message: string }) => c.message), [
    'Connect in #gmail-mailbox',
    'Connected.',
  ])
})

test('a status line drawn hidden joins the trail only once it is shown', () => {
  let { p, document, dom, alert } = connections()
  let offer = document.createElement('div')
  offer.innerHTML = '<p role="status" hidden>Alerts are on.</p>' +
    '<div hidden><p role="status">Turn alerts on in Settings.</p></div>'
  alert.after(offer)
  dom.changed!([{ target: alert.parentElement, addedNodes: [offer] }])
  let context = Reflect.get(p.win, Symbol.for('yaks.report-context'))
  equal(context(), [])
  let away = offer.querySelector('div')!
  away.removeAttribute('hidden')
  dom.changed!([{ type: 'attributes', target: away }])
  equal(context(), [
    { category: 'shown', message: 'Turn alerts on in Settings.' },
  ])
})

test('what the page says the person did joins the trail', () => {
  let p = page({}, [], { Array }, undefined, '')
  Reflect.get(p.win, Symbol.for('yaks.report-crumb'))(
    'change',
    'rate Dial.value',
  )
  let context = Reflect.get(p.win, Symbol.for('yaks.report-context'))
  equal(context(), [{ category: 'change', message: 'rate Dial.value' }])
})
