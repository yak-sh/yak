/** The site's search box, including on public pages and after frame swaps. @module */
import { caught } from '@yaks/client/caught'
import { inPage } from '@yaks/ui/in-page'
import { type Choice, type Destination, jump } from '@yaks/ux/jump'
import { palette } from '@yaks/ux/palette'
import { bindPalette } from '@yaks/ux/palette-keys'
import { openInvite } from './open-invite.ts'
import { managed, managePath, spaced, talkPath } from '@yaks/platform/routes'
import { SEARCH } from './site-nav.ts'

let request = async (source: string, q = '', signal?: AbortSignal) => {
  let response = await fetch(
    SEARCH + '?' + new URLSearchParams({ source, q }),
    {
      signal,
      cache: 'no-store',
    },
  )
  if (!response.ok) {
    throw new Error(`Search ${source} failed (${response.status})`)
  }
  return response
}

let invite = managePath('invite')
let updates = talkPath('updates')

/** Keep the location to navigate to, but don't count a sidebar's space
 * selection, an excerpt's query or its scroll position as a new target. */
export let destinationKey = (href: string, base: URL): string => {
  let url = new URL(href, base)
  if (url.origin != base.origin) return url.href
  if (url.pathname == updates) url.searchParams.delete('in')
  if (url.hash.startsWith('#u-')) url.searchParams.delete('q')
  if (url.hash.startsWith('#row-')) url.searchParams.delete('from')
  return url.pathname + url.search + url.hash
}

let currentSpace = (doc: Document) => {
  let path = doc.location.pathname
  let page = managed(path) ?? spaced(path)
  return page && 'space' in page
    ? page.space
    : doc.querySelector<HTMLElement>('[data-space-choice][aria-current=true]')
      ?.dataset.spaceChoice
}

let read = async (source: string, q = '', signal?: AbortSignal) => {
  let response = await request(source, q, signal)
  let rows = await response.json() as Destination[]
  if (source == 'pages') {
    for (let row of rows) {
      if (row.href == invite) {
        row.run = () => {
          if (!openInvite(document)) location.assign(invite)
        }
      }
      if (row.href == updates) {
        let slug = currentSpace(document)
        if (slug) row.href += '?' + new URLSearchParams({ in: slug })
      }
    }
  }
  return response.headers.has('x-yak-partial')
    ? { rows, partial: true as const }
    : rows
}

/** The navigation on screen can answer before the first read. The directory
 * supplies apps and their Edit actions. Sidebar shortcuts to those editors
 * carry the current conversation, so their addresses vary from page to page. */
export let pageLinks = (doc: Document): Destination[] =>
  [...doc.querySelectorAll<HTMLAnchorElement>(
    '.Sidebar .SideNav_Link[href], .Top .Nav_Link[href], .Toolbar .Tabs_Tab[href], .Contents a[href]',
  )].flatMap((a) => {
    if (
      a.closest('[hidden], [inert]') ||
      a.matches('[data-side-app], [data-signed] .Nav_SignIn')
    ) return []
    let title = (a.querySelector('.SideNav_Label') ?? a).textContent?.trim()
    let href = a.getAttribute('href')
    if (
      !title || !href || href == '#' || !/^(?:\/(?![\/\\])|#|\?)/.test(href)
    ) return []
    return [{ title, href, group: 'Page' }]
  })

let key = (href: string) => destinationKey(href, new URL(document.URL))

let remember = async (q: string, row: Destination) => {
  let response = await fetch(SEARCH, {
    method: 'POST',
    body: new URLSearchParams({ q, href: key(row.href) }),
    keepalive: true,
  })
  if (!response.ok) {
    throw new Error(`Saving search choice failed (${response.status})`)
  }
}

if (inPage()) {
  let search = jump(
    [
      { list: () => pageLinks(document) },
      ...['pages', 'directory', 'connections'].map((name) => ({
        list: () => read(name),
      })),
      ...['work', 'listings'].map((name) => ({
        find: (q: string, signal: AbortSignal) => read(name, q, signal),
      })),
    ],
    undefined,
    {
      key,
      current: () => currentSpace(document),
      choices: async () =>
        (await request('choices')).json() as Promise<Choice[]>,
    },
  )
  bindPalette(
    document,
    palette(document, search, (q, row) => {
      remember(q, row).catch((e) => caught(e, 'palette.choice'))
    }),
  )
}
