import { equal, test } from '@yaks/testing'
import { RESULT, type Result } from '@yaks/ui/interaction'
import { type Batch } from './interaction.ts'
import { interactions } from './interaction-browser.ts'

type Browser = Parameters<typeof interactions>[0]
// A change to an element, one in a part that moves by itself if `moves`.
let changed = (moves: boolean) =>
  ({
    type: 'childList',
    target: { nodeType: 1, closest: () => moves ? {} : null },
  }) as unknown as MutationRecord
let ray = 'a63be04889f5bd31-DFW'
let browser = (
  path: string,
  origin: number,
  storage = new Map<string, string>(),
) => {
  let doc = Object.assign(new EventTarget(), { visibilityState: 'visible' })
  let win = new EventTarget()
  let now = 0
  let raf: (() => void)[] = []
  let urgent: (() => void)[] = []
  let tasks = new Map<number, () => void>()
  let timers = 0, change = (_records: MutationRecord[]) => {}
  let observed = [] as PerformanceEntry[]
  let seen: Batch[] = []
  class Changes {
    constructor(said: (records: MutationRecord[]) => void) {
      change = said
    }
    observe() {}
    disconnect() {}
    takeRecords() {
      return []
    }
  }
  let scope = Object.assign(win, {
    document: doc,
    location: new URL(path, 'https://yaks.app'),
    performance: {
      now: () => now,
      timeOrigin: origin,
      getEntriesByType: (type: string) =>
        observed.filter((entry) => entry.entryType == type),
    },
    crypto,
    sessionStorage: {
      getItem: (key: string) => storage.get(key),
      setItem: (key: string, value: string) => storage.set(key, value),
      removeItem: (key: string) => storage.delete(key),
    },
    MutationObserver: Changes,
    requestAnimationFrame: (frame: () => void) => raf.push(frame),
    setTimeout: (run: () => void, ms: number) => {
      let id = ++timers
      if (!ms) tasks.set(id, run)
      return id
    },
    clearTimeout: (id: number) => tasks.delete(id),
    scheduler: { postTask: (run: () => void) => urgent.push(run) },
  })
  let click = (
    href?: string,
    key = false,
    manual = false,
    target: string | null = null,
  ) => {
    let at = {
      nodeType: 1,
      getAttribute: (name: string) =>
        name == 'href' ? href : name == 'target' ? target : null,
      hasAttribute: () => false,
      contains: (another: unknown) => another == at,
      closest: () => href ? at : null,
    }
    let input = (name: string, began: number) => {
      let event = new Event(name, { cancelable: true })
      Object.defineProperties(event, {
        button: { value: 0 },
        detail: { value: key ? 0 : 1 },
        isTrusted: { value: !manual },
        timeStamp: { value: began },
        composedPath: { value: () => [at] },
      })
      win.dispatchEvent(event)
      return event
    }
    if (key) input('keydown', now - 1)
    return input('click', now)
  }
  let submit = (action: string, override?: string) => {
    let attr = (key: string, value?: string) => (name: string) =>
      name == key ? value ?? null : null
    let form = { nodeType: 1, getAttribute: attr('action', action) }
    let event = new Event('submit', { cancelable: true })
    Object.defineProperties(event, {
      isTrusted: { value: true },
      timeStamp: { value: now },
      composedPath: { value: () => [form] },
      submitter: { value: { getAttribute: attr('formaction', override) } },
    })
    win.dispatchEvent(event)
    return event
  }
  let install = (
    explicit?: (target: string) => boolean,
    form?: (pathname: string) => string | undefined,
  ) =>
    interactions(scope as unknown as Browser, {
      page: (url) => url.pathname.slice(1),
      target: (_at, _url, event) => event,
      send: (batch) => seen.push(batch),
      explicit,
      form,
    })
  return {
    install,
    observe: (entry: object) => observed.push(entry as PerformanceEntry),
    click,
    submit,
    change: (moves = false) => change([changed(moves)]),
    at: (t: number) => now = t,
    result: (input: Event) => {
      let chosen: Result | undefined
      doc.dispatchEvent(
        new CustomEvent(RESULT, {
          detail: { input, take: (r: Result) => chosen = r },
        }),
      )
      return chosen!
    },
    frame: (at: number) => {
      now = at
      for (let run of raf.splice(0)) run()
      for (let run of urgent.splice(0)) run()
      for (let [id, run] of tasks) {
        tasks.delete(id)
        run()
      }
    },
    // other code putting work off until the next frame is drawn
    defer: (run: () => void) =>
      scope.requestAnimationFrame(() => scope.setTimeout(run, 0)),
    leave: () => win.dispatchEvent(new Event('pagehide')),
    seen: () => seen.flatMap((batch) => batch.points),
  }
}

test('a second module on the same document cannot start another interaction observer', () => {
  let home = browser('/operator', 1_000)
  equal(home.install(), true)
  equal(home.install(), false)
  equal(browser('/apps', 2_000).install(), true)
})

test('a background tap counts only a change owned by that input', () => {
  let home = browser('/', 1_000)
  home.install((target) => target == 'click')
  home.at(10)
  home.click()
  home.change()
  home.frame(49)
  home.at(60)
  let tap = home.click()
  home.result(tap).drawn()
  home.frame(75)
  home.leave()
  equal(home.seen().map((point) => point.ms), [15])
})

test('the event clock follows a keyboard-activated link through loading to its result', () => {
  let page = browser('/pricing', 1_000)
  page.install()
  page.at(10)
  let click = page.click('/gallery', true)
  let result = page.result(click)
  click.preventDefault()
  page.change()
  page.frame(20)
  page.at(140)
  result.drawn(110, ray)
  page.frame(147)
  page.leave()
  equal(page.seen(), [{
    page: 'pricing',
    target: 'click',
    ms: 138,
    input: 0,
    server: 110,
    script: 21,
    render: 7,
    ray,
  }])
})

test("work put off until the frame that draws a press's result is not the press's", () => {
  let page = browser('/operator', 1_000)
  page.install()
  page.at(10)
  let tap = page.click('/operator?app=packing')
  let result = page.result(tap)
  tap.preventDefault()
  page.at(40)
  page.defer(() => page.at(180))
  result.drawn()
  page.frame(47)
  page.leave()
  equal(page.seen().map((point) => [point.ms, point.render]), [[37, 7]])
})

// A page left at 30 for one whose navigation started at `origin`, after its
// form's post and redirect (`fetchStart`), answered at 125 and painted at 144.
let crossing = (origin: number) => {
  let storage = new Map<string, string>()
  let before = browser('/pricing', 1_000, storage)
  before.install()
  before.at(10)
  before.click('/gallery')
  before.at(30)
  before.leave()
  equal(before.seen(), [])
  let after = browser('/gallery', origin, storage)
  after.observe({
    entryType: 'navigation',
    type: 'navigate',
    startTime: 0,
    fetchStart: 90,
    responseEnd: 125,
    domInteractive: 130,
    serverTiming: [{ name: 'yak-ray', description: ray, duration: 0 }],
  })
  after.observe({
    entryType: 'paint',
    name: 'first-contentful-paint',
    startTime: 144,
  })
  after.at(151)
  after.install()
  after.leave()
  return after.seen()
}

test('native navigation finishes at the next document’s contentful paint, its post and redirect the server’s', () => {
  equal(crossing(1_020), [{
    page: 'pricing',
    target: 'click',
    ms: 154,
    input: 0,
    server: 125,
    script: 15,
    render: 14,
    ray,
    navigation: { fetchStart: 90, responseEnd: 125, domInteractive: 130 },
  }])
})

test('a form crossing reports the submitter action and the page it opened', () => {
  let form = (path: string) => path == '/login/code' ? path : undefined
  for (let canceled of [false, true]) {
    let storage = new Map<string, string>()
    let before = browser('/login', 1_000, storage)
    before.install(undefined, form)
    before.at(10)
    let submitted = before.submit('/login', '/login/code?private=value#secret')
    if (canceled) submitted.preventDefault()
    before.at(30)
    before.leave()
    let after = browser('/dashboard', 1_020, storage)
    after.observe({
      entryType: 'paint',
      name: 'first-contentful-paint',
      startTime: 500,
    })
    after.at(520)
    after.install(undefined, form)
    after.leave()
    equal(
      after.seen().map(({ page, target, form, destination }) => [
        page,
        target,
        form,
        destination,
      ]),
      canceled ? [] : [['login', 'submit', '/login/code', 'dashboard']],
    )
  }
})

test('a document whose navigation began after the page left does not finish its input', () => {
  equal(crossing(1_400), [])
})

test('local paint is counted once and synthetic or unchanged inputs stay out', () => {
  let page = browser('/gallery', 1_000)
  page.install()
  page.install()
  page.click()
  page.frame(120)
  page.click(undefined, false, true)
  page.change()
  page.frame(150)
  page.click()
  page.change()
  page.change()
  page.frame(158)
  page.leave()
  equal(page.seen().map((p) => p.ms), [8])
})

test("a part moving by itself is no press's result, so a press on nothing is not timed by it", () => {
  let page = browser('/space/operator', 1_000)
  page.install()
  page.at(10)
  page.click()
  page.change(true)
  page.frame(495)
  page.at(600)
  page.click()
  page.change(true)
  page.change()
  page.frame(620)
  page.leave()
  equal(page.seen().map((p) => p.ms), [20])
})

test('a press leaving this tab or site is never timed, even after a change', () => {
  let page = browser('/space/operator', 1_000)
  page.install()
  for (
    let [href, key, target] of [
      ['https://claude.ai/new', false, null],
      ['/space/app', false, '_blank'],
      ['https://example.com', true, '_blank'],
    ] as const
  ) {
    page.click(href, key, false, target)
    page.change()
    page.frame(350)
  }
  page.leave()
  equal(page.seen(), [])
})

test('a press to another page that draws its frame at once finishes there, and the next document finishes nothing', () => {
  let storage = new Map<string, string>()
  let card = browser('/i/a', 1_000, storage)
  card.install()
  card.at(10)
  card.click('/login').preventDefault()
  card.change()
  card.frame(26)
  card.leave()
  equal(card.seen().map((p) => [p.page, p.ms]), [['i/a', 16]])
  let code = browser('/login', 1_030, storage)
  code.observe({
    entryType: 'paint',
    name: 'first-contentful-paint',
    startTime: 500,
  })
  code.install()
  code.leave()
  equal(code.seen(), [])
})

test('a form send that draws its frame at once finishes there, and the next document finishes nothing', () => {
  for (let framed of [true, false]) {
    let storage = new Map<string, string>()
    let ask = browser('/connections/approve', 1_000, storage)
    ask.install()
    ask.at(10)
    let sent = ask.submit('/connections/approve?t=x')
    // @yaks/ux `sending` takes the send over to draw the page's frame for it
    if (framed) sent.preventDefault(), ask.change()
    ask.frame(26)
    ask.leave()
    equal(
      ask.seen().map((p) => [p.page, p.target, p.ms]),
      framed ? [['connections/approve', 'submit', 16]] : [],
    )
    let answer = browser('/connections/approve', 1_030, storage)
    answer.observe({
      entryType: 'paint',
      name: 'first-contentful-paint',
      startTime: 1_400,
    })
    answer.install()
    answer.leave()
    equal(answer.seen().length, framed ? 0 : 1)
  }
})
