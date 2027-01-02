/** An Operator chat framed beside a page, an app’s or a browser extension’s side panel’s, and the page’s context. @module */

import { parseUrl } from '@yaks/fp'
import { snapshotScale } from '@yaks/feedback/limits'
import { derivedEid } from '@yaks/graph/identity'
import { minted } from '@yaks/graph'
import { screenId } from '@yaks/extension/wire'
export { snapshotScale }

export let PANEL = '/_operator-panel'
export let PANEL_START = '/operator/panel'
export { PANEL_HOME } from '@yaks/platform/routes'

/** The query word that has an app's page open with its chat showing. */
export let CHAT_OPEN = '_yak_chat'

/** The address of the app at `app` with its chat showing.
 *
 * ```ts
 * import { equal } from '@yaks/testing'
 * import { chatShowing } from '@yaks/operator/operator-panel'
 * equal(chatShowing('https://ana.yaks.app/notes/'), 'https://ana.yaks.app/notes/?_yak_chat=1')
 * ```
 */
export let chatShowing = (app: string): string => {
  let url = new URL(app)
  url.searchParams.set(CHAT_OPEN, '1')
  return url.href
}

/** A person's content conversation for one app. */
export let CONTENT_CHAT = 'app-content'
export let contentThread = (
  space: string,
  app: string,
  person: string,
): string => derivedEid(`operator-content|${space}|${app}|${person}`)
/** The name each message between the frame and its parent carries: an app's
 * page, or the yaks.app extension's side panel, whose half of them is
 * @yaks/extension/frame. */
export { FRAME as PANEL_MESSAGE } from '@yaks/extension/frame'
export { SNAPSHOT_BYTES } from '@yaks/feedback/limits'

/** Why the panel shows no chat: its session ended (`signin`), the person
 * opened it signed out (`signedout`), it could not connect, or its ticket is
 * spent (`restore`). */
export type PanelProblem = 'signin' | 'signedout' | 'connect' | 'restore'

/** How long before its ticket's time the panel asks for a new one, in ms. */
export let RENEW_EARLY = 60_000

/** The panel's fetch, carrying its ticket. A ticket is spent once its time
 * comes, by the clock rather than a timer a sleeping computer holds back, or
 * once the store refuses it (401): `spent` runs before the request in the
 * first case and after it in the second. */
export let ticketed = (
  ticket: string,
  until: number,
  spent: () => void,
  // The async page reporter can wrap fetch after the panel mounts. Use the
  // current fetch so it can distinguish an interrupted request from a bug.
  send: typeof fetch = (...args) => globalThis.fetch(...args),
  now = Date.now,
): {
  due: () => boolean
  fetch: (at: string | Request, init?: RequestInit) => Promise<Response>
} => {
  let due = () => now() >= until * 1000 - RENEW_EARLY
  let ticketFetch = async (at: string | Request, init: RequestInit = {}) => {
    if (due()) spent()
    let headers = new Headers(
      init.headers ?? (at instanceof Request ? at.headers : undefined),
    )
    headers.set('authorization', 'Bearer ' + ticket)
    let response = await send(at, { credentials: 'omit', ...init, headers })
    if (response.status == 401) spent()
    return response
  }
  return { due, fetch: ticketFetch }
}

/** What a page carries beside the person's words. Only the summary goes to
 * the model. The id routes its tools to that page's socket. */
export let screenOf = (
  value: unknown,
): { id: string; summary: string } | undefined => {
  if (!value || typeof value != 'object') return
  let { id, summary } = value as Record<string, unknown>
  let screen = screenId(id)
  if (screen && typeof summary == 'string') {
    return { id: screen, summary: summary.trim().slice(0, 240) }
  }
}

export type PageContext = {
  page: string
  title: string
  screen?: { id: string; summary: string }
  section?: string
  selection?: string
  element?: string
  release?: number
  /** The open draft of the app the page shows (@yaks/platform/draft-frame). */
  draft?: string
  viewport?: { width: number; height: number; device: string; theme: string }
  scroll?: { x: number; y: number }
  headings?: string[]
  surroundings?: string
  pointer?: string
  focus?: string
  /** What the person pressed and the page showed them, its failed asks and
   * console errors, latest last (@yaks/tracker page.js `crumb`). */
  trail?: string[]
  recentPages?: string[]
  screenshot?: string
  sameAs?: string
}

/** What the picture a page takes of itself is marked with among a message's
 * files, apart from the files the person chose: the page's title, else the
 * app's slug (@yaks/blob/attachment `Attached.captured`).
 *
 * ```ts
 * import { capturedOf } from '@yaks/operator/operator-panel'
 * import { equal } from '@yaks/testing'
 * equal(capturedOf({ title: 'Recipes' }, 'recipes'), 'Recipes')
 * equal(capturedOf({ title: '' }, 'recipes'), 'recipes')
 * ```
 */
export let capturedOf = (page: Pick<PageContext, 'title'>, app = ''): string =>
  page.title || app || 'Page'

/** The picture of `page` of the app `app` a message carries, at the size it
 * is made on a screen of `ratio` device pixels to one, before it is made.
 * None where the page did not say its size. */
export let pictured = (
  page: PageContext,
  ratio = 1,
  app = '',
): {
  name: string
  mime: string
  width: number
  height: number
  captured: string
} | null => {
  if (!page.viewport) return null
  let { width, height } = page.viewport
  let scale = snapshotScale(ratio)
  return {
    name: SNAPSHOT,
    mime: 'image/jpeg',
    width: Math.round(width * scale),
    height: Math.round(height * scale),
    captured: capturedOf(page, app),
  }
}

/** What the picture of a page is called among a message's files. */
export let SNAPSHOT = 'Page snapshot.jpg'

/** Bound the context a panel's parent supplies before drawing it or keeping
 * it with a turn. An app's page is on the app's `origin`, over https; a tab
 * the person lends from their browser (@yaks/extension) is on any web page,
 * which `origin` null takes.
 *
 * ```ts
 * import { pageContext } from '@yaks/operator/operator-panel'
 * import { equal } from '@yaks/testing'
 * let page = { page: 'http://example.com/a', title: 'A' }
 * equal(pageContext(page, 'https://a.yaks.app'), null)
 * equal(pageContext(page, null)?.page, 'http://example.com/a')
 * equal(pageContext({ page: 'chrome://newtab/' }, null), null)
 * ```
 */
export let pageContext = (
  given: unknown,
  origin: string | null,
): PageContext | null => {
  if (!given || typeof given != 'object') return null
  let value = given as Record<string, unknown>
  if (typeof value.page != 'string' || value.page.length > 2000) return null
  let address = parseUrl(value.page)
  let web = address?.protocol == 'https:' ||
    origin == null && address?.protocol == 'http:'
  if (!address || !web || origin != null && address.origin != origin) {
    return null
  }
  let text = (name: string, length: number) =>
    typeof value[name] == 'string' ? value[name].trim().slice(0, length) : ''
  let words = (raw: unknown, count: number, length: number) =>
    Array.isArray(raw)
      ? raw.filter((v): v is string => typeof v == 'string')
        .slice(0, count).map((v) => v.slice(0, length))
      : []
  let box = (raw: unknown) =>
    raw && typeof raw == 'object' ? raw as Record<string, unknown> : {}
  let int = (raw: unknown) =>
    typeof raw == 'number' && Number.isSafeInteger(raw) ? raw : 0
  let viewport = box(value.viewport)
  let scroll = box(value.scroll)
  let width = int(viewport.width), height = int(viewport.height)
  let headings = words(value.headings, 4, 100)
  // A page loaded before the trail was named sends it as `errors`.
  let trail = words(value.trail ?? value.errors, 12, 170)
  let recentPages = words(value.recentPages, 4, 140)
  let section = text('section', 200)
  let selection = text('selection', 800)
  let element = text('element', 200)
  let surroundings = text('surroundings', 200)
  let pointer = text('pointer', 160)
  let focus = text('focus', 160)
  let screenshot = text('screenshot', 100)
  let screen = screenOf(value.screen)
  let sameAs = text('sameAs', 36)
  let draft = text('draft', 36)
  if (sameAs && /^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i.test(sameAs)) {
    return {
      page: address.href,
      title: '',
      sameAs,
      ...screen ? { screen } : {},
    }
  }
  return {
    page: address.href,
    title: text('title', 200),
    ...screen ? { screen } : {},
    ...section ? { section } : {},
    ...selection ? { selection } : {},
    ...element ? { element } : {},
    ...surroundings ? { surroundings } : {},
    ...pointer ? { pointer } : {},
    ...focus ? { focus } : {},
    ...width > 0 && height > 0
      ? {
        viewport: {
          width,
          height,
          device: viewport.device == 'phone' ? 'phone' : 'desktop',
          theme: viewport.theme == 'dark' ? 'dark' : 'light',
        },
      }
      : {},
    ...value.scroll ? { scroll: { x: int(scroll.x), y: int(scroll.y) } } : {},
    ...headings.length ? { headings } : {},
    ...trail.length ? { trail } : {},
    ...recentPages.length ? { recentPages } : {},
    ...screenshot ? { screenshot } : {},

    ...typeof value.release == 'number' && Number.isSafeInteger(value.release)
      ? { release: value.release }
      : {},
    ...minted(draft) ? { draft } : {},
  }
}

/** The path beneath an app's mount (`/<app>/`) that a page address is at:
 * `recipes/x?y=1` for `https://space.yaks.app/app/recipes/x?y=1`, `''` at
 * the mount, undefined beyond it. */
export let appPath = (page: string, app: string): string | undefined => {
  let url = parseUrl(page)
  let mount = `/${app}/`
  if (!url || !url.pathname.startsWith(mount)) return undefined
  let rest = url.pathname.slice(mount.length)
  if (rest.startsWith('/')) return undefined
  return rest + url.search
}

/** The full Operator chat `chat` with the app's page at `path` open beside
 * it (`page`), as the address the panel's header opens. */
export let fullChatAt = (chat: string, path?: string): string => {
  let url = new URL(chat, 'https://yaks.app')
  if (path != null) url.searchParams.set('page', path)
  return url.pathname + url.search
}
