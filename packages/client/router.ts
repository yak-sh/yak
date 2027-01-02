/** Browser navigation for views under one app's mount. */
import { type Clock, parseUrl, system } from '@yaks/fp'

export type Route = {
  /** Encoded path relative to the app's root, which is the empty string. */
  path: string
  search: URLSearchParams
  hash: string
}

type Point = [x: number, y: number]
type Entry = { key: string; scroll: Point }
type Scroll = Pick<HTMLElement, 'scrollLeft' | 'scrollTop'> & {
  scrollTo(options: ScrollToOptions): void
}

export type RouterOptions = {
  base?: string | URL
  /** Translate a recognized legacy fragment, without its leading #. */
  legacy?: (fragment: string) => string | undefined
  /** App-relative page paths deliberately published with their HTML suffix. */
  keepHtml?: string[]
  /** Use the app's scroll container when the document itself does not scroll. */
  scroll?: () => Scroll | null
  window?: Window
  clock?: Clock
}

type Move = { replace?: boolean; keepScroll?: boolean }
type Draw = (route: Route) => void | Promise<void>
type Router = {
  /** Read the view under this mount without changing history or scroll. */
  current: () => Route | undefined
  href: (path?: string) => string
  go: (path?: string, move?: Move) => boolean
  start: (draw: Draw) => () => void
}
let KEY = 'yaks.route'
// Leave room under the browser's budget of 100 history writes per 10 seconds.
let REPLACE_INTERVAL = 200
let top: Point = [0, 0]

let inside = (url: URL, base: URL) =>
  url.origin == base.origin && url.pathname.startsWith(base.pathname)

/** The public path of an HTML page, also usable on a link with a query or fragment. */
export let cleanPagePath = (path: string): string =>
  path.replace(/(^|\/)index\.html$/i, '$1').replace(/([^/])\.html$/i, '$1')

export let cleanPageHref = (href: string): string => {
  let end = href.search(/[?#]/)
  let path = end < 0 ? href : href.slice(0, end)
  // An authority without a path may itself have an .html suffix.
  let prefix = /^(?:[a-z][a-z0-9+.-]*:)?\/\/[^/]*/i.exec(path)?.[0] ?? ''
  let local = path.slice(prefix.length)
  if (!local || /^[a-z][a-z0-9+.-]*:/i.test(local)) return href
  let clean = cleanPagePath(local)
  return prefix + (clean || './') + (end < 0 ? '' : href.slice(end))
}

let clean = (to: URL) => {
  let path = cleanPagePath(to.pathname)
  if (path == to.pathname) return to
  let next = new URL(to)
  next.pathname = path
  return next
}

let address = (base: URL, path: string) => {
  let to = parseUrl(path.replace(/^\/(?!\/)/, ''), base)
  if (!to || !inside(to, base)) {
    throw new TypeError(`Route is outside the app: ${path}`)
  }
  return to
}

let relative = (url: URL) => url.pathname + url.search + url.hash

let entryOf = (state: unknown): Entry | undefined =>
  (state as Record<string, Entry> | null)?.[KEY]

/** Read the current route, make app-relative links, and subscribe to the
 * initial address and subsequent entries.
 * Mark view links with `data-route` to keep navigation in the same document.
 */
export let router = (options: RouterOptions = {}): Router => {
  let win = options.window ?? window
  let doc = win.document, history = win.history
  let clock = options.clock ?? system
  let base = new URL(options.base ?? doc.baseURI, win.location.href)
  if (!base.pathname.endsWith('/')) base.pathname += '/'
  base.search = base.hash = ''
  let here = () => new URL(win.location.href)
  let optedOut = doc.querySelector?.('meta[name="yak-keep-html"]')
    ?.getAttribute('content')
  let keep = new Set(
    (options.keepHtml ?? []).map((path) => address(base, path).pathname),
  )
  if (optedOut) keep.add(optedOut)
  let normalize = (to: URL) => keep.has(to.pathname) ? to : clean(to)
  let resolve = (path: string) => normalize(address(base, path))
  let read = here
  let view = (to: URL): Route => ({
    path: to.pathname.slice(base.pathname.length),
    search: new URLSearchParams(to.search),
    hash: to.hash,
  })
  let canonical = (to: URL) => {
    let legacy = to.hash ? options.legacy?.(to.hash.slice(1)) : undefined
    if (legacy == null) return normalize(to)
    let route = resolve(legacy)
    let supplied = new Set(route.searchParams.keys())
    for (let [key, value] of to.searchParams) {
      if (!supplied.has(key)) route.searchParams.append(key, value)
    }
    return route
  }
  let current = () => {
    let to = read()
    if (inside(to, base)) return view(canonical(to))
  }
  let href = (path = '') => relative(resolve(path))
  let active: ((to: URL, move: Move) => boolean) | undefined

  let go = (path = '', move: Move = {}) => {
    let to = resolve(path)
    if (active) return active(to, move)
    win.location.assign(to.href)
    return true
  }

  let start = (draw: Draw) => {
    let positions = new Map<string, Point>()
    // Back can leave before a write is due. Forward picks up that entry's URL.
    let pending = new Map<string, { from: string; to: URL }>()
    let lastReplace = -Infinity
    let cancel: (() => void) | undefined
    let seen: URL | undefined, current: Entry | undefined
    let restoration = history.scrollRestoration
    let gone = new AbortController()
    let listening = { signal: gone.signal }
    let scroll = () => options.scroll?.()
    let where = (): Point => {
      let el = scroll()
      return el ? [el.scrollLeft, el.scrollTop] : [win.scrollX, win.scrollY]
    }
    let remember = () => {
      if (current) positions.set(current.key, where())
    }
    let write = (to: URL, entry: Entry, replace: boolean) => {
      let state = replace ? history.state : null
      history[replace ? 'replaceState' : 'pushState'](
        {
          ...state,
          [KEY]: entry,
        },
        '',
        to.href,
      )
      if (replace) lastReplace = clock.now()
    }
    let queued = (to: URL, entry?: Entry) => {
      let change = entry && pending.get(entry.key)
      if (change?.from == to.href) return change.to
    }
    read = () => {
      let to = here()
      return queued(to, entryOf(history.state)) ?? to
    }
    let flush = (saveScroll = false) => {
      cancel?.()
      cancel = undefined
      let entry = entryOf(history.state)
      if (!current || entry?.key != current.key) return
      let to = here(), next = queued(to, entry)
      let point = saveScroll ? where() : current.scroll
      if (
        !next && point[0] == current.scroll[0] && point[1] == current.scroll[1]
      ) {
        return
      }
      current = { key: current.key, scroll: point }
      write(next ?? to, current, true)
      pending.delete(current.key)
    }
    let schedule = () => {
      if (cancel) return
      let delay = lastReplace + REPLACE_INTERVAL - clock.now()
      if (delay > 0) cancel = clock.after(delay, () => flush())
      else flush()
    }
    let render = (to: URL, position?: Point) => {
      seen = to
      let result = draw(view(to))
      let restored = () => {
        if (seen != to || gone.signal.aborted) return
        if (position) {
          let surface = scroll() ?? win
          surface.scrollTo({
            left: position[0],
            top: position[1],
            behavior: 'instant',
          })
        } else if (to.hash) {
          let id = to.hash.slice(1)
          try {
            id = decodeURIComponent(id)
          } catch { /* An invalid escape can be part of an HTML id. */ }
          doc.getElementById(id)?.scrollIntoView()
        }
      }
      if (result) void result.then(restored)
      else restored()
    }
    let show = () => {
      let to = here()
      if (!inside(to, base)) return
      let entry = entryOf(history.state)
      let next = queued(to, entry)
      to = next ?? to
      if (seen?.href == to.href && current?.key == entry?.key) return
      remember()
      cancel?.()
      cancel = undefined
      let route = canonical(to)
      let legacy = route !== to
      to = route
      let saved = entry && (positions.get(entry.key) ?? entry.scroll)
      current = entry ?? { key: crypto.randomUUID(), scroll: top }
      if (!entry || legacy) {
        write(to, current, true)
        pending.delete(current.key)
      } else if (next) schedule()
      history.scrollRestoration = 'manual'
      let sameView = seen?.pathname == to.pathname &&
        seen.search == to.search && !legacy
      if (sameView && to.hash && !saved) {
        // The browser follows ordinary document fragments itself.
        seen = to
        return
      }
      render(to, saved ?? (to.hash ? undefined : top))
    }
    let save = () => flush(true)
    let move = (to: URL, { replace = false, keepScroll = replace }: Move) => {
      let from = here(), entry = entryOf(history.state)
      if (to.href == (queued(from, entry) ?? from).href) return false
      remember()
      let position = keepScroll ? where() : top
      if (replace && current && entry?.key == current.key) {
        current = { key: current.key, scroll: position }
        pending.set(current.key, { from: from.href, to })
        schedule()
      } else {
        if (!replace) save()
        current = { key: crypto.randomUUID(), scroll: position }
        write(to, current, replace)
      }
      render(to, to.hash && !keepScroll ? undefined : position)
      return true
    }
    let follow = (event: MouseEvent) => {
      if (
        event.defaultPrevented || event.button || event.metaKey ||
        event.ctrlKey || event.shiftKey || event.altKey
      ) return
      let link = (event.target as Element | null)?.closest?.(
        'a[data-route][href]',
      ) as HTMLAnchorElement | null | undefined
      if (
        !link || link.hasAttribute('download') ||
        (link.target && link.target != '_self')
      ) return
      let to = parseUrl(link.getAttribute('href')!, base)
      if (!to || !inside(to, base)) return
      event.preventDefault()
      move(normalize(to), {})
    }

    active = move
    win.addEventListener('popstate', show, listening)
    win.addEventListener('hashchange', show, listening)
    win.addEventListener('pagehide', save, listening)
    doc.addEventListener('click', follow, listening)
    show()
    return () => {
      flush()
      gone.abort()
      active = undefined
      read = here
      history.scrollRestoration = restoration
    }
  }

  return { current, href, go, start }
}
