/**
 * The sidecar's invite kept current from the page graph. Copy shows when the
 * browser binds the pane, and Share shows where the browser can share.
 *
 * @module
 */
import { fragment } from '@yaks/html/dom'
import type { Bundle } from '@yaks/graph'
import type { Client } from '@yaks/client'
import { morph } from '@yaks/ui/navigate'
import { copying, shown } from '@yaks/ui/copy-browser'
import type { Change } from '@yaks/ux/sidecar'
import { INVITE_PAGE, inviteOf } from './account-rows.ts'
import { INVITE_BODY, INVITE_TAB, inviteView } from './invite-view.ts'

/** What a browser shares with, where it can. */
export type Sharer = Pick<Navigator, 'share'> | undefined

// The buttons only a script works: copy, and share where the browser can.
let working = (root: HTMLElement, sharer: Sharer) => {
  shown(root)
  for (let go of root.querySelectorAll<HTMLElement>('[data-share]')) {
    go.hidden = !sharer?.share
  }
}

// What sharing the link hands the browser: the link, and why to open it.
let share = (sharer: Sharer, url: string) =>
  sharer?.share({ text: 'Come build apps with me on yaks.app.', url })
    .catch(() => {})

/** Draw `root` again from the rows its graph holds; nothing until the
 * invite is in. */
export let drawInvite = (
  root: HTMLElement,
  rows: Bundle[],
  sharer: Sharer = globalThis.navigator,
): void => {
  let invite = inviteOf(rows)
  if (!invite) return
  let next = root.cloneNode(false) as HTMLElement
  next.append(fragment(root.ownerDocument, inviteView(invite)))
  morph(root, next)
  working(root, sharer)
}

/** Keep the invite drawn from `graph`. The answer lets go. */
export let bindInvite = (
  root: HTMLElement,
  graph: Pick<Client, 'watch'>,
  sharer: Sharer = globalThis.navigator,
): () => void => {
  let invite = graph.watch(INVITE_PAGE)
  let draw = () => drawInvite(root, invite.value, sharer)
  let click = (e: Event) => {
    let go = (e.target as Element).closest<HTMLElement>('[data-share]')
    if (go) void share(sharer, go.dataset.share!)
  }
  let off = invite.subscribe(draw)
  let uncopy = copying(root)
  root.addEventListener('click', click)
  working(root, sharer)
  draw()
  return () => {
    off()
    uncopy()
    root.removeEventListener('click', click)
    invite.close()
  }
}

/** Keep the sidecar's invite drawn from the graph after the pane first
 * opens. The answer lets go. */
export let bindInvitePane = (
  root: HTMLElement,
  graphOf: () => Pick<Client, 'watch'>,
  sharer: Sharer = globalThis.navigator,
): () => void => {
  let car = root.closest<HTMLElement>('.Sidecar')
  let body = root.querySelector<HTMLElement>(`[${INVITE_BODY}]`)
  let drawn: (() => void) | undefined
  let draw = () => {
    if (!drawn && body) drawn = bindInvite(body, graphOf(), sharer)
  }
  let moved = (e: Event) => {
    if ((e as CustomEvent<Change>).detail.state.open == INVITE_TAB) draw()
  }
  if (!root.hidden) draw()
  car?.addEventListener('sidecar', moved)
  return () => {
    car?.removeEventListener('sidecar', moved)
    drawn?.()
  }
}
