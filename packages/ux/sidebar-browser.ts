/** One sidebar per person in the tab's graph. The navigator asks it before
 * swapping a page, and a view drawn in place names its own link. */
import type { Client } from '@yaks/client'
import { derivedEid } from '@yaks/graph/identity'
import { CHOOSING, PREPARING, type Preparing } from '@yaks/ui/navigate'
import { destination, opening, present, type Sidebar } from './sidebar.ts'

type Graph = Pick<Client, 'ent' | 'mutate'>
type Send = (form: HTMLFormElement, body: URLSearchParams) => Promise<boolean>

let id = (person: string) => derivedEid('Sidebar|' + person)

/** The choice for a region drawn again as its rows change. */
export let sidebar = (graph: Graph, person: string): Sidebar | undefined =>
  graph.ent(id(person))?.Sidebar as Sidebar | undefined

let SELECT = 'yak-sidebar-select'
/** A view already on the page can have a canonical link of its own. */
export let chooseSideLink = (doc: Document, href: string): void => {
  doc.dispatchEvent(new doc.defaultView!.CustomEvent(SELECT, { detail: href }))
}

let post: Send = async (form, body) => {
  try {
    let answer = await fetch(form.action, {
      method: 'POST',
      body,
      keepalive: true,
    })
    if (answer.ok) return true
    throw Error('Saving the sidebar returned ' + answer.status)
  } catch (error) {
    globalThis.reportError?.(error)
    return false
  }
}

let root = (doc: Document) =>
  doc.querySelector<HTMLElement>('[data-sidebar]') ??
    doc.querySelector<HTMLElement>('form[data-side]')?.closest<HTMLElement>(
      '.Shell',
    )

/** Bind once per document, including the views it will mount later. */
export let bindSidebar = (
  doc: Document,
  graph: (person: string) => Graph,
  send: Send = post,
): () => void => {
  let win = doc.defaultView!
  let change = (side: HTMLElement, patch: Partial<Sidebar>) => {
    let person = side.dataset.sidebar ?? ''
    let client = graph(person)
    let was = sidebar(client, person)
    let state = {
      ...was ?? { ...opening(side, win), current: destination(side) },
      ...patch,
    }
    if (
      state.shut == null &&
      side.closest('.Shell')?.querySelector('input[name=aside]')
    ) {
      state.shut = opening(side, win).shut
    }
    if (
      !was || state.collapsed != was.collapsed || state.shut != was.shut ||
      state.folding != was.folding || state.current != was.current ||
      state.open != was.open
    ) {
      client.mutate([{ entity: { eid: id(person) }, Sidebar: state }])
    }
    present(side, state)
    return state
  }
  // A page chosen in a group opens it. Closed on the page it holds, it stays
  // closed until another is chosen.
  let chosen = (side: HTMLElement, href: string): Partial<Sidebar> => {
    let person = side.dataset.sidebar ?? ''
    let was = sidebar(graph(person), person)
    let held = [...side.querySelectorAll('.SideNav_Tree .SideNav_Link')]
      .some((a) => a.getAttribute('href') == href)
    return {
      current: href,
      ...held && was?.current != href ? { open: true } : {},
    }
  }
  let keep = (person: string, { collapsed, shut, open }: Sidebar) => {
    if (!person) return
    try {
      win.localStorage.setItem(
        'yak:sidebar:' + person,
        JSON.stringify({ collapsed, shut, open }),
      )
    } catch { /* Server persistence also works with storage disabled. */ }
  }
  let current = (e: Event) => {
    let side = root(doc)
    if (side) change(side, chosen(side, (e as CustomEvent<string>).detail))
  }
  let choosing = (e: Event) => {
    let side = root(doc)
    if (!side) return
    let to = (e as CustomEvent<URL>).detail
    let link = destination(side, to, true)
    if (link) change(side, chosen(side, link))
  }
  let preparing = (e: Event) => {
    let { page, to } = (e as CustomEvent<Preparing>).detail
    let side = root(page)
    if (side) {
      change(side, { ...chosen(side, destination(side, to)), folding: false })
    }
  }
  // The current page's link, scrolled into view where the side is too short
  // to show it. A side that is not on screen stays as it is.
  let reveal = (side: HTMLElement) =>
    side.querySelector('.SideNav_Link[aria-current=page]')?.scrollIntoView?.({
      block: 'nearest',
      behavior: 'instant',
    })
  let restore = () => {
    let side = root(doc)
    if (side) {
      change(side, {
        ...opening(side, win),
        current: destination(side, win.location),
        folding: false,
      })
      reveal(side)
    }
  }
  // A phone's menu opens by the address.
  let hash = () => {
    let side = root(doc)
    if (side?.id && win.location.hash == '#' + side.id) reveal(side)
  }
  let pageshow = (e: PageTransitionEvent) => {
    if (e.persisted) restore()
  }
  // Serialize saves so two quick presses cannot reach the person's row
  // out of order. A failed save submits the original form as without JS.
  let writing: Promise<void> | undefined
  let toggle = (event: Event) => {
    if (event.defaultPrevented) return
    let form = (event.target as Element).closest<HTMLFormElement>(
      'form[data-side]',
    )
    let side = root(doc)
    if (!form || !side) return
    let field = form.querySelector<HTMLInputElement>(
      '[name=sidebar], [name=aside]',
    )
    if (!field) return
    event.preventDefault()
    let left = field.name == 'sidebar'
    let person = side.dataset.sidebar ?? ''
    let was = sidebar(graph(person), person) ?? opening(side, win)
    let patch = left
      ? { collapsed: !was.collapsed, folding: true }
      : { shut: !was.shut }
    let state = change(side, patch)
    keep(person, state)
    if (left) {
      let animations = side.getAnimations?.() ?? []
      Promise.allSettled(animations.map((a) => a.finished)).then(() => {
        if (side.isConnected && !side.getAnimations?.().length) {
          change(side, { folding: false })
        }
      })
    }
    let body = new URLSearchParams()
    for (let input of form.querySelectorAll<HTMLInputElement>('input[name]')) {
      body.set(input.name, input.value)
    }
    body.set(
      field.name,
      left
        ? state.collapsed ? 'collapsed' : 'open'
        : state.shut
        ? 'shut'
        : 'open',
    )
    let save = async () => {
      if (!await send(form, body) && form.isConnected && writing == pending) {
        field.value = body.get(field.name)!
        form.submit()
      }
    }
    let pending = writing = writing ? writing.then(save) : save()
    pending.finally(() => {
      if (writing == pending) writing = undefined
    })
  }
  // The toggle opens and closes a group in place. Its link opens it along
  // with the page, and unfolds a rail, which has no room for the tree.
  let press = (e: MouseEvent) => {
    let side = root(doc)
    let hit = (e.target as Element).closest?.(
      '.SideNav_Toggle, .SideNav_Group > .SideNav_Link',
    )
    if (!side || !hit || !side.contains(hit)) return
    let person = side.dataset.sidebar ?? ''
    if (hit.matches('.SideNav_Toggle')) {
      let open = hit.getAttribute('aria-expanded') != 'true'
      return keep(person, change(side, { open }))
    }
    if (e.button || e.metaKey || e.ctrlKey || e.shiftKey || e.altKey) return
    let state = change(side, { open: true })
    keep(person, state)
    if (state.collapsed && win.matchMedia?.('(min-width: 701px)').matches) {
      side.querySelector('[name=sidebar]')?.closest('form')?.dispatchEvent(
        new win.Event('submit', { bubbles: true, cancelable: true }),
      )
    }
  }
  restore()
  doc.addEventListener(SELECT, current)
  doc.addEventListener(CHOOSING, choosing)
  doc.addEventListener(PREPARING, preparing)
  doc.addEventListener('submit', toggle)
  doc.addEventListener('click', press)
  win.addEventListener('pageshow', pageshow)
  win.addEventListener('hashchange', hash)
  return () => {
    doc.removeEventListener(SELECT, current)
    doc.removeEventListener(CHOOSING, choosing)
    doc.removeEventListener(PREPARING, preparing)
    doc.removeEventListener('submit', toggle)
    doc.removeEventListener('click', press)
    win.removeEventListener('pageshow', pageshow)
    win.removeEventListener('hashchange', hash)
  }
}
