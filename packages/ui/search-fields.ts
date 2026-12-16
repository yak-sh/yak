import { hold } from './navigate.ts'

/** Clearing a search is an edit. Keep focus in the field and tell its
 * listeners just as deleting the last word would. */
export let searchFields = (doc: Document): void => {
  hold(doc.documentElement, 'Field_Clear', () => {
    doc.addEventListener('click', (event) => {
      let clear = (event.target as Element)?.closest?.('.Field_Clear')
      let field = clear?.parentElement?.querySelector('input')
      if (!field?.value || field.disabled || field.readOnly) return
      field.value = ''
      field.focus()
      field.dispatchEvent(
        new doc.defaultView!.Event('input', { bubbles: true }),
      )
    })
  })
}
