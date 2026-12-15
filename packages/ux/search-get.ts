/** Search lists which the server reads, including rows outside the page
 * or in an archive. Enter still sends the ordinary GET form. @module */
import { type Clock, system } from '@yaks/fp'
import { GOING, hold, LEAVE, SHOWN, visit } from '@yaks/ui/navigate'

let GET = 'form[data-search-get]'
let FIELD = GET + ' input[name=q]'
let current = (doc: Document) =>
  doc.querySelector<HTMLInputElement>(FIELD + ':not([hidden] *)')

let search = async (
  form: HTMLFormElement,
  field: HTMLInputElement,
  replace: AbortSignal,
) => {
  let doc = field.ownerDocument
  let to = new URL(form.getAttribute('action') ?? '', doc.URL)
  to.search = ''
  for (
    let input of form.querySelectorAll<HTMLInputElement>(
      'input[type=hidden][name]',
    )
  ) {
    to.searchParams.append(input.name, input.value)
  }
  let words = field.value
  if (words.trim()) to.searchParams.set('q', words.trim())
  let status = form.querySelector<HTMLElement>('[data-search-status]')!
  status.hidden = true
  form.setAttribute('aria-busy', 'true')
  let focused = false, start = 0, end = 0
  let allowed = () => {
    focused = doc.activeElement == field
    start = field.selectionStart ?? words.length
    end = field.selectionEnd ?? start
    return field.isConnected && !field.closest('[hidden]') &&
      field.value == words
  }
  let result = await visit(
    doc,
    to,
    allowed,
    () => null,
    (page) => !!current(page),
    { replace },
  )
  if (!replace.aborted) form.removeAttribute('aria-busy')
  if (result == 'opened') {
    // Clearing can reveal another already-drawn view. Preserve the insertion
    // point and the space typed while starting the next word.
    let next = current(doc)
    if (focused && next) {
      next.value = words
      next.focus({ preventScroll: true })
      next.setSelectionRange(start, end)
    }
  } else if (!replace.aborted && result != 'superseded') {
    status.textContent = 'Press Enter to search.'
    status.hidden = false
    if (result != 'deferred') {
      globalThis.reportError?.(new Error(`Search ${to.pathname}: ${result}`))
    }
  }
}

/** Bind the document's Search forms marked data-search-get. A new letter or
 * page cancels the previous timer and any outstanding request. */
export let searchGets = (
  doc: Document,
  after: Clock['after'] = system.after,
): void => {
  hold(doc.documentElement, GET, () => {
    let stop: (() => void) | undefined
    let cancel = () => {
      stop?.()
      stop = undefined
    }
    doc.addEventListener(GOING, cancel)
    doc.addEventListener(LEAVE, cancel)
    doc.addEventListener(SHOWN, cancel)
    doc.addEventListener('input', (event) => {
      let field = event.target as HTMLInputElement
      if (!field.matches?.(FIELD)) return
      cancel()
      if ((event as InputEvent).isComposing) return
      let form = field.closest('form')!
      let request = new AbortController()
      let wait = after(
        field.value ? 200 : 0,
        () => search(form, field, request.signal),
      )
      stop = () => {
        wait()
        request.abort()
        form.removeAttribute('aria-busy')
      }
    })
  })
}
