/**
 * A person's invite kept drawn in the browser (D-475 step 5), on the Invite
 * page (./invite-browser.ts) and in the side-car's invite pane. It is drawn
 * from the person's invite and their spaces (./invite-view.ts), and here it
 * is drawn again from the tab's page graph as they move: a friend who signs up with
 * it or builds their first app, a name or a space renamed elsewhere, shows at
 * once. The way chosen, Text or Email, stays chosen. The link's copy button
 * shows, and its share button where the browser can share (`navigator.share`),
 * which hands the browser the link and the words that go with it.
 *
 * Each view says what it draws for in `data-invite-view` (`InviteView`).
 *
 * @module
 */
import { fragment } from '@yaks/html/dom'
import type { Bundle } from '@yaks/graph'
import type { Client } from '@yaks/client'
import { morph } from '@yaks/ui/navigate'
import { copying, shown } from '@yaks/ui/copy-browser'
import { mint } from '@yaks/graph'
import type { Change } from '@yaks/ux/sidecar'
import { INVITE_PAGE, inviteOf } from './account-rows.ts'
import { refusal, tell } from './account-browser.ts'
import {
  INVITE_BODY,
  INVITE_TAB,
  type InviteView,
  inviteView,
} from './invite-view.ts'
import { pickedOf, SIDE_SPACES } from './side-rows.ts'

// The rows the page carried for its first paint stay as they are.
let KEPT = { leave: (n: Node) => (n as Element).localName == 'script' }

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
  view: InviteView,
  rows: { invite: Bundle[]; spaces: Bundle[] },
  sharer: Sharer = globalThis.navigator,
): void => {
  let invite = inviteOf(rows.invite)
  if (!invite) return
  let next = root.cloneNode(false) as HTMLElement
  next.append(
    fragment(
      root.ownerDocument,
      inviteView(view, invite, pickedOf(rows.spaces)),
    ),
  )
  morph(root, next, KEPT)
  working(root, sharer)
}

/** Keep the Invite view `root` drawn from `graph`; the answer lets go. */
export let bindInvite = (
  root: HTMLElement,
  graph: Pick<Client, 'watch'>,
  sharer: Sharer = globalThis.navigator,
): () => void => {
  let view = JSON.parse(root.getAttribute(INVITE_BODY)!) as InviteView
  let invite = graph.watch(INVITE_PAGE)
  let spaces = graph.watch(SIDE_SPACES)
  let draw = () =>
    drawInvite(
      root,
      view,
      { invite: invite.value, spaces: spaces.value },
      sharer,
    )
  let click = (e: Event) => {
    let go = (e.target as Element).closest<HTMLElement>('[data-share]')
    if (go) void share(sharer, go.dataset.share!)
  }
  let off = [invite.subscribe(draw), spaces.subscribe(draw)]
  let uncopy = copying(root)
  root.addEventListener('click', click)
  working(root, sharer)
  draw()
  return () => {
    for (let stop of off) stop()
    uncopy()
    root.removeEventListener('click', click)
    invite.close()
    spaces.close()
  }
}

/**
 * Keep the side-car's invite pane `root` (./invite-view.ts `invitePane`)
 * working: its invite drawn from the graph `graphOf` makes, from the first
 * time the pane opens, so a page nobody opens it on reads no invite; and a
 * friend's email sent from its box as a friend asked, saying what came of
 * it. The answer lets go.
 */
export let bindInvitePane = (
  root: HTMLElement,
  graphOf: () => Pick<Client, 'watch' | 'mutate'>,
  sharer: Sharer = globalThis.navigator,
): () => void => {
  let car = root.closest<HTMLElement>('.Sidecar')
  let graph: Pick<Client, 'watch' | 'mutate'> | undefined
  let drawn: (() => void) | undefined
  let got = () => graph ??= graphOf()
  let draw = () => {
    let body = root.querySelector<HTMLElement>(`[${INVITE_BODY}]`)
    if (drawn || !body) return
    drawn = bindInvite(body, got(), sharer)
  }
  let moved = (e: Event) => {
    if ((e as CustomEvent<Change>).detail.state.open == INVITE_TAB) draw()
  }
  let submit = async (e: Event) => {
    let form = (e.target as Element).closest<HTMLFormElement>(
      'form[data-invite-ask]',
    )
    if (!form) return
    e.preventDefault()
    let input = form.querySelector<HTMLInputElement>('[name=email]')!
    let email = input.value.trim()
    if (!email) return
    tell(form, '')
    try {
      await got().mutate([{ entity: { eid: mint() }, friendAsk: { email } }])
      input.value = ''
      tell(
        form,
        `Asked ${email}. They are in your friends, waiting to say yes.`,
      )
    } catch (error) {
      tell(form, refusal(error, 'That could not be sent. Try again.'), true)
    }
  }
  if (!root.hidden) draw()
  car?.addEventListener('sidecar', moved)
  root.addEventListener('submit', submit)
  return () => {
    car?.removeEventListener('sidecar', moved)
    root.removeEventListener('submit', submit)
    drawn?.()
  }
}
