/** A page's sheets, opened by links naming a fragment. @module */
import { openOverlay, overlays } from './overlays.ts'

type Window = Pick<
  globalThis.Window,
  'location' | 'performance' | 'addEventListener'
>

/** Replace the fragment in place and dismiss a sheet through the same
 * stack as dialogs and menus. Back never opens a sheet. */
export let panes = (doc: Document, win: Window): void => {
  overlays(doc)
  let { location, performance } = win
  let close = () => location.replace('#')
  let links = () => [...doc.querySelectorAll<HTMLAnchorElement>('a[data-pane]')]
  let hashOf = (link: HTMLAnchorElement) =>
    new URL(link.href, location.href).hash
  let held: HTMLElement | null = null
  let drop: (() => void) | undefined

  let sync = (hash: string, opener?: HTMLAnchorElement) => {
    let link = opener ?? links().find((link) => hashOf(link) == hash)
    let pane = link && hash ? doc.getElementById(hash.slice(1)) : null
    if (pane == held) return
    drop?.()
    held = pane
    drop = pane
      ? openOverlay(pane, close, {
        opener: link,
        shown: () => location.hash == hash,
      })
      : undefined
  }
  doc.addEventListener('click', (e) => {
    let link = (e.target as Element)?.closest<HTMLAnchorElement>('a[data-pane]')
    if (
      !link || e.defaultPrevented || e.button > 0 || e.metaKey || e.ctrlKey ||
      e.shiftKey || e.altKey
    ) return
    e.preventDefault()
    let hash = hashOf(link)
    location.replace(hash || '#')
    sync(hash, link)
  })
  win.addEventListener('hashchange', () => sync(location.hash))
  win.addEventListener('pageshow', (e) => {
    let back = e.persisted ||
      (performance.getEntriesByType(
          'navigation',
        )[0] as PerformanceNavigationTiming)
          ?.type == 'back_forward'
    if (
      back && links().some((link) => hashOf(link) == location.hash) &&
      location.hash
    ) close()
    sync(location.hash)
  })
  sync(location.hash)
}
