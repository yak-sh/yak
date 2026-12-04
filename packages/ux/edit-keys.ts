/**
 * The keys of anything typed where it stands: Enter keeps what is typed and
 * Escape cancels it. `Edit.Text` reads its keys here, and so does every
 * editor that is not one property (a line that files a task, a filter, a
 * command line, a note), so each answers the same keys.
 *
 * A line keeps on Enter, and Shift+Enter starts a new line in it. A field of
 * many lines (`multi`) types a new line on Enter and keeps on Ctrl+Enter or
 * ⌘+Enter. The key that ends a composition (an IME, a phone's keyboard) only
 * ends it, and a key another handler took first (`defaultPrevented`: a
 * completion list choosing, the layer in front closing) is left to it.
 *
 * ```ts
 * import { editKey } from '@yaks/ux/edit-keys'
 * import { equal } from '@yaks/testing'
 *
 * let key = (key: string, more = {}, multi = false) =>
 *   editKey({ key, ...more }, multi)
 * equal(key('Enter'), 'keep')
 * equal(key('Escape'), 'cancel')
 * equal(key('Enter', { shiftKey: true }), undefined)
 * equal(key('Enter', {}, true), undefined)
 * equal(key('Enter', { metaKey: true }, true), 'keep')
 * equal(key('Escape', { isComposing: true }), undefined)
 * equal(key('a'), undefined)
 * ```
 *
 * @module
 */

/** What of a key press decides what it does to what is typed. */
export type Key =
  & Pick<KeyboardEvent, 'key'>
  & Partial<
    Pick<
      KeyboardEvent,
      'isComposing' | 'defaultPrevented' | 'shiftKey' | 'ctrlKey' | 'metaKey'
    >
  >

// React's own event leaves out whether a composition is on: its browser's
// event says.
let composing = (ev: Key) =>
  ev.isComposing || !!(ev as { nativeEvent?: Key }).nativeEvent?.isComposing

/** What a key does to what is typed: keeps it, or cancels it. */
export type Edit = 'keep' | 'cancel'

/** What `ev` does to what is typed in a line, or in a field of many lines
 * (`multi`); undefined when it types, or is not this editor's. */
export let editKey = (ev: Key, multi = false): Edit | undefined => {
  if (composing(ev) || ev.defaultPrevented) return
  if (ev.key == 'Escape') return 'cancel'
  if (ev.key != 'Enter' || ev.shiftKey) return
  if (!multi || ev.ctrlKey || ev.metaKey) return 'keep'
}

/** What an editor does with what is typed in `field`. */
export type EditKeys = {
  /** Enter: what is typed is kept. Without it, Enter types as it would. */
  keep?: (field: HTMLElement) => void
  /** Escape: what is typed is put back or dropped (default: the field is
   * left, keeping what it holds) */
  cancel?: (field: HTMLElement) => void
  /** Enter types a new line; Ctrl or ⌘ with it keeps */
  multi?: boolean
}

/** A field's keydown handler: Enter keeps and Escape cancels, each taking
 * its key. Answers whether it took it, for a handler that reads other keys
 * after it. */
export let editKeys = (o: EditKeys) => (ev: KeyboardEvent): boolean => {
  let field = ev.currentTarget as HTMLElement
  let edit = editKey(ev, o.multi)
  if (!edit || edit == 'keep' && !o.keep) return false
  ev.preventDefault()
  if (edit == 'keep') o.keep!(field)
  else if (o.cancel) o.cancel(field)
  else field.blur()
  return true
}
