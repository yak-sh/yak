/**
 * A space's Apps page in the browser (D-475 step 5). The page is drawn from
 * the person's rows (./space-apps-view.ts), and here it is drawn again from
 * the tab's page graph as they move: an app made, renamed, deployed or trashed
 * elsewhere, an agent connected. A long list narrows as a person
 * types and orders as they pick, drawn again from the same rows, and the
 * address keeps what was asked, so a reload shows the same. Each copy button
 * puts its words on the clipboard.
 *
 * The view is `[data-view="apps"]`, saying what it draws for in
 * `data-apps-view` (`AppsView`).
 *
 * @module
 */
import { inPage } from '@yaks/ui/in-page'
import { searchFor } from '@yaks/ux/search'
import { fragment } from '@yaks/html/dom'
import type { Client, Watch } from '@yaks/client'
import { copying, shown } from '@yaks/ui/copy-browser'
import { leaving, morph, PAGE } from '@yaks/ui/navigate'
import { drawn, pageGraph } from './page-graph.ts'
import { AGENTS, agentsOf, agentsWords } from '@yaks/platform/agents'
import {
  appRepairs,
  listedOf,
  spaceApps,
  spaceAppsWords,
} from './space-apps.ts'
import { type AppsView, appsView } from './space-apps-view.ts'

/** The Apps view. */
export let VIEW = '[data-view="apps"]'

// The rows the page carried for its first paint stay as they are.
let KEPT = { leave: (n: Node) => (n as Element).localName == 'script' }

// What the search and the order ask, kept in the address: none where they
// ask nothing, and the order it opens in is not said.
let asked = (sift: AppsView['sift'], href: string) => {
  let to = new URL(href)
  for (let [key, value] of Object.entries(sift)) {
    if (value && !(key == 'sort' && value == 'changed')) {
      to.searchParams.set(key, value)
    } else to.searchParams.delete(key)
  }
  return to
}

/** Keep the Apps view `root` drawn from `graph`. The answer lets go of it
 * all. */
export let bindApps = (
  root: HTMLElement,
  graph: Pick<Client, 'watch'>,
  win: Pick<Window, 'location' | 'history'> = globalThis,
): () => void => {
  let view = JSON.parse(root.dataset.appsView!) as AppsView
  let space = view.space.eid
  let watches = {
    apps: graph.watch(spaceApps(space)),
    repairs: graph.watch(appRepairs(space)),
    agents: graph.watch(AGENTS),
  }
  // Each watch settles independently. Keep the page's answer for each
  // until its own first reply, including while a search is edited.
  let initial = drawn(view.person, root)?.rows
  let waiting = new Set(Object.values(watches))
  let read = (w: Watch) => {
    if (w.ready) waiting.delete(w)
    return initial && waiting.has(w) ? initial : w.value
  }
  let draw = (refresh = true) => {
    if (!watches.apps.ready && !initial) return
    let list = root.querySelector('#apps')
    let order = list && refresh
      ? new Map(
        [...list.querySelectorAll<HTMLElement>(':scope > [data-key]')]
          .map((row, i) => [row.dataset.key!, i]),
      )
      : undefined
    let next = root.cloneNode(false) as HTMLElement
    next.append(fragment(
      root.ownerDocument,
      appsView(view, {
        apps: listedOf(read(watches.apps), space, read(watches.repairs)),
        agents: agentsOf(read(watches.agents))?.length,
        order,
      }),
    ))
    morph(root, next, KEPT)
    shown(root)
  }
  let form = searchFor(root)
  let sift = (e: Event) => {
    if (e.type == 'submit') e.preventDefault()
    let input = e.target as HTMLInputElement
    if (e.currentTarget == root && input.name != 'sort') return
    view.sift = {
      q: form?.querySelector<HTMLInputElement>('[name=q]')?.value ?? '',
      sort: root.querySelector<HTMLSelectElement>('[name=sort]')?.value ??
        view.sift.sort,
    }
    win.history.replaceState(
      win.history.state,
      '',
      asked(view.sift, win.location.href),
    )
    draw(false)
  }
  let all = Object.values(watches)
  let off = all.map((w) => w.subscribe(() => draw()))
  root.addEventListener('input', sift)
  form?.addEventListener('input', sift)
  form?.addEventListener('submit', sift)
  let uncopy = copying(root)
  if (all.some((w) => w.ready)) draw()
  return () => {
    root.removeEventListener('input', sift)
    form?.removeEventListener('input', sift)
    form?.removeEventListener('submit', sift)
    uncopy()
    for (let stop of off) stop()
    for (let w of all) w.close()
  }
}

let start = (doc: Document = document) => {
  let bound = new Set<Element>()
  let each = () => {
    for (let root of doc.querySelectorAll<HTMLElement>(VIEW)) {
      if (bound.has(root)) continue
      bound.add(root)
      let { person } = JSON.parse(root.dataset.appsView!) as AppsView
      let stop = bindApps(
        root,
        pageGraph([spaceAppsWords, agentsWords], person),
      )
      leaving(doc).addEventListener('abort', () => {
        bound.delete(root)
        stop()
      }, { once: true })
    }
  }
  each()
  doc.addEventListener(PAGE, each)
}

if (inPage()) start()
