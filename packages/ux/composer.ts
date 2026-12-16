/**
 * How a composer (@yaks/ui `Composer`) behaves: Enter sends what is typed,
 * Shift+Enter starts a new line, and the Enter that ends a composition (an
 * IME, a phone's keyboard) only ends it. The field grows with its lines by
 * its own CSS (`field-sizing: content`), with no script.
 *
 * A part drawn in the browser asks {@link sends} of its own keys. A page
 * drawn on a server binds every composer it holds, and every one a later
 * page swaps in, once with {@link composing} (`@yaks/ux/composer-browser`).
 *
 * ```ts
 * import { sends } from '@yaks/ux/composer'
 * import { equal } from '@yaks/testing'
 *
 * let key = (key: string, more = {}) =>
 *   sends({ key, shiftKey: false, isComposing: false, ...more })
 * equal(key('Enter'), true)
 * equal(key('Enter', { shiftKey: true }), false)
 * equal(key('Enter', { isComposing: true }), false)
 * equal(key('a'), false)
 * ```
 *
 * @module
 */

/** What of a key press decides whether it sends. */
export type Key = Pick<KeyboardEvent, 'key' | 'shiftKey' | 'isComposing'>

/** Whether `ev` sends a composer's words rather than typing in it. */
export let sends = (ev: Key): boolean =>
  ev.key == 'Enter' && !ev.shiftKey && !ev.isComposing

/** What marks a field whose Enter sends its form: the return key a phone's
 * keyboard shows as Send (`enterkeyhint`), which every composer's field
 * carries, and any other field that sends, such as the home page's box. */
export let SENDS = '[enterkeyhint="send"]'

let bound = new WeakSet<Document | HTMLElement>()

/** Enter in any field in `doc` that sends ({@link SENDS}) sends its form, as its button
 * does (`requestSubmit`, so the form checks its fields and its listeners
 * hear it). A field whose own handler took the key (`defaultPrevented`) is
 * left to it. Binding a document twice binds it once. */
export let composing = (doc: Document | HTMLElement): void => {
  if (bound.has(doc)) return
  bound.add(doc)
  doc.addEventListener('keydown', (ev) => {
    let field = ev.target as Element | null
    if (ev.defaultPrevented || !sends(ev as KeyboardEvent)) return
    let form = field?.matches?.(SENDS) && field.closest('form')
    if (!form) return
    ev.preventDefault()
    // Match implicit submission, including the primary action's name and
    // value on forms with several ways to send.
    let send = form.querySelector<HTMLButtonElement | HTMLInputElement>(
      'button[type=submit], button:not([type]), input[type=submit]',
    )
    if (!send?.disabled) form.requestSubmit(send ?? undefined)
  })
}
