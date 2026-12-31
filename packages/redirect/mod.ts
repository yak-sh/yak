/**
 * Sending bare domains on to another name (example.com to www.example.com),
 * path and query kept. The list of names is fetched from the host they belong
 * to and a copy kept, so visitors are sent on while that host is down.
 *
 * @module
 */
import { type Clock, system } from '@yaks/fp'

/** Each name sent on, and the name it goes to. */
export type Names = Record<string, string>

/** Where the list comes from and where its copy is kept. */
export type Ports = {
  /** the list as its host has it now */
  fetch: () => Promise<unknown>
  /** the kept copy, or undefined where there is none */
  read: () => Promise<unknown>
  keep: (names: Names) => Promise<void>
  /** a fetch or a keep that failed, which leaves the names as they were */
  failed: (error: unknown) => void
}

let plain = (name: string): string => name.toLowerCase().replace(/[.]$/, '')

let HOST = /^(?=.{1,253}$)([a-z0-9]([a-z0-9-]*[a-z0-9])?[.])+[a-z0-9-]+$/

/// listed({ 'Ada.com.': 'www.ada.com' }) -> { 'ada.com': 'www.ada.com' }
/** A list as it was given, or an error where it is none. A name sent to itself,
 * or to one that is itself sent on, would go round. */
export let listed = (given: unknown): Names => {
  if (!given || typeof given != 'object' || Array.isArray(given)) {
    throw new Error('redirect: not a list of names')
  }
  let names: Names = Object.fromEntries(
    Object.entries(given).map(([from, to]) => [plain(from), plain(String(to))]),
  )
  for (let [from, to] of Object.entries(names)) {
    if (!HOST.test(from) || !HOST.test(to) || Object.hasOwn(names, to)) {
      throw new Error(`redirect: ${from} cannot be sent to ${to}`)
    }
  }
  return names
}

/** The names sent on: `load` takes the kept copy, `refresh` the host's list. */
export type Held = {
  to: (name: string) => string | undefined
  /** every name sent on */
  all: () => string[]
  load: () => Promise<void>
  refresh: () => Promise<void>
}

/** The names, starting with none. A list that cannot be had, cannot be read or
 * is suddenly empty changes nothing. */
export let held = (p: Ports): Held => {
  let names: Names = {}
  let kept = '{}'
  return {
    to: (name) => {
      let at = plain(name)
      return Object.hasOwn(names, at) ? names[at] : undefined
    },
    all: () => Object.keys(names),
    load: async () => {
      try {
        let copy = await p.read()
        if (copy === undefined) return
        names = listed(copy)
        kept = JSON.stringify(names)
      } catch (error) {
        p.failed(error)
      }
    },
    refresh: async () => {
      try {
        let next = listed(await p.fetch())
        let text = JSON.stringify(next)
        if (text == kept) return
        if (text == '{}') throw new Error('redirect: the list came back empty')
        names = next
        await p.keep(next)
        kept = text
      } catch (error) {
        p.failed(error)
      }
    },
  }
}

/** The query mark a visitor sent round again carries. The page it reaches takes
 * it out of the address. */
export let AGAIN = 'yak-again'

let BEEN = 'yak-sent=1'

/// marked('?q=%2Fz', 'k3') -> '?q=%2Fz&yak-again=k3'
/// marked('?yak-again=k2', 'k3') -> '?yak-again=k3'
/** A query with its mark, the rest of it as it was written. */
export let marked = (search: string, mark: string): string =>
  '?' + [
    ...search.slice(1).split('&').filter((s) => s && s.split('=')[0] != AGAIN),
    `${AGAIN}=${mark}`,
  ].join('&')

/** What a visitor to a name is answered: the same path and query at the name it
 * goes to.
 *
 * A site that used to send www to the bare name for good left that in its
 * visitors' browsers, for each exact URL. Such a browser comes straight back
 * here, which the short cookie shows, so it is sent to a URL it has never
 * asked for. The answer here is temporary and never kept, so no browser
 * remembers it the same way. */
export let sent = (
  req: Request,
  to: Held['to'],
  clock: Pick<Clock, 'now'> = system,
): Response => {
  let url = new URL(req.url)
  let next = to(url.hostname)
  if (!next) return new Response('Nothing is at this address.', { status: 404 })
  let been = (req.headers.get('cookie') ?? '').split(/; */).includes(BEEN)
  let search = been ? marked(url.search, clock.now().toString(36)) : url.search
  return new Response(null, {
    status: 307,
    headers: {
      location: `https://${next}${url.pathname}${search}`,
      'cache-control': 'no-store',
      'set-cookie': `${BEEN}; Max-Age=10; Path=/; HttpOnly; SameSite=Lax`,
    },
  })
}

/** Whether a certificate may be asked for, as Caddy's `ask` does:
 * `?domain=example.com`, answered 200 for a name on the list. */
export let allowed = (req: Request, to: Held['to']): Response => {
  let name = new URL(req.url).searchParams.get('domain') ?? ''
  return new Response(null, { status: to(name) ? 200 : 404 })
}
