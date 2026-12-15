/** Search within a page of rows, including rows added during a search. @module */
import { hold, LEAVE } from '@yaks/ui/navigate'

/** Each word may occur in any of the supplied fields. */
export let matches = (
  q: string,
  ...values: (string | undefined)[]
): boolean => {
  let text = values.join(' ').toLowerCase()
  return q.toLowerCase().trim().split(/\s+/).every((word) =>
    text.includes(word)
  )
}

// Keep the rows mounted so filtering never discards a draft or selection.
let filter = (form: HTMLFormElement, q: string) => {
  let root = form.parentElement!
  let groups = form.dataset.searchGroups
  let items = form.dataset.searchItems!
  let found = false
  for (let row of root.querySelectorAll<HTMLElement>(items)) {
    let hit = matches(q, row.dataset.searchText ?? row.textContent ?? '')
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

/** A Search with `items` filters those rows within its parent. Only a
 * nonempty query needs to watch for redraws. */
export let searchLists = (doc: Document): void => {
  let selector = 'form[data-search-items]'
  hold(doc.documentElement, selector, () => {
    let active = new Map<HTMLFormElement, MutationObserver>()
    let stop = (form: HTMLFormElement) => {
      active.get(form)?.disconnect()
      active.delete(form)
    }
    let search = (event: Event) => {
      let form = (event.target as Element).closest<HTMLFormElement>(selector)
      if (!form) return
      if (event.type == 'submit') event.preventDefault()
      let field = form.querySelector<HTMLInputElement>('input[type=search]')!
      let draw = () => filter(form, field.value.trim())
      draw()
      if (!field.value.trim()) return stop(form)
      if (active.has(form)) return
      let watch = new doc.defaultView!.MutationObserver(() => {
        if (form.isConnected) draw()
        else stop(form)
      })
      watch.observe(form.parentElement!, {
        subtree: true,
        childList: true,
        characterData: true,
        attributeFilter: ['hidden', 'data-search-text'],
      })
      active.set(form, watch)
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
