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
      state.folding != was.folding || state.current != was.current
    ) {
      client.mutate([{ entity: { eid: id(person) }, Sidebar: state }])
    }
    present(side, state)
    return state
  }
  let current = (e: Event) => {
    let side = root(doc)
    if (side) change(side, { current: (e as CustomEvent<string>).detail })
  }
  let choosing = (e: Event) => {
    let side = root(doc)
    if (!side) return
    let to = (e as CustomEvent<URL>).detail
    let link = destination(side, to, true)
    if (link) change(side, { current: link })
  }
  let preparing = (e: Event) => {
    let { page, to } = (e as CustomEvent<Preparing>).detail
    let side = root(page)
    if (side) change(side, { current: destination(side, to), folding: false })
  }
  let restore = () => {
    let side = root(doc)
    if (side) {
      change(side, {
        ...opening(side, win),
        current: destination(side, win.location),
        folding: false,
      })
    }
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
    if (person) {
      let { collapsed, shut } = state
      try {
        win.localStorage.setItem(
          'yak:sidebar:' + person,
          JSON.stringify({ collapsed, shut }),
        )
      } catch { /* Server persistence also works with storage disabled. */ }
    }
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
  restore()
  doc.addEventListener(SELECT, current)
  doc.addEventListener(CHOOSING, choosing)
  doc.addEventListener(PREPARING, preparing)
  doc.addEventListener('submit', toggle)
  win.addEventListener('pageshow', pageshow)
  return () => {
    doc.removeEventListener(SELECT, current)
    doc.removeEventListener(CHOOSING, choosing)
    doc.removeEventListener(PREPARING, preparing)
    doc.removeEventListener('submit', toggle)
    win.removeEventListener('pageshow', pageshow)
  }
}
