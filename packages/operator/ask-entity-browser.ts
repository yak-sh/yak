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

// An item on its way to a conversation whose page loads whole, which nothing
// held on this document outlives: kept for the tab with the path it is for.
const CARRIED = 'yak-ask-entity'
type Carrying = {
  sessionStorage: Pick<Storage, 'getItem' | 'setItem' | 'removeItem'>
  location: Pick<Location, 'pathname' | 'assign'>
}

let carry = (win: Carrying, to: URL, ref: ReplyReference) => {
  win.sessionStorage.setItem(
    CARRIED,
    JSON.stringify({ path: to.pathname, ref }),
  )
  win.location.assign(to.href)
}

let carried = (win: Carrying): ReplyReference | undefined => {
  try {
    let said = win.sessionStorage.getItem(CARRIED)
    if (!said) return
    let { path, ref } = JSON.parse(said)
    if (path != win.location.pathname) return
    win.sessionStorage.removeItem(CARRIED)
    return ref
  } catch { /* a page with no storage carries nothing */ }
}

export let receiveEntity = (
  box: Box,
  attach: Attach,
  win: Carrying = globalThis as unknown as Carrying,
): () => void => {
  let waiting = box[key] ?? carried(win)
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
  win: Carrying = globalThis as unknown as Carrying,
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
      // This page is left by loading the next (@yaks/ui/navigate `stays`,
      // `DEPLOY`), where the conversation takes the item up as it mounts.
      if (result == 'deferred') return carry(win, to, ref)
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
