import { listen } from './release-browser.js'
import { clock } from '@yaks/testing'
// A local page environment for the served release script. No network or live store.

export let tick = async () => {
  for (let i = 0; i < 8; i++) await Promise.resolve()
}
type Release = {
  version: number
  reload?: string
  client?: string
  scripts?: string
}
// The release door can answer with a release, raw response, or status,
// throw an error, or `'stall'` until the check gives up.
type Answer = Release | Response | Error | number | 'stall'
type Frame = {
  data?: string
  persisted?: boolean
  code?: number
  wasClean?: boolean
}
type Element = {
  children: Element[]
  style: Record<string, string>
  textContent: string
  setAttribute(): void
  addEventListener(n: string, fn: () => void): void
  append(...kids: Element[]): void
  remove(): void
  click(): void
}
class ReleaseEvent {
  constructor(
    public type: string,
    public options: { detail: Release; cancelable: boolean },
  ) {}
}
// A page mounted at `at`, opened at `href`, whose tag names its `api/` where
// it is not under the mount, whose import map names the store `client` it
// loaded, and whose tag names the platform `scripts` it was served.
type Page = {
  at: string
  href: string
  api?: string
  client?: string
  scripts?: string
}
let COOKBOOK = { at: '/cookbook/', href: 'https://ada.yaks.app/cookbook/' }

export let browser = (prevent = false, page: Page = COOKBOOK) => {
  let listeners: Record<string, ((e: Frame) => void)[]> = {}
  let ears = (kind: string, fn: (e: Frame) => void) =>
    (listeners[kind] ??= []).push(fn)
  let nodes: Element[] = []
  let events: ReleaseEvent[] = []
  let asks: string[] = []
  let reloads = 0
  let time = 100000
  let timers = clock()
  let result: Answer = { version: 2, reload: 'optional' }
  let reports: unknown[] = []
  let storage = new Map<string, string>()
  let node = (): Element => {
    let clicks: Record<string, () => void> = {}
    return {
      children: [],
      style: {},
      textContent: '',
      setAttribute() {},
      addEventListener: (n: string, fn: () => void) => clicks[n] = fn,
      append(...kids: Element[]) {
        this.children.push(...kids)
      },
      remove() {
        nodes.splice(nodes.indexOf(this), 1)
      },
      click: () => clicks.click?.(),
    }
  }
  class Socket {
    static OPEN = 1
    callbacks: Record<string, (e?: Frame) => void> = {}
    constructor(public url: string) {}
    addEventListener(n: string, fn: (e?: Frame) => void) {
      this.callbacks[n] = fn
    }
    fire(n: string, e?: Frame) {
      this.callbacks[n]?.(e)
    }
  }
  let document = {
    currentScript: {
      dataset: {
        yakAt: page.at,
        yakVersion: '1',
        ...page.api ? { yakApi: page.api } : {},
        ...page.scripts ? { yakScripts: page.scripts } : {},
      },
    },
    visibilityState: 'visible',
    querySelectorAll: (selector: string) =>
      selector.includes('importmap') && page.client
        ? [{
          textContent: JSON.stringify({
            imports: {
              [`${page.at}api/client.js`]: `${page.at}api/${page.client}`,
            },
          }),
        }]
        : [],
    body: { prepend: (n: Element) => nodes.unshift(n) },
    createElement: node,
    addEventListener: ears,
    readyState: 'complete',
  }
  let world = {
    document,
    URL,
    Number,
    Proxy,
    Reflect,
    JSON,
    Infinity,
    Date: { now: () => time },
    setTimeout: (run: () => void, ms: number) => timers.after(ms, run),
    clearTimeout: (cancel?: () => void) => cancel?.(),
    AbortController,
    location: {
      href: page.href,
      reload: () => reloads++,
    },
    sessionStorage: {
      getItem: (k: string) => storage.get(k),
      setItem: (k: string, v: string) => storage.set(k, v),
      removeItem: (k: string) => storage.delete(k),
    },
    WebSocket: Socket,
    fetch: (url: URL, { signal }: { signal: AbortSignal }) => {
      asks.push(String(url))
      if (result == 'stall') {
        return new Promise((_, reject) =>
          signal.addEventListener('abort', () => reject(signal.reason))
        )
      }
      if (result instanceof Error) return Promise.reject(result)
      if (result instanceof Response) return Promise.resolve(result)
      if (typeof result == 'number') {
        return Promise.resolve({ ok: false, status: result })
      }
      return Promise.resolve({ ok: true, json: () => Promise.resolve(result) })
    },
    CustomEvent: ReleaseEvent,
    dispatchEvent: (e: ReleaseEvent) => {
      events.push(e)
      return !prevent
    },
    addEventListener: ears,
    [Symbol.for('yaks.report-caught')]: (e: unknown) => reports.push(e),
  }
  listen(world)
  return {
    world,
    document,
    asks,
    nodes,
    events,
    reports,
    result: (r: Answer) => result = r,
    advance: timers.advance,
    time: (n: number) => time = n,
    fire: (n: string, e = {}) => listeners[n]?.forEach((fn) => fn(e)),
    reloads: () => reloads,
    storage,
  }
}

/** One request at the app's own address. */
export let visit = (path: string, init: RequestInit = {}) =>
  new Request(`https://ada.yaks.app${path}`, init)
