/** A sidebar's first paint and its live projection use the same functions.
 * They also run in kept pictures, before the page graph starts. */
import { script } from '@yaks/ui/script'

import { present, selectSideLink, type Sidebar } from '@yaks/ui/side-nav'
export { present, selectSideLink, type Sidebar }

/** Resolve an address in the new navigation tree. Nested pages can name a
 * parent tab on the server. A shell from another address has no such say. */
export let destination = (
  side: HTMLElement,
  to?: URL | Location,
  shell = false,
): string => {
  let links = side.querySelectorAll('.SideNav_Link[href]')
  let path = to && to.pathname + to.search
  for (let link of links) {
    if (link.getAttribute('href') == path) return path!
  }
  return shell
    ? ''
    : side.querySelector('[aria-current=page].SideNav_Link')?.getAttribute(
      'href',
    ) ?? ''
}

/** One synchronous copy of the person's last folds for the interval between
 * opening a document (including a saved picture) and connecting its graph. A
 * group holding the page at the address opens with it, however it was left. */
export let opening = (
  side: HTMLElement,
  win: Window,
): Pick<Sidebar, 'collapsed' | 'shut' | 'open'> => {
  let shell = side.closest('.Shell') ?? side
  let tree = side.querySelector('.SideNav_Tree')
  let state: Pick<Sidebar, 'collapsed' | 'shut' | 'open'> = {
    collapsed: side.classList.contains('Sidebar-rail'),
    shut: shell.querySelector('form[data-side] [name=aside]')
      ? shell.classList.contains('Shell-shut')
      : undefined,
    open: tree ? !tree.hasAttribute('hidden') : undefined,
  }
  let owner = side.dataset.sidebar
  if (owner) {
    try {
      let saved = JSON.parse(
        win.localStorage.getItem('yak:sidebar:' + owner) ?? '{}',
      )
      for (let name of ['collapsed', 'shut', 'open'] as const) {
        if (typeof saved[name] == 'boolean') state[name] = saved[name]
      }
    } catch { /* Storage can be disabled. The server supplied the folds. */ }
  }
  if (tree) {
    let path = win.location.pathname + win.location.search
    let kept = side.ownerDocument.documentElement.hasAttribute(
      'data-kept-shell',
    )
    for (let link of tree.querySelectorAll('.SideNav_Link[href]')) {
      if (
        link.getAttribute('href') == path ||
        !kept && link.getAttribute('aria-current') == 'page'
      ) state.open = true
    }
  }
  return state
}

/** Run after parsing the navigation, before measuring it. A morph is
 * prepared by the live graph instead. */
export let sidebarScript = (): string =>
  `{let s=document.querySelector('[data-sidebar]');if(s)(${
    script(present)
  })(s,{...(${script(opening)})(s,window),current:(${
    script(destination)
  })(s,location,document.documentElement.hasAttribute('data-kept-shell'))},${
    script(selectSideLink)
  })}`
