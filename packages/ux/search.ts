/** Search within a page of rows, including rows added during a search. @module */
import { prepare } from '@yaks/fts/terms'
import { hold, LEAVE } from '@yaks/ui/navigate'
import { searchFields } from '@yaks/ui/search-fields'

/** Each word may occur in any field. A quoted phrase stays in one field. */
export let matches = (
  q: string,
  ...values: (string | undefined)[]
): boolean => prepare(q).matches(...values)

/** The search form that controls the nearest enclosing list or results pane. */
export let searchFor = (root: Element): HTMLFormElement | null => {
  let fields = root.ownerDocument.querySelectorAll(
    'form[role=search] input[aria-controls]',
  )
  for (let pane: Element | null = root; pane; pane = pane.parentElement) {
    if (!pane.id) continue
    for (let field of fields) {
      if (field.getAttribute('aria-controls') == pane.id) {
        return field.closest('form')
      }
    }
  }
  return null
}

// Adjacent labels have no separating whitespace in textContent. Read
// their text without forcing layout or losing the text of hidden rows.
let rowText = (node: Node): string =>
  node.nodeType == 3
    ? node.textContent ?? ''
    : Array.from(node.childNodes, rowText).join(' ')

// Keep the rows mounted so filtering never discards a draft or selection.
let filter = (form: HTMLElement, root: HTMLElement, q: string) => {
  let groups = form.dataset.searchGroups
  let items = form.dataset.searchItems!
  let { matches } = prepare(q)
  let found = false
  for (let row of root.querySelectorAll<HTMLElement>(items)) {
    let hit = !q || matches(row.dataset.searchText ?? rowText(row))
    if (row.hidden == hit) row.hidden = !hit
    found ||= hit
  }
  if (groups) {
    for (let group of root.querySelectorAll<HTMLElement>(groups)) {
      let hide = !!q && ![...group.querySelectorAll<HTMLElement>(items)]
        .some((row) => !row.hidden)
      if (group.hidden != hide) group.hidden = hide
    }
  }
  let status = form.querySelector<HTMLElement>('[data-search-empty]')!
  let hide = !q || found
  if (status.hidden != hide) status.hidden = hide
}

/** A Search with `items` filters rows under the id it controls, or within
 * its parent for an inline list. So does any other element marked with
 * `data-search-items` around a search field, such as a picker inside a form
 * that sends something else: only a search form's own submit is held.
 * Only a nonempty query watches for redraws. */
export let searchLists = (doc: Document): void => {
  searchFields(doc)
  let selector = '[data-search-items]'
  hold(doc.documentElement, selector, () => {
    let active = new Map<HTMLElement, () => void>()
    let stop = (form: HTMLElement) => {
      active.get(form)?.()
      active.delete(form)
    }
    let search = (event: Event) => {
      let form = (event.target as Element).closest<HTMLElement>(selector)
      if (!form) return
      if (event.type == 'submit') {
        if (form != event.target) return
        event.preventDefault()
      }
      let field = form.querySelector<HTMLInputElement>('input[type=search]')!
      let id = field.getAttribute('aria-controls')
      let root = id ? doc.getElementById(id) : form.parentElement
      if (!root) return
      let draw = () => {
        let query = field.value.trim()
        // A redraw replaces the list's attributes too. Without this mark
        // a flex or grid row can still be visible when hidden.
        root.toggleAttribute('data-searching', !!query)
        filter(form, root, query)
      }
      draw()
      if (!field.value.trim()) return stop(form)
      if (active.has(form)) return
      let watch = new doc.defaultView!.MutationObserver(() => {
        if (form.isConnected) draw()
        else stop(form)
      })
      watch.observe(root, {
        subtree: true,
        childList: true,
        characterData: true,
        attributeFilter: ['hidden', 'data-search-text', 'data-searching'],
      })
      active.set(form, () => {
        watch.disconnect()
        root.removeAttribute('data-searching')
      })
    }
    doc.addEventListener('input', search)
    doc.addEventListener('submit', search)
    doc.addEventListener(LEAVE, () => {
      // A swap may reuse the same field for another page.
      for (let form of active.keys()) {
        stop(form)
        let field = form.querySelector<HTMLInputElement>('input[type=search]')
        if (field) field.value = ''
      }
    })
  })
}
