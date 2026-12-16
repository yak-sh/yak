/**
 * A navigable modal: a modal with an address of its own. Opening it pushes
 * one history entry whose address reopens it; Back closes it; closing it
 * any other way (its close button, Escape, a press beside it) takes that
 * entry back, so entries never pile up. The entry a close leaves behind is
 * made the page's own again first, so Forward onto it shows the page and
 * never reopens the modal. A modal shown because its address was loaded
 * has no entry of its own to go back from, so closing it replaces the
 * address instead. Returning to the entry under it keeps the page where
 * the reader left it: the browser restores no scroll of its own there.
 *
 * The address names the modal in its fragment, `#name=value`, so the
 * server and the page navigator see the page it stands over. Each entry's
 * state names every navigable modal open there, so one opened over another
 * (a picture in an entity's detail) closes alone.
 *
 * ```ts
 * import { equal } from '@yaks/testing'
 * import { fragment, named } from '@yaks/ui/navigable'
 * equal(fragment('picture', '/a b.png'), '#picture=/a%20b.png')
 * equal(named('#picture=/a%20b.png', 'picture'), '/a b.png')
 * equal(named('#invite', 'picture'), undefined)
 * ```
 *
 * @module
 */

type Win =
  & Pick<Window, 'history' | 'location' | 'addEventListener'>
  & Partial<Pick<Window, 'removeEventListener'>>

/** A navigable modal's hold on the history, from `navigable`. */
export type Navigable = {
  /** It now shows `value`: the first time pushes its entry, after that
   * replaces it (a picture stepped to the next). */
  opened(value: string): void
  /** It closed by its own control: its entry is taken back, or its address
   * replaced where it has none. A promise that settles once the history has
   * moved, where it moves later; nothing where it is done. */
  closed(): Promise<void> | undefined
  /** It closed as the page left: the history is the navigator's. */
  forget(): void
  /** What it shows, while it is open. */
  showing(): string | undefined
  /** Show what the address names, as the page loads. */
  start(): void
  /** Stop listening to the history. */
  stop(): void
}

let STATE = 'yakModals'

/** The address fragment naming `name` showing `value`, its slashes kept
 * as they read. */
export let fragment = (name: string, value: string): string =>
  `#${name}=${encodeURIComponent(value).replaceAll('%2F', '/')}`

/** What `hash` names `name` showing, if it names it. */
export let named = (hash: string, name: string): string | undefined => {
  let prefix = `#${name}=`
  if (!hash.startsWith(prefix)) return
  try {
    return decodeURIComponent(hash.slice(prefix.length))
  } catch {
    return
  }
}

/** How a modal's value stands in an address, where it is not the
 * fragment's `#name=value` (a page whose dialogs its own links name). */
export type Address = {
  /** What `location` names the modal showing, if it names it. */
  read: (location: At) => string | undefined
  /** The address, path on, showing `value` over the page at `location`. */
  at: (value: string, location: At) => string
  /** The address, path on, of the page under the modal at `location`. */
  under: (location: At) => string
}

/** Where a page is: its location, or a URL. */
export type At = Pick<URL, 'href' | 'pathname' | 'search' | 'hash'>

let page = (l: At) => l.pathname + l.search

/** The address naming `name` in its fragment, `#name=value`. */
export let inFragment = (name: string): Address => ({
  read: (l) => named(l.hash, name),
  at: (value, l) => page(l) + fragment(name, value),
  under: page,
})

type Held = Record<string, string>
let object = (state: unknown): Record<string, unknown> =>
  state && typeof state == 'object' ? state as Record<string, unknown> : {}
let held = (state: unknown): Held => (object(state)[STATE] ?? {}) as Held

/** Give the modal `name` an address in `win`'s history: `show` opens it on
 * a value the history arrives at, `hide` closes it when the history leaves
 * it (Back). Call `start` once both can run. Its address is its fragment's
 * unless `address` says otherwise. */
export let navigable = (
  win: Win,
  name: string,
  { show, hide }: { show: (value: string) => void; hide: () => void },
  address: Address = inFragment(name),
): Navigable => {
  let { history, location } = win
  // A window without a history (a test's document) has no address to keep.
  if (!history || !location) {
    let none = () => {}
    return {
      opened: none,
      closed: () => undefined,
      forget: none,
      showing: () => undefined,
      start: none,
      stop: none,
    }
  }
  // The value its entry names, while it is open; whether this page pushed
  // that entry, and the address it was opened over.
  let here: string | undefined
  let pushed = false
  let from = ''
  let moved: (() => void) | undefined
  // The scroll restoration of the entry under its own, while the history
  // is away from it.
  let under: ScrollRestoration | undefined
  let write = (open: Held, at: string, push = false) => {
    let state = { ...object(history.state), [STATE]: open }
    if (!push) return history.replaceState(state, '', at)
    // The entry left behind restores no scroll: the page may have moved
    // under the modal, and Back only closes it.
    let mode = history.scrollRestoration
    history.scrollRestoration = 'manual'
    history.pushState(state, '', at)
    history.scrollRestoration = mode
    under = mode
  }
  let popped = () => {
    let done = moved
    moved = undefined
    if (under && held(history.state)[name] === undefined) {
      history.scrollRestoration = under
      under = undefined
    }
    done?.()
    let value = held(history.state)[name]
    if (value === here) return
    here = value
    pushed = false
    if (value === undefined) hide()
    else {
      from = address.under(location)
      show(value)
    }
  }
  win.addEventListener('popstate', popped)
  return {
    opened: (value) => {
      if (here === value) return
      let open = { ...held(history.state), [name]: value }
      let at = address.at(value, location)
      if (here === undefined) {
        from = location.pathname + location.search + location.hash
        pushed = true
      }
      write(open, at, here === undefined)
      here = value
    },
    closed: () => {
      if (here === undefined) return
      here = undefined
      let open = { ...held(history.state) }
      delete open[name]
      write(open, from)
      if (!pushed) return
      pushed = false
      return new Promise<void>((done) => {
        moved = done
        history.back()
        // A history that never answers (a page leaving) holds nothing up.
        setTimeout(() => {
          if (moved == done) moved = undefined
          done()
        }, 500)
      })
    },
    forget: () => {
      here = undefined
      pushed = false
    },
    showing: () => here,
    start: () => {
      let value = held(history.state)[name] ?? address.read(location)
      if (value === undefined || value === here) return
      here = value
      pushed = false
      from = address.under(location)
      show(value)
    },
    stop: () => win.removeEventListener?.('popstate', popped),
  }
}
