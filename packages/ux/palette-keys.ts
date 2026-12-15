/** Search triggers, independent of the palette view. @module */
import { hold } from '@yaks/ui/navigate'

let field = (target: EventTarget | null) => {
  let el = target as HTMLElement | null
  return el?.isContentEditable || el?.closest?.(
    'input, textarea, select, [role=textbox], [role=searchbox], [role=combobox], [contenteditable]:not([contenteditable=false])',
  )
}

let shortcut = (e: KeyboardEvent, doc: Document) => {
  if (e.defaultPrevented || e.isComposing || e.altKey) {
    return false
  }
  if (e.ctrlKey || e.metaKey) return !e.shiftKey && e.key.toLowerCase() == 'k'
  return e.key == '/' && !field(e.composedPath()[0]) &&
    !field(doc.activeElement)
}

/** Bind once across in-place navigation. Clicking [data-jump] carries the
 * page search into the palette. Shortcuts start a fresh search. */
export let bindPalette = (
  doc: Document,
  open: (initial: string) => void,
): void => {
  hold(doc.documentElement, 'data-jump', () => {
    doc.addEventListener('keydown', (e) => {
      if (!shortcut(e, doc)) return
      e.preventDefault()
      if (!e.repeat) open('')
    })
    doc.addEventListener('click', (e) => {
      let button = (e.target as Element)?.closest?.('[data-jump]')
      if (e.defaultPrevented || !button) return
      e.preventDefault()
      let input = button.closest('.Toolbar')?.querySelector<HTMLInputElement>(
        'input[type=search]:not([hidden] *)',
      )
      open(input?.value ?? '')
    })
  })
}
