import { equal, test } from '@yaks/testing'
import { openHeadStart, openScript, settleProgram } from './open-script.ts'
import * as names from './interaction.ts'
import { reportInteractions } from '@yaks/tracker/interaction-report'
import type { Batch } from '@yaks/timing/interaction'
import type { TimingRow } from '@yaks/timing'
import type { Bundle } from '@yaks/graph'
import { parseHTML } from 'linkedom'

let navigation = {
  redirectCount: 1,
  redirectStart: 2,
  redirectEnd: 7,
  workerStart: 10,
  fetchStart: 20,
  domainLookupStart: 23,
  domainLookupEnd: 27,
  connectStart: 28,
  secureConnectionStart: 35,
  connectEnd: 59,
  requestStart: 60,
  responseStart: 180,
  responseEnd: 190,
}

let browser = (
  href = 'https://yaks.app/ada',
  origin = new URL(href).origin,
  nav: typeof navigation & { decodedBodySize?: number } = navigation,
  resources: object[] = [],
  visibility: { name: string; startTime: number }[] = [],
) => {
  let document = Object.assign(new EventTarget(), {
    readyState: 'loading',
    visibilityState: 'visible',
    querySelector: (_selector: string): object | null => null,
  })
  let window = Object.assign(new EventTarget(), { origin })
  let sent: Batch[] = []
  let frames: (() => void)[] = []
  let entries = new Map<string, { startTime: number }>()
  let clock = 0
  let performance = {
    timeOrigin: 1795626000000,
    now: () => clock,
    getEntriesByType: (type: string) =>
      type == 'resource'
        ? resources
        : type == 'visibility-state'
        ? visibility
        : [nav],
    getEntriesByName: (name: string) =>
      entries.has(name) ? [entries.get(name)] : [],
    mark: (name: string, { startTime = clock } = {}) =>
      entries.set(name, { startTime }),
    clearMarks: (name: string) => entries.delete(name),
  }
  let location = new URL(href)
  let history = {
    replaceState: (_state: unknown, _title: string, url: string) =>
      location.href = url,
  }
  let startHead = (at: number) => {
    clock = at
    let script = parseHTML(openHeadStart).document.querySelector('script')!
    new Function('performance', script.textContent!)(performance)
  }
  let run = (source?: 'picture' | 'shell' | 'push', at = clock) => {
    clock = at
    return new Function(
      'window',
      'top',
      'self',
      'document',
      'history',
      'location',
      'screen',
      'navigator',
      'matchMedia',
      'performance',
      'requestAnimationFrame',
      'setTimeout',
      'addEventListener',
      `return ${openScript('/api/interaction?open=1', source)}`,
    )(
      window,
      window,
      window,
      document,
      history,
      location,
      { width: 375, height: 812 },
      {
        userAgent: 'iPhone',
        standalone: origin != 'null',
        get serviceWorker() {
          if (origin == 'null') {
            throw new DOMException(
              'Sandboxed',
              'SecurityError',
            )
          }
          return { controller: null }
        },
        sendBeacon: (_at: string, body: string) => sent.push(JSON.parse(body)),
      },
      (query: string) => ({
        matches: origin == 'null' &&
          query.includes('(display-mode: fullscreen)'),
      }),
      performance,
      (fn: () => void) => frames.push(fn),
      (fn: () => void) => fn(),
      window.addEventListener.bind(window),
    )
  }
  let parsed = (at: number) => {
    clock = at
    document.dispatchEvent(new Event('DOMContentLoaded'))
  }
  let frame = (at: number, measured?: number) => {
    clock = at
    if (measured != null) {
      performance.mark('first-contentful-paint', { startTime: measured })
    }
    for (let fn of frames.splice(0)) fn()
  }
  return {
    startHead,
    run,
    document,
    parsed,
    frame,
    sent,
    window,
    entries,
    location,
    at: performance.timeOrigin,
  }
}

test('an Operator opening records the frame paint and waits for the composer to be usable', () => {
  let b = browser()
  b.document.querySelector = () => ({})
  let open = b.run()
  b.parsed(200)
  b.frame(250, 220)
  equal(b.sent, [])
  b.entries.set('yak-usable', { startTime: 900 })
  b.document.readyState = 'complete'
  open.ready()
  equal(b.sent.map(({ open }) => [open?.paint, open?.usable]), [[220, 900]])
})

test('Updates reports readiness while its hidden Operator view is still opening', () => {
  let b = browser('https://yaks.app/updates')
  let { document } = parseHTML(
    '<main><h1>Updates</h1><section hidden><div data-operator-opening></div></section></main>',
  )
  b.document.querySelector = (selector) => document.querySelector(selector)
  b.run()
  b.parsed(200)
  b.frame(250, 220)
  equal(b.sent.map(({ open }) => [open?.paint, open?.usable]), [[220, 220]])
})

test('an Updates error paints without reporting the cards usable', () => {
  let b = browser('https://yaks.app/updates')
  let { document } = parseHTML(
    '<main><p data-updates-unavailable>Updates could not be read.</p></main>',
  )
  b.document.querySelector = (selector) => document.querySelector(selector)
  let open = b.run()
  b.parsed(200)
  b.frame(250, 220)
  open.leave()
  equal(b.sent.map(({ open }) => [open?.paint, open?.usable]), [[220, null]])
})

test('the streamed composer can take typing before the document finishes', () => {
  let b = browser()
  b.document.querySelector = () => ({})
  let open = b.run()
  b.frame(340, 325)
  b.entries.set('yak-usable', { startTime: 340 })
  open.ready(true)
  equal(b.sent.map(({ open }) => [open?.paint, open?.usable]), [[325, 340]])
})

test('a sandboxed fullscreen app reports its opening without service worker access', () => {
  let b = browser('https://ada.yaks.app/explore/', 'null')
  b.run()
  b.parsed(30)
  b.frame(60, 50)
  equal(b.sent.map(({ open }) => [open?.installed, open?.controlled]), [[
    true,
    false,
  ]])
})

let reported = async (
  b: ReturnType<typeof browser>,
  opened: { page: string; person?: string },
  app?: string,
): Promise<Bundle[]> => {
  let rows: Bundle[] = []
  let req = new Request('https://yaks.app/api/interaction?open=1', {
    method: 'POST',
    body: JSON.stringify(b.sent[0]),
  })
  await reportInteractions(req, {
    names,
    sink: (got) => Promise.resolve(void rows.push(...got)),
    now: () => b.at,
    failed: (error) => {
      throw error
    },
    opened,
    ...app ? { app } : {},
  })
  return rows
}

let coldHome = (
  responseStart: number,
  paint: number,
  usable: number,
  changes: Partial<typeof navigation> & {
    serverTiming?: { name: string; duration: number }[]
  } = {},
) => {
  let b = browser('https://yaks.app/', undefined, {
    workerStart: 0,
    fetchStart: 5296.8,
    requestStart: 6375.8,
    responseStart,
    redirectCount: 0,
    redirectStart: 0,
    redirectEnd: 0,
    domainLookupStart: 5296.8,
    domainLookupEnd: 5296.8,
    connectStart: 5308.8,
    secureConnectionStart: 6307.3,
    connectEnd: 6375.6,
    responseEnd: responseStart + 377,
    ...changes,
  })
  b.run()
  b.entries.set('yak-usable', { startTime: usable })
  b.parsed(usable - 0.5)
  b.frame(usable + 1, paint)
  return b
}

let incidents = (rows: Bundle[]) =>
  rows.flatMap((row) =>
    row.error
      ? [
        row.error as {
          level: string
          tags: {
            ms: number
            elapsed?: number
            server: number
            bytes?: number
            head?: number
            from?: string
          }
        },
      ]
      : []
  )

test('a direct cold Home open keeps the full time but grades from the request', async () => {
  let rows = await reported(coldHome(7182.8, 9452, 9824.1), { page: 'home' })
  let timing = rows.filter((row) => row.timing) as TimingRow[]
  equal(timing.map((row) => Math.round(row.timing.total)), [9452, 9824, 9452])
  equal(
    incidents(rows).map(({ level, tags }) => [
      level,
      Math.round(tags.ms),
      tags.elapsed,
      Math.round(tags.server),
    ]),
    [['warning', 3076, 9452, 807]],
  )
})

test('a cold Home open still files slow responses after the request starts', async () => {
  let rows = await reported(coldHome(11045.8, 12100, 14000), { page: 'home' })
  equal(
    incidents(rows).map(({ level, tags }) => [level, Math.round(tags.ms)]),
    [
      ['warning', 5724],
      ['warning', 7624],
    ],
  )
})

test('a cold open whose network alone spent the budget before the first byte is counted, not filed', async () => {
  let timing = (duration: number, name = 'front') => [
    { name: 'site_login', duration: 0 },
    { name, duration },
  ]
  let graded = async (serverTiming: { name: string; duration: number }[]) => {
    let b = coldHome(11045.8, 12100, 14000, { serverTiming })
    let rows = await reported(b, { page: 'login' })
    equal(rows.filter((row) => row.timing).length, 3)
    return incidents(rows).map(({ tags }) => Math.round(tags.ms))
  }
  equal(await graded(timing(20)), [])
  equal(await graded(timing(30, 'gateway')), [])
  equal(await graded([...timing(20), ...timing(4600, 'gateway')]), [
    5724,
    7624,
  ])
  equal(await graded(timing(4600)), [5724, 7624])
})

test('a cold open whose server alone spent the budget is filed, however slow its network', async () => {
  let graded = async (gateway: number) => {
    let b = coldHome(17245.8, 18100, 20000, {
      serverTiming: [{ name: 'gateway', duration: gateway }],
    })
    let rows = await reported(b, { page: 'login' })
    return incidents(rows).map(({ tags }) => Math.round(tags.ms))
  }
  equal(await graded(5732), [11724, 13624])
  equal(await graded(3000), [11724])
  equal(await graded(2000), [])
})

test('a cold open whose network spent the budget delivering the page body is counted, not filed', async () => {
  let graded = async (responseEnd: number) => {
    let b = coldHome(6635.8, 12100, 14000, {
      responseEnd,
      serverTiming: [{ name: 'gateway', duration: 97 }],
    })
    let rows = await reported(b, { page: 'login' })
    equal(rows.filter((row) => row.timing).length, 3)
    return incidents(rows).map(({ tags }) => Math.round(tags.ms))
  }
  equal(await graded(13981.8), [])
  equal(await graded(6735.8), [5724, 7624])
})

test('a redirected cold open grades from its final request, as a direct one does', async () => {
  let b = coldHome(7182.8, 9452, 9824.1, {
    redirectCount: 1,
    redirectStart: 0.2,
    redirectEnd: 5296.8,
  })
  let rows = await reported(b, { page: 'login' })
  equal(
    incidents(rows).map(({ level, tags }) => [level, Math.round(tags.ms)]),
    [['warning', 3076]],
  )
})

test('a cold open with a worker or missing request time keeps the full budget interval', async () => {
  let changes = [
    { workerStart: 100 },
    { requestStart: 0 },
  ]
  for (let change of changes) {
    let b = coldHome(7182.8, 9452, 9824.1, change)
    let rows = await reported(b, { page: 'home' })
    equal(incidents(rows).map(({ level, tags }) => [level, tags.ms]), [
      ['warning', 9452],
      ['warning', 9824.1],
    ])
  }
})

test('a cold document opened from a notification records paint, readiness and the network wait once', () => {
  let b = browser('https://yaks.app/ada?_yak_open=push#row-123')
  b.run()
  b.parsed(350)
  b.frame(375, 360)
  b.window.dispatchEvent(new Event('pagehide'))
  equal(b.location.href, 'https://yaks.app/ada#row-123')
  equal(b.sent.map((p) => p.open), [{
    source: 'push',
    picture: false,
    device: 'iphone-compact',
    installed: true,
    paint: 360,
    usable: 360,
    settled: 360,
    server: 120,
    estimated: false,
    controlled: false,
    head: 0,
    parsed: 350,
    frame: 375,
    navigation,
  }])
})

test('a slow network open reports the browser navigation timestamps with the incident', async () => {
  let ray = 'a63be04889f5bd31-DFW'
  let nav = {
    ...navigation,
    serverTiming: [{ name: 'yak-ray', description: ray, duration: 0 }],
  }
  let b = browser(undefined, undefined, nav)
  b.run()
  b.parsed(4000)
  b.frame(4100)
  let rows = await reported(b, { page: 'updates' })
  let tags = rows.flatMap((row) =>
    row.error
      ? [(row.error as { tags: typeof navigation & { ray: string } }).tags]
      : []
  )
  let names = Object.keys(navigation) as (keyof typeof navigation)[]
  equal(tags.map((tag) => names.map((name) => tag[name])), [
    Object.values(navigation),
    Object.values(navigation),
  ])
  equal(tags.map((tag) => tag.ray), [ray, ray])
})

test('a slow open names the files of its own that arrived last before it was usable', async () => {
  let file = (name: string, end: number, workerStart = 0) => ({
    name,
    initiatorType: 'script',
    startTime: 200,
    workerStart,
    responseEnd: end,
    transferSize: 1000,
  })
  let b = browser(undefined, undefined, navigation, [
    file('https://yaks.app/_yak/_people.js', 3900, 201),
    file('https://yaks.app/_yak/chunk.A.js', 600),
    file('https://yaks.app/_yak/_react.js', 3000),
    file('https://yaks.app/_yak/_dates.js', 2000),
    file('https://elsewhere.example/tag.js', 3950),
    file('https://yaks.app/_yak/late.js', 4500),
  ])
  b.run()
  b.parsed(4000)
  b.frame(4100)
  let rows = await reported(b, { page: 'people' })
  equal(
    incidents(rows).map(({ tags }) => (tags as { waited?: string }).waited),
    Array(2).fill(
      '_people.js 200→3900 ms (worker 201) 1000 B; _react.js 200→3000 ms 1000 B; _dates.js 200→2000 ms 1000 B',
    ),
  )
})

test('slow Dashboard openings keep the first head checkpoint and the sheet later chunks would hide', async () => {
  let file = (path: string, responseEnd: number) => ({
    name: 'https://yaks.app/_yak/' + path,
    initiatorType: 'link',
    startTime: 2110,
    workerStart: 2130,
    responseEnd,
    transferSize: 1000,
  })
  let b = browser(undefined, undefined, navigation, [
    file('pages.0123456789.css?v=1', 4680),
    file('chunk.A.js?theme=other.css', 4830),
    file('chunk.B.js', 4860),
    file('chunk.C.js', 4890),
  ])
  b.startHead(2100)
  b.run(undefined, 3865)
  b.parsed(4976)
  b.frame(5000, 4823)
  let rows = await reported(b, { page: 'dashboard' })
  equal(
    incidents(rows).map(({ tags }) => {
      let phase = tags as typeof tags & { headStart?: number; waited?: string }
      return [phase.headStart, phase.head, phase.waited]
    }),
    Array(2).fill([
      2100,
      3865,
      [
        'chunk.C.js 2110→4890 ms (worker 2130) 1000 B',
        'chunk.B.js 2110→4860 ms (worker 2130) 1000 B',
        'pages.0123456789.css 2110→4680 ms (worker 2130) 1000 B',
      ].join('; '),
    ]),
  )
})

test('a slow open says what held its main thread before it was usable', async () => {
  let script = (sourceURL: string, invokerType: string, duration: number) => ({
    sourceURL,
    invokerType,
    duration,
  })
  let frames = [
    {
      startTime: 300,
      duration: 900,
      blockingDuration: 850,
      scripts: [
        script('https://yaks.app/_yak/chunk-A.js', 'module-script', 700),
        script('https://yaks.app/manage/checks/people', 'classic-script', 60),
      ],
    },
    {
      startTime: 1500,
      duration: 2100,
      blockingDuration: 2050,
      scripts: [
        script('https://yaks.app/_yak/_people.js', 'user-callback', 1900),
        script('', 'resolve-promise', 80),
      ],
    },
    {
      startTime: 4200,
      duration: 500,
      blockingDuration: 450,
      scripts: [
        script('https://yaks.app/_yak/late.js', 'event-listener', 480),
      ],
    },
  ]
  let b = browser()
  Object.assign(b.window, {
    PerformanceObserver: class {
      static supportedEntryTypes: string[] = ['long-animation-frame']
      observe() {}
      takeRecords = () => frames
      disconnect() {}
    },
  })
  b.run()
  b.parsed(4000)
  b.frame(4100)
  let rows = await reported(b, { page: 'people' })
  equal(
    incidents(rows).map(({ tags }) => (tags as { busy?: string }).busy),
    Array(2).fill(
      '2 long frames 3000 ms (2900 blocking); _people.js user-callback 1900 ms; chunk-A.js module-script 700 ms; page resolve-promise 80 ms',
    ),
  )
})

test('a slow open of an app page names its app', async () => {
  let b = browser('https://ada.yaks.app/explore/')
  b.run()
  b.parsed(4000)
  b.frame(4100)
  let rows = await reported(b, { page: 'app' }, 'ada/explore')
  let apps = rows.flatMap((row) =>
    row.error ? [(row.error as { tags: { app?: string } }).tags.app] : []
  )
  equal(apps, ['ada/explore', 'ada/explore'])
})

test('a slow open begun hidden is counted but never filed as slow', async () => {
  let b = browser()
  b.run()
  b.parsed(4000)
  b.frame(4100)
  b.sent[0].open!.unseen = true
  let rows = await reported(b, { page: 'dashboard' })
  equal(rows.filter((row) => row.error), [])
  equal(rows.some((row) => row.timing), true)
})

test('an open put behind another tab as it loads is sent as unseen', () => {
  let b = browser()
  b.run()
  b.document.visibilityState = 'hidden'
  b.document.dispatchEvent(new Event('visibilitychange'))
  b.document.visibilityState = 'visible'
  b.document.dispatchEvent(new Event('visibilitychange'))
  b.parsed(7800)
  b.frame(7850)
  equal(b.sent.map(({ open }) => open?.unseen), [true])
})

test('a tab opened behind and looked at before its page arrived is sent as unseen', () => {
  let b = browser(undefined, undefined, undefined, [], [
    { name: 'hidden', startTime: 0 },
    { name: 'visible', startTime: 9000 },
  ])
  b.run()
  b.parsed(9800)
  b.frame(9850)
  equal(b.sent.map(({ open }) => open?.unseen), [true])
})

test('an open hidden only after it was sent stays seen', () => {
  let b = browser()
  b.run()
  b.parsed(200)
  b.frame(250, 220)
  b.document.visibilityState = 'hidden'
  b.document.dispatchEvent(new Event('visibilitychange'))
  equal(b.sent.map(({ open }) => open?.unseen), [undefined])
})

test('a picture and its replacement report one paired sample and use the picture paint budget', async () => {
  let b = browser()
  let held = b.run('push')
  b.parsed(30)
  b.frame(600)
  await held.frame
  held.swapping()
  b.frame(620, 590)
  held.waited(300, 240)
  equal(b.sent.length, 0)
  b.run()
  b.entries.set('yak-usable', { startTime: 980 })
  b.parsed(1000)
  equal(b.sent.length, 1)
  let person = crypto.randomUUID()
  let rows = await reported(b, { page: 'operator', person })
  let timings = rows.filter((row) => row.timing) as TimingRow[]
  equal(timings.map((row) => [row.timing.total, row.during.entity]), [
    [590, person],
    [980, person],
    [590, person],
  ])
  equal(timings[0].timing.counts.server, 300)
  equal(timings.map((row) => row.timing.counts.overBudget), [1, 0, 0])
  let errors = rows.filter((row) => row.error)
  equal(
    errors.map((row) =>
      (row.error as { tags: { gateway?: number } }).tags.gateway
    ),
    [240],
  )
})

test('a picture whose page the network alone held past the usable budget is counted, not filed', async () => {
  let graded = async (paint: number, gateway: number) => {
    let b = browser()
    let held = b.run('picture')
    b.parsed(30)
    b.frame(paint + 10, paint)
    await held.frame
    held.swapping()
    held.waited(3817, gateway)
    b.run()
    b.entries.set('yak-usable', { startTime: 5449 })
    b.parsed(5460)
    let rows = await reported(b, { page: 'connections' })
    equal(rows.filter((row) => row.timing).length, 3)
    return rows.flatMap((row) =>
      row.error
        ? [(row.error as { fault: string }).fault.split(' ').at(-1)]
        : []
    )
  }
  equal(await graded(300, 176), [])
  equal(await graded(300, 3700), ['usable'])
  equal(await graded(900, 176), ['paint'])
})

test('a picture the browser read without its worker grades from its request', async () => {
  let graded = async (paint: number, changes: Partial<typeof navigation>) => {
    let b = browser('https://yaks.app/ada', undefined, {
      ...navigation,
      redirectCount: 0,
      redirectStart: 0,
      redirectEnd: 0,
      workerStart: 0,
      fetchStart: 571.4,
      requestStart: 571.4,
      responseStart: 579.1,
      responseEnd: 579.5,
      decodedBodySize: 138_240,
      ...changes,
    })
    let held = b.run('picture', 580.2)
    b.parsed(679.6)
    b.frame(paint - 10, paint)
    await held.frame
    held.swapping()
    held.waited(470, 312)
    b.run()
    b.entries.set('yak-usable', { startTime: 1400 })
    b.parsed(1410)
    return incidents(await reported(b, { page: 'dashboard' })).map((
      { level, tags },
    ) => [
      level,
      Math.round(tags.ms),
      tags.elapsed,
      tags.bytes,
      tags.head,
    ])
  }
  equal(await graded(928, {}), [])
  equal(await graded(1780, {}), [['warning', 1209, 1780, 138_240, 580.2]])
  equal(await graded(928, { workerStart: 300 }), [[
    'warning',
    928,
    undefined,
    138_240,
    580.2,
  ]])
  equal(await graded(928, { redirectCount: 1 }), [])
})

test("a slow open says which of the site's pages was left for it, never its address", async () => {
  let left = async (referrer: string) => {
    let b = browser('https://yaks.app/ada', undefined, {
      ...navigation,
      decodedBodySize: 138_240,
    })
    Object.assign(b.document, { referrer })
    let held = b.run('picture', 580)
    b.parsed(1050)
    b.frame(1440, 1750)
    await held.frame
    held.waited(920, 789)
    held.ready(true)
    let rows = await reported(b, { page: 'dashboard' })
    return [
      incidents(rows)[0].tags.from,
      JSON.stringify(rows).includes('recipes'),
    ]
  }
  equal(await left('https://yaks.app/operator'), ['operator-tour', false])
  equal(await left('https://yaks.app/pricing?app=1'), ['pricing', false])
  equal(await left('https://yaks.app/ada/recipes?app=1'), ['other', false])
  equal(await left('https://example.com/pricing'), [undefined, false])
  equal(await left(''), [undefined, false])
})

test("an offline kept picture reports its paint and its worker's answer without pretending its scripts ran", () => {
  let b = browser()
  let held = b.run('picture')
  held.offline()
  b.parsed(60)
  b.frame(90)
  equal(b.sent.map((p) => p.open), [{
    source: 'picture',
    picture: true,
    device: 'iphone-compact',
    installed: true,
    paint: 90,
    usable: null,
    settled: 90,
    server: null,
    estimated: true,
    controlled: false,
    head: 0,
    parsed: 60,
    frame: 90,
    navigation,
  }])
})

test('a shell paints on the picture budget and is usable on the cold one', async () => {
  let b = browser()
  let held = b.run('shell')
  b.parsed(30)
  b.frame(200)
  await held.frame
  held.swapping()
  held.waited(2000)
  b.run()
  b.entries.set('yak-usable', { startTime: 2400 })
  b.parsed(2500)
  equal(b.sent.map((p) => [p.open?.source, p.open?.picture]), [[
    'shell',
    true,
  ]])
  let rows = await reported(b, {
    page: 'updates',
    person: crypto.randomUUID(),
  })
  let timings = rows.filter((row) => row.timing) as TimingRow[]
  equal(
    timings.map((row) => [row.timing.total, row.timing.counts.overBudget]),
    [
      [200, 0],
      [2400, 0],
      [200, 0],
    ],
  )
})

test('a picture left before its page is usable says how far its bootstrap came', async () => {
  let b = browser()
  let held = b.run('picture')
  held.step('asked')
  b.parsed(30)
  held.step('files')
  b.frame(600, 590)
  b.window.dispatchEvent(new Event('pagehide'))
  equal(
    b.sent.map((
      { open },
    ) => [open?.usable, open?.stage, open?.left, open?.stages]),
    [[null, 'files', true, { asked: 0, files: 30 }]],
  )
  let rows = await reported(b, {
    page: 'operator',
    person: crypto.randomUUID(),
  })
  let timings = rows.filter((row) => row.timing) as TimingRow[]
  equal(timings.map((row) => row.timing.counts.left), [
    undefined,
    1,
    undefined,
  ])
  let [tags] = rows.flatMap((row) =>
    row.error ? [(row.error as { tags: Record<string, unknown> }).tags] : []
  )
  equal(
    [
      tags.usable,
      tags.stage,
      tags.left,
      tags.parsed,
      tags.frame,
      tags.estimated,
      tags.stages,
    ],
    [null, 'files', true, 30, 600, false, 'asked 0; files 30'],
  )
})

test('a browser that leaves out navigation timestamps keeps those it gave', async () => {
  let b = browser()
  b.run()
  b.parsed(4000)
  b.frame(4100)
  let { workerStart: _, requestStart: __, ...given } = navigation
  b.sent[0].open!.navigation = given
  let rows = await reported(b, { page: 'updates' })
  let [tags] = rows.flatMap((row) =>
    row.error ? [(row.error as { tags: Record<string, unknown> }).tags] : []
  )
  equal([tags.fetchStart, tags.responseStart, 'workerStart' in tags], [
    20,
    180,
    false,
  ])
})

// A page whose every element's box is its `data-box` ("x y width height",
// none where it has none), on a clock the test moves; returns the watch's
// answer once it holds still.
let watched = (markup: string) => {
  let { document, MutationObserver } = parseHTML(
    `<html><body>${markup}</body></html>`,
  )
  let box = (el: Element) => {
    let [x, y, width, height] = (el.getAttribute('data-box') ?? '0 0 0 0')
      .split(' ').map(Number)
    return { left: x, top: y, x, y, width, height }
  }
  let boxed = (root: Element) => {
    for (let el of [root, ...root.querySelectorAll('*')]) {
      Object.assign(el, { getBoundingClientRect: () => box(el) })
    }
  }
  boxed(document.body)
  let clock = 0
  let timers: { at: number; run: () => void; id: number }[] = []
  let ids = 0
  let later = (run: () => void, ms = 0) => {
    timers.push({ at: clock + ms, run, id: ++ids })
    return ids
  }
  let held: { settled: number; moves: unknown[]; moved: number } | undefined
  let end = new Function(
    'window',
    'document',
    'performance',
    'setTimeout',
    'clearTimeout',
    'requestAnimationFrame',
    'addEventListener',
    'removeEventListener',
    `return (${settleProgram})`,
  )(
    {
      MutationObserver,
      scrollX: 0,
      scrollY: 0,
      // A part clips what overflows it where its markup says `data-clip`.
      getComputedStyle: (el: Element) => {
        let overflow = el.hasAttribute('data-clip') ? 'hidden' : 'visible'
        return { overflowX: overflow, overflowY: overflow, contain: 'none' }
      },
    },
    document,
    { now: () => clock },
    (run: () => void, ms: number) => later(run, ms),
    (id: number) => timers = timers.filter((t) => t.id != id),
    (run: () => void) => later(run, 16),
    () => {},
    () => {},
  )(0, (got: typeof held) => held = got)
  // Each timer due by `until`, in order, a tick of the microtasks between
  // them so mutations are heard.
  let to = async (until: number) => {
    await Promise.resolve()
    while (!held) {
      timers.sort((a, b) => a.at - b.at)
      let next = timers[0]
      if (!next || next.at > until) break
      timers.shift()
      clock = next.at
      next.run()
      await Promise.resolve()
    }
    clock = Math.max(clock, until)
  }
  return { document, boxed, to, end, held: () => held }
}

let PAGE = `<div class="Frame" data-box="0 0 1280 800">
  <nav class="Side" data-box="0 0 240 800"></nav>
  <main class="Body" data-box="240 0 1040 800"><form class="Ask" data-box="448 740 600 40"></form></main>
  <aside class="Aside" hidden></aside>
</div>`

test('a pane shown after the first paint moves the parts it narrows, once each', async () => {
  let page = watched(PAGE)
  await page.to(300)
  let body = page.document.querySelector('.Body')!
  page.document.querySelector('.Aside')!.removeAttribute('hidden')
  page.document.querySelector('.Aside')!.setAttribute(
    'data-box',
    '960 0 320 800',
  )
  body.setAttribute('data-box', '240 0 720 800')
  page.document.querySelector('.Ask')!.setAttribute(
    'data-box',
    '260 740 680 40',
  )
  await page.to(5000)
  let held = page.held()!
  equal([held.settled, held.moved], [316, 1])
  equal(held.moves, [{ at: 316, what: 'div.Frame>main.Body', by: 320 }])
})

test('a page whose parts fill their own places holds still at its first paint', async () => {
  let page = watched(PAGE)
  await page.to(300)
  let ask = page.document.querySelector('.Ask')!
  ask.innerHTML = '<textarea data-box="448 740 560 40"></textarea>'
  page.boxed(ask)
  await page.to(5000)
  equal(page.held(), { settled: 0, moves: [], moved: 0 })
})

test('a part that moves by itself, its birds flying every frame, moves nothing', async () => {
  let page = watched(PAGE.replace(
    '<nav',
    '<div class="Sky" data-kept-moves data-box="0 0 1280 400"><svg class="Sky_Far" data-box="0 0 1280 400"><path class="Sky_Bird" data-box="10 10 20 8"></path></svg></div><nav',
  ))
  let bird = page.document.querySelector('.Sky_Bird')!
  for (let at = 100; at < 4000; at += 50) {
    await page.to(at)
    bird.setAttribute('data-box', `${at / 10} 10 20 8`)
  }
  equal(page.held(), { settled: 0, moves: [], moved: 0 })
})

test('a card coming in by its animation moves nothing, nor where it lands', async () => {
  let page = watched(PAGE.replace(
    '<form',
    '<div class="Door" data-box="448 100 600 300"><h1 class="Title" data-box="448 100 600 40"></h1></div><form',
  ))
  let door = page.document.querySelector('.Door')!
  let running = true
  Object.assign(door, {
    getAnimations: () => running ? [{ playState: 'running' }] : [],
  })
  let title = door.querySelector('.Title')!
  for (let [at, y] of [[200, 140], [400, 120], [600, 110]]) {
    await page.to(at)
    door.setAttribute('data-box', `448 ${y} 600 300`)
    title.setAttribute('data-box', `448 ${y} 600 40`)
  }
  await page.to(700)
  running = false
  door.setAttribute('data-box', '448 80 600 300')
  title.setAttribute('data-box', '448 80 600 40')
  await page.to(5000)
  equal(page.held(), { settled: 0, moves: [], moved: 0 })
})

test('a page waits for its conversation before it holds still, however long', async () => {
  let page = watched(
    PAGE.replace(
      '<form',
      '<div data-operator-opening data-box="240 0 720 700"></div><form',
    ),
  )
  await page.to(4000)
  equal(page.held(), undefined)
  let body = page.document.querySelector('.Body')!
  body.querySelector('[data-operator-opening]')!.remove()
  body.setAttribute('data-box', '240 0 720 800')
  await page.to(9000)
  equal([page.held()?.settled, page.held()?.moved], [4016, 1])
})

test('the person’s own input ends the watch with what moved before it', async () => {
  let page = watched(PAGE)
  await page.to(300)
  page.end()
  equal(page.held(), { settled: 0, moves: [], moved: 0 })
})

test('a part moves only by what of it shows inside the parts that clip it', async () => {
  let page = watched(`<div class="Sky" data-clip data-box="0 0 390 0">
    <svg class="Sky_Far" data-box="-1640 290 3360 480"></svg>
  </div><section class="Door" data-box="0 0 390 800"></section>`)
  await page.to(300)
  let sky = page.document.querySelector('.Sky')!
  let far = page.document.querySelector('.Sky_Far')!
  // laid out after the first paint, from a sky of no height
  sky.setAttribute('data-box', '0 0 390 870')
  far.setAttribute('data-box', '-1638 290 3357 480')
  await page.to(1200)
  // its hidden edges moved by his slot's fraction of a pixel
  far.setAttribute('data-box', '-1641 290 3362 480')
  await page.to(5000)
  equal(page.held(), { settled: 0, moves: [], moved: 0 })
})
