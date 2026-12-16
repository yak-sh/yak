/** The site's search box, including on public pages and after frame swaps. @module */
import { inPage } from '@yaks/ui/in-page'
import { type Destination, jump } from '@yaks/ux/jump'
import { palette } from '@yaks/ux/palette'
import { bindPalette } from '@yaks/ux/palette-keys'
import { SEARCH } from './site-nav.ts'

let read = async (source: string, q = '', signal?: AbortSignal) => {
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
  let rows = await response.json() as Destination[]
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
    return [{ title, href, group: 'On this page' }]
  })

if (inPage()) {
  let search = jump([
    { list: () => pageLinks(document) },
    ...['pages', 'directory', 'connections'].map((name) => ({
      list: () => read(name),
    })),
    ...['work', 'listings'].map((name) => ({
      find: (q: string, signal: AbortSignal) => read(name, q, signal),
    })),
  ])
  bindPalette(document, palette(document, search))
}
