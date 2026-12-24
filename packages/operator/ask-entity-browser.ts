/** Attach an entity from anywhere in the space to the Operator's composer. */
import { createElement as h } from 'react'
import { fragment } from '@yaks/html/dom'
import { caught } from '@yaks/client/caught'
import { ErrorNotice } from '@yaks/ui/ErrorNotice'
import { visit } from '@yaks/ui/navigate'
import { dismissOverlay } from '@yaks/ui/overlays'
import type { MenuEntity } from '@yaks/ux/context-menu'
import { entityReference, type ReplyReference } from './entry-actions.ts'
import { chatPath } from '@yaks/platform/routes'

// The page and conversation can be separate bundles. The navigator can
// reveal a conversation before its script mounts, or reuse a mounted one.
const key = Symbol.for('@yaks/platform/ask-entity')
type Attach = (ref: ReplyReference) => void
type Box = Element & { [key]?: Attach | ReplyReference }

export let receiveEntity = (box: Box, attach: Attach): () => void => {
  let waiting = box[key]
  box[key] = attach
  if (waiting && typeof waiting != 'function') attach(waiting)
  return () => {
    delete box[key]
  }
}

let composer = (doc: Document) =>
  doc.querySelector<Box>('[data-talk-view]:not([hidden]) .Talk_Ask')

/** Use the conversation in view, or open the item's own space from a list. */
export let askEntity = async (
  doc: Document,
  item: MenuEntity,
  here: string,
  open = visit,
): Promise<void> => {
  let ref = entityReference(item.eid, item.title)
  if (!ref) return
  let space = item.space ?? here
  dismissOverlay(doc)
  try {
    if (space != here || !composer(doc)) {
      let to = new URL(chatPath(space), doc.URL)
      let result = await open(doc, to, () => true, () => composer(doc))
      if (result == 'superseded') return
      if (result != 'opened') throw new Error(result)
    }
    let box = composer(doc)
    if (!box) throw new Error('Conversation opened without its composer')
    let attach = box[key]
    if (typeof attach == 'function') attach(ref)
    else box[key] = ref
  } catch (error) {
    caught(error, 'Ask about an entity')
    let notice = fragment(
      doc,
      h(ErrorNotice, {
        mod: 'float',
        popover: 'auto',
        onDismiss: () => {},
      }, 'The item could not be attached. Try again.'),
    ).firstElementChild!
    notice.querySelector('[data-error-dismiss]')?.addEventListener(
      'click',
      () => notice.remove(),
    )
    notice.addEventListener('toggle', (e) => {
      if ((e as ToggleEvent).newState == 'closed') notice.remove()
    })
    doc.body.append(notice)
    ;(notice as HTMLElement).showPopover?.()
  }
}
