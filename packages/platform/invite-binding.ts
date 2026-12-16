/**
 * One invite link follows the page graph. An email asks a member through
 * the same graph. A new friend gets that link in the sender's own mail or
 * messages app, where the person can review and send the invitation.
 *
 * @module
 */
import { type Client, WriteRefused } from '@yaks/client'
import { type Bundle, mint } from '@yaks/graph'
import { fragment } from '@yaks/html/dom'
import { sendable } from '@yaks/mail/addr'
import { copying } from '@yaks/ui/copy-browser'
import { showError } from '@yaks/ui/ErrorNotice'
import { morph } from '@yaks/ui/navigate'
import type { Change } from '@yaks/ux/sidecar'
import { actionFailure, tell } from './account-browser.ts'
import { INVITE_PAGE, inviteOf } from './account-rows.ts'
import { INVITE_BODY, INVITE_TAB, inviteView } from './invite-view.ts'
import { mailed, texted } from './referral.ts'

/** What a browser shares with, where it can. */
export type Sharer = Partial<Pick<Navigator, 'share' | 'canShare'>> | undefined

type Graph = Pick<Client, 'watch' | 'mutate'>
let text = 'Come build apps with me on yaks.app.'
let message = (url: string) => ({ text, url })

let share = async (root: HTMLElement, sharer: Sharer, url: string) => {
  showError(root)
  try {
    await sharer?.share?.(message(url))
  } catch (error) {
    if (error instanceof Error && error.name == 'AbortError') return
    let fallback = 'Can’t share here. Copy the invite link instead.'
    if (error instanceof Error && error.name == 'NotAllowedError') {
      showError(root, fallback)
    } else showError(root, actionFailure(error, fallback))
  }
}

/** Draw the link when it arrives. A frame can have navigator.share but
 * lack permission to use it. Ask about this exact payload. */
export let drawInvite = (
  root: HTMLElement,
  rows: Bundle[],
  sharer: Sharer = globalThis.navigator,
): void => {
  let invite = inviteOf(rows)
  if (!invite) return
  let link = invite.link
  let share = !!sharer?.share && (sharer.canShare?.(message(link)) ?? true)
  let next = root.cloneNode(false) as HTMLElement
  next.append(fragment(root.ownerDocument, inviteView({ link, share })))
  morph(root, next)
}

// Send from the person's phone, preserving local numbers and country codes.
let numberOf = (contact: string) => {
  let number = contact.replace(/[\s().-]/g, '')
  return /^\+?\d{7,15}$/.test(number) ? number : undefined
}

let asking = (
  form: HTMLFormElement,
  graph: Graph,
  link: () => string | undefined,
) => {
  let field = form.querySelector<HTMLInputElement>('[name=contact]')!
  let send = form.querySelector<HTMLButtonElement>('[type=submit]')!
  let draft = form.querySelector<HTMLAnchorElement>('[data-invite-draft]')!
  let clear = () => {
    tell(form, '')
    draft.hidden = true
    draft.removeAttribute('href')
  }
  let compose = (to: string, number?: string) => {
    let url = link()
    if (!url) {
      return tell(form, 'The invite link is still loading. Try again.', true)
    }
    let words = text + ' ' + url
    draft.href = number
      ? texted(number, words)
      : mailed(to, words, 'Join me on yaks.app')
    draft.textContent = number ? 'Open text message' : 'Open email'
    draft.hidden = false
    if (number) {
      tell(form, 'Send the invitation in your messages app.')
      draft.click()
    } else {
      tell(
        form,
        'That address isn’t on yaks.app yet. Send the invitation by email.',
      )
    }
  }
  let submit = async (event: Event) => {
    event.preventDefault()
    if (send.disabled) return
    clear()
    let contact = field.value.trim()
    let number = numberOf(contact)
    if (number) return compose(contact, number)
    if (!sendable(contact)) {
      return tell(form, 'Enter an email or phone number.', true)
    }
    send.disabled = true
    try {
      await graph.mutate([{
        entity: { eid: mint() },
        friendAsk: { email: contact },
      }])
      if (field.value.trim() == contact) field.value = ''
      tell(form, `Sent a friend request to ${contact}.`)
    } catch (error) {
      if (error instanceof WriteRefused && error.refusal.error == 'missing') {
        if (field.value.trim() == contact) compose(contact)
      } else {
        tell(
          form,
          actionFailure(error, 'Couldn’t send the friend request. Try again.'),
          true,
        )
      }
    } finally {
      send.disabled = false
    }
  }
  form.addEventListener('submit', submit)
  field.addEventListener('input', clear)
  return () => {
    form.removeEventListener('submit', submit)
    field.removeEventListener('input', clear)
  }
}

/** Keep the invite drawn from `graph`. The answer lets go. */
export let bindInvite = (
  root: HTMLElement,
  graph: Graph,
  sharer: Sharer = globalThis.navigator,
): () => void => {
  let invite = graph.watch(INVITE_PAGE)
  let draw = () => drawInvite(root, invite.value, sharer)
  let click = (e: Event) => {
    let go = (e.target as Element).closest<HTMLElement>('[data-share]')
    if (go) void share(root, sharer, go.dataset.share!)
  }
  let form = root.closest('.Sidecar_Pane')?.querySelector<HTMLFormElement>(
    '[data-friend-ask]',
  )
  let unask = form && asking(form, graph, () => inviteOf(invite.value)?.link)
  let off = invite.subscribe(draw)
  let uncopy = copying(root)
  root.addEventListener('click', click)
  draw()
  return () => {
    off()
    uncopy()
    unask?.()
    root.removeEventListener('click', click)
    invite.close()
  }
}

/** Keep the sidecar's invite drawn from the graph after the pane first
 * opens. The answer lets go. */
export let bindInvitePane = (
  root: HTMLElement,
  graphOf: () => Graph,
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
