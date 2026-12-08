// yaks.app's Operator chat, framed in the side panel: the messages between
// the panel and the frame it holds, and what the tab the person is on says of
// itself beside each message they send. The frame, its sign-in and every
// screen in it are yaks.app's; only these messages cross into it. A
// **glance** is the page as a message carries it: its address and title, what
// is selected, where it is scrolled and how big it is, and its first
// headings. A site Chrome keeps from the extension (its site-access menu) is
// not glanced at, and the frame is told of no page.

import type { Answer, Call } from './wire.ts'

/** The name every message between the panel and its frame carries. */
export let FRAME = 'yaks:operator-panel'

/** The page beside the chat, as a message carries it. */
export type Glance = {
  page: string
  title: string
  selection?: string
  viewport?: { width: number; height: number; device: string; theme: string }
  scroll?: { x: number; y: number }
  headings?: string[]
}

/** What the frame asks of its parent, by `type`: `ready` once it is drawn,
 * `snapshot` (with an `id`) for the page and its picture as a message
 * leaves, `call` (with a `call`) for a browser tool's call to answer,
 * `microphone` when Chrome would not let it hear them, `renew` and
 * `restore` for a new ticket, `problem` when it could not connect, `signin`
 * to sign in to yaks.app, `close` and `escape` to be put away. Anything else
 * it says (`unread`, `go`) the panel has no use for. */
export type Heard = { type: string; id?: string; call?: Call['call'] }

/// heard({ name: 'yaks:operator-panel', type: 'snapshot', id: 'a' }) -> { type: 'snapshot', id: 'a' }
/// heard({ name: 'other', type: 'ready' }) -> null
/** What a message from the frame asks, or null for one not of the frame. */
export let heard = (data: unknown): Heard | null => {
  let d = data as Record<string, unknown> | null
  if (d?.name != FRAME || typeof d.type != 'string') return null
  let c = d.call as Call['call'] | undefined
  return {
    type: d.type,
    ...typeof d.id == 'string' ? { id: d.id } : {},
    ...c && typeof c.id == 'string' && typeof c.tool == 'string'
      ? { call: { id: c.id, tool: c.tool, args: c.args ?? {} } }
      : {},
  }
}

/// viewing(null) -> { name: 'yaks:operator-panel', type: 'view', open: true, page: null }
/** What the panel tells its frame of the page beside it, whenever the
 * person moves to another or the frame is ready: the glance, or null for a
 * page it may not see. The panel is open while it is drawn. */
export let viewing = (page: Glance | null) => ({
  name: FRAME,
  type: 'view',
  open: true,
  page,
})

/** The panel's answer to a `call`. */
export let replied = (answer: Answer['answer']) => ({
  name: FRAME,
  type: 'answer',
  answer,
})

/** The panel's answer to a `snapshot`: the glance at the page now, and its
 * picture as a JPEG, or neither. */
export let snapped = (
  id: string,
  detail: Glance | null,
  image: Blob | null,
) => ({
  name: FRAME,
  type: 'snapshot',
  id,
  detail,
  image,
})

/** What a page says of itself, run inside it: the extension hands it to
 * `chrome.scripting.executeScript({func: glance})`, which sends the
 * function's source to the tab, so it closes over nothing in its module. Its
 * address is the tab's, which the extension already knows. */
export let glance = (
  doc: Document = document,
  win:
    & Pick<
      Window,
      'innerWidth' | 'innerHeight' | 'scrollX' | 'scrollY' | 'getSelection'
    >
    & { matchMedia?: Window['matchMedia'] } = window,
): Omit<Glance, 'page'> => {
  let said = (s?: string | null) => (s ?? '').replace(/\s+/g, ' ').trim()
  // At most as much as the host keeps of a selection.
  let selection = said(String(win.getSelection?.() ?? '')).slice(0, 800)
  let headings = [...doc.querySelectorAll('h1, h2')]
    .map((h) => said(h.textContent).slice(0, 100)).filter(Boolean).slice(0, 4)
  let width = Math.round(win.innerWidth), height = Math.round(win.innerHeight)
  let dark = !!win.matchMedia?.('(prefers-color-scheme: dark)').matches
  return {
    title: said(doc.title).slice(0, 200),
    ...selection ? { selection } : {},
    ...width > 0 && height > 0
      ? {
        viewport: {
          width,
          height,
          device: width < 700 ? 'phone' : 'desktop',
          theme: dark ? 'dark' : 'light',
        },
      }
      : {},
    scroll: { x: Math.round(win.scrollX), y: Math.round(win.scrollY) },
    ...headings.length ? { headings } : {},
  }
}
