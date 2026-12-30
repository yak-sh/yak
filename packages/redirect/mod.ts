/**
 * Sending bare domains on to another name (example.com to www.example.com),
 * path and query kept. The list of names is fetched from the host they belong
 * to and a copy kept, so visitors are sent on while that host is down.
 *
 * @module
 */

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

/** What a visitor to a name is answered: the same path and query at the name it
 * goes to. Browsers keep the answer an hour, so a changed list is soon seen. */
export let sent = (req: Request, to: Held['to']): Response => {
  let url = new URL(req.url)
  let next = to(url.hostname)
  if (!next) return new Response('Nothing is at this address.', { status: 404 })
  return new Response(null, {
    status: 301,
    headers: {
      location: `https://${next}${url.pathname}${url.search}`,
      'cache-control': 'max-age=3600',
    },
  })
}

/** Whether a certificate may be asked for, as Caddy's `ask` does:
 * `?domain=example.com`, answered 200 for a name on the list. */
export let allowed = (req: Request, to: Held['to']): Response => {
  let name = new URL(req.url).searchParams.get('domain') ?? ''
  return new Response(null, { status: to(name) ? 200 : 404 })
}
