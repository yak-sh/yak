import { hold } from './navigate.ts'

let opener = (el: Element) =>
  el.closest('.Search')?.querySelector<HTMLButtonElement>('.Search_Open')

// Clearing is an edit. Tell listeners just as deleting the last word would.
let clear = (field: HTMLInputElement) => {
  if (!field.value || field.disabled || field.readOnly) return
  field.value = ''
  field.dispatchEvent(
    new (field.ownerDocument.defaultView?.Event ?? Event)('input', {
      bubbles: true,
    }),
  )
}

/** A title bar action reveals its field for typing. A query stays visible
 * after blur. Escape returns to the button without closing a surrounding pane. */
export let searchFields = (doc: Document): void => {
  hold(doc, 'Field_Clear', () => {
    doc.addEventListener('click', (event) => {
      let action = (event.target as Element)?.closest?.(
        '.Search_Open, .Field_Clear',
      )
      let field = action?.parentElement?.querySelector('input')
      if (!field || !action || field.disabled || field.readOnly) return
      let open = action.matches('.Search_Open')
      if (open) action.setAttribute('aria-expanded', 'true')
      // Clearing before focus would collapse a blurred field.
      field.focus({ preventScroll: true })
      if (!open) clear(field)
    })
    doc.addEventListener('focusout', (event) => {
      let field = event.target as Element
      if (field.matches?.('input[type=search]')) {
        opener(field)?.setAttribute('aria-expanded', 'false')
      }
    })
    doc.addEventListener('keydown', (event) => {
      if (
        event.key != 'Escape' || event.isComposing || event.defaultPrevented
      ) return
      let field = event.target as HTMLInputElement
      if (!field.matches?.('input[type=search]')) return
      // A list of completions open under the field closes first.
      if (field.getAttribute('aria-expanded') == 'true') return
      let button = opener(field)
      if (!button?.closest('.Toolbar_Actions, .Card_Actions, .Shell_Tools')) {
        return
      }
      event.preventDefault()
      clear(field)
      field.blur()
      button.focus({ preventScroll: true })
    }, true)
  })
}
