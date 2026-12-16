import { feedbackCorner } from './feedback-corner.ts'
import { searchLists } from '@yaks/ux/search'
import { inPage } from '@yaks/ui/in-page'
import { tips } from '@yaks/ui/parts'
import { overlays } from '@yaks/ui/overlays'
/**
 * The friends dock in the browser (T-3528): the side-car's friends tab and
 * pane (./sidecar-view.ts), drawn from the tab's page graph (./page-graph.ts)
 * as its rows move and as the person moves in it, over every signed-in page.
 * The side-car is the tab's, not a page's: a swap leaves it as it stands
 * (@yaks/ui/navigate `KEPT`), open, in a conversation, typed in, and this
 * goes on drawing it.
 *
 * Opening a friend draws their conversation from the messages the tab holds,
 * in the same frame, and marks theirs read. A message is written through the
 * graph as the message it will be (./account-rows.ts `friendMessage`), so it
 * shows at once and the directory's answer is the same row; a refusal puts
 * the words back. What is typed is a draft (@yaks/draft), one a friend, kept
 * across pages, tabs and devices. A message that comes while its
 * conversation is not on screen raises a quiet toast and the tab's count,
 * never a dialog.
 *
 * While the pane is open it holds the page to what a person sees, as the
 * Operator's chat does (@yaks/ux/conversation `fit`): a phone's keyboard
 * shortens the panel rather than scrolling the page, so the box sits on the
 * keyboard, and a conversation at its newest stays there as it shortens. At
 * a phone's width the open pane is a sheet of its own, and the phone's
 * back closes it: opening it adds a step to history at the same address,
 * which navigation leaves be, and closing it any other way takes that step
 * back.
 *
 * @module
 */
import { fragment } from '@yaks/html/dom'
import { createElement as h, Fragment } from 'react'
import type { Client } from '@yaks/client'
import { mint } from '@yaks/graph'
import { hold, morph, PAGE } from '@yaks/ui/navigate'
import { fit } from '@yaks/ux/conversation'
import { type Anchored, anchored } from '@yaks/ux/anchored'
import { composing } from '@yaks/ux/composer'
import { type Change, sidecar } from '@yaks/ux/sidecar'
import {
  accountWords,
  FRIEND_MESSAGES,
  friendHash,
  FRIENDS,
  friendsOf,
  messagesOf,
} from './account-rows.ts'
import { refusal, tell } from './account-browser.ts'
import {
  DOCK,
  type DockAt,
  dockTab,
  type DockView,
  dockView,
  FACE,
  FRIENDS_TAB,
  type Held,
  TOASTS,
  unread,
} from './friends-dock-view.ts'
import { INVITE_PANE } from './invite-view.ts'
import { openInvite } from './open-invite.ts'
import { managePath } from './routes.ts'
import { bindInvitePane } from './invite-binding.ts'
import { pageGraph } from './page-graph.ts'
import { settingsDrafts } from './settings-drafts-browser.ts'

/** How long a toast stays. */
export let TOAST = 6_000

/** The dock's element. */
export let VIEW = `#${DOCK}[data-friends-dock]`

/** Where the open pane is a sheet over the screen (@yaks/ui/Sidecar.css). */
export let PHONE = '(max-width: 700px)'

/** The step in history an open pane stands on at a phone's width. */
let STEP = 'friends-pane'

/** The drafts the dock keeps what is typed to each friend in, by the
 * friend's eid. */
export type Typed = {
  bind: (field: HTMLTextAreaElement, friend: string) => () => void
  spend: (friend: string) => Promise<boolean>
  restore: (friend: string, text: string) => void
}

/** What the dock needs beside its root: the page graph, its drafts (made
 * when first wanted), and the clock. */
export type Docking = {
  graph: Pick<Client, 'watch' | 'mutate'>
  drafts: () => Typed
  now?: () => number
  timer?: (fn: () => void, ms: number) => unknown
}

/** Keep the dock `root`, the side-car's friends pane, drawn from its graph
 * and moved by the person, with its tab; the answer lets go. */
export let bindDock = (root: HTMLElement, o: Docking): () => void => {
  let doc = root.ownerDocument
  overlays(doc)
  let car = root.closest<HTMLElement>('.Sidecar')!
  let side = sidecar(car)
  let tab = car.querySelector<HTMLElement>(`[data-item="${FRIENDS_TAB}"]`)
  let view = JSON.parse(root.dataset.friendsDock!) as DockView
  let me = view.person
  let now = o.now ?? Date.now
  let timer = o.timer ?? ((fn, ms) => setTimeout(fn, ms))
  let friends = o.graph.watch(FRIENDS)
  let messages = o.graph.watch(FRIEND_MESSAGES)
  let at: DockAt = {}
  let askResult: DockAt['ask']
  let askEmail = ''
  let askField = () => root.querySelector<HTMLInputElement>('#friend-email')
  let known: Set<string> | undefined
  let asked = new Set<string>()
  let field: { el: HTMLTextAreaElement; stop: () => void } | undefined
  // Whether the pane is open, as the side-car last said.
  let opened = side.state().open == FRIENDS_TAB
  let shown = () => opened
  let held = () => messagesOf(messages.value) as Held[]
  let listed = () => friends.ready ? friendsOf(friends.value) : undefined
  let body = () => root.querySelector<HTMLElement>('[data-dock-said]')
  let win = doc.defaultView
  // What holds the page to what a person sees while the panel is open.
  let unfit = () => {}
  // The open conversation, held where its reader is (@yaks/ux/anchored):
  // at its newest as it opens.
  let list: { at: HTMLElement; held: Anchored } | undefined
  let hold = (at: HTMLElement | null) => {
    if (at == list?.at) return list?.held.hold()
    list?.held.stop()
    list = at
      ? {
        at,
        held: anchored(at, {
          content: at,
          rows: () => at.querySelectorAll('.Transcript_Row'),
          key: (row) => row.getAttribute('data-key'),
          idle: () => !shown(),
        }),
      }
      : undefined
    list?.held.newest()
  }
  // The step in history the open panel stands on, at a phone's width. A
  // dock framed in an app's side-car (./friends-pane.ts) is a pane's width
  // at every width, and history is its parent's.
  let stepped = false
  let step = () => {
    if (stepped || win?.parent != win || !win?.matchMedia?.(PHONE).matches) {
      return
    }
    let state = win.history.state
    win.history.pushState({ ...state, [STEP]: true }, '', win.location.href)
    stepped = true
  }
  let unstep = () => {
    if (!stepped) return
    stepped = false
    if (win!.history.state?.[STEP]) win!.history.back()
  }

  // The open conversation's messages to the person, read once it shows.
  let read = () => {
    if (!at.friend || !shown()) return
    let fresh = unread(held(), me, at.friend).filter((m) => !asked.has(m.eid))
    if (!fresh.length) return
    for (let m of fresh) asked.add(m.eid)
    Promise.resolve(o.graph.mutate(
      fresh.map((m) => ({
        entity: { eid: m.eid },
        friendMessage: { read: true },
      })),
    )).catch((e: unknown) => {
      for (let m of fresh) asked.delete(m.eid)
      globalThis.reportError?.(e)
    })
  }

  // The composer of the open conversation kept as its friend's draft.
  let keep = () => {
    let el = root.querySelector<HTMLTextAreaElement>(
      '[data-friend-message] [name=say]',
    )
    if (el == field?.el) return
    field?.stop()
    field = el ? { el, stop: o.drafts().bind(el, at.friend!) } : undefined
  }

  let draw = () => {
    let people = listed()
    let rows = held()
    let current = at.friend &&
      people?.find((f) => f.person == at.friend && !f.asking)
    if (current) at.name = current.name
    askEmail = askField()?.value ?? askEmail
    let drawn = dockView(view, people, rows, {
      ...at,
      ask: askResult,
      askEmail,
    }, now())
    let next = root.cloneNode(false) as HTMLElement
    next.append(fragment(doc, h(Fragment, null, ...drawn.pane)))
    morph(root, next)
    root.setAttribute('aria-label', drawn.label)
    root.setAttribute('data-dock-on', drawn.on)
    // The list is as tall as its friends; a conversation stands as tall as
    // the pane may, its box at the foot as messages come.
    root.classList.toggle('Sidecar_Pane-tall', !!drawn.on)
    let toasts = car.querySelector<HTMLElement>(`[${TOASTS}]`)
    if (toasts) {
      let fresh = toasts.cloneNode(false) as HTMLElement
      fresh.append(fragment(doc, drawn.toast))
      morph(toasts, fresh)
    }
    let face = tab?.querySelector<HTMLElement>(`[${FACE}]`)
    if (tab && face) {
      let { label, face: kids } = dockTab(people, rows, me)
      tab.setAttribute('aria-label', label)
      let fresh = face.cloneNode(false) as HTMLElement
      fresh.append(fragment(doc, kids))
      morph(face, fresh)
    }
    keep()
    hold(body())
    read()
  }

  // A message to the person that came since the last answer, where its
  // conversation is not on screen, said in a toast for a while.
  let heard = () => {
    if (!messages.ready) return
    let rows = held()
    if (known) {
      let came = rows.filter((m) =>
        !known!.has(m.eid) && m.to == me && !m.read &&
        !(shown() && at.friend == m.from)
      ).at(-1)
      if (came) {
        at.toast = came.eid
        timer(() => {
          if (at.toast != came.eid) return
          at.toast = undefined
          draw()
        }, TOAST)
      }
    }
    known = new Set(rows.map((m) => m.eid))
  }

  let open = (friend: string | undefined, name?: string) => {
    at = { friend, name }
    if (!shown()) side.move({ type: 'open', name: FRIENDS_TAB })
    draw()
    if (friend && globalThis.matchMedia?.('(pointer: fine)').matches) {
      field?.el.focus()
    }
  }

  let fromAddress = () => {
    let hash = win?.location?.hash
    if (!hash) return
    if (hash == `#${INVITE_PANE}`) openInvite(doc)
    if (hash.startsWith('#friend-')) {
      let friend = listed()?.find((f) =>
        !f.asking && friendHash(f.person) == hash
      )
      if (!friend) return
      win!.location.replace('#')
      open(friend.person, friend.name)
    }
  }

  // A friend removed, or a request withdrawn (./friends-dock-view.ts
  // `friendActions`): the list again, without them, or why it was refused.
  let remove = async (person: string) => {
    at = {}
    draw()
    try {
      await o.graph.mutate([{
        entity: { eid: mint() },
        friendRemove: { person },
      }])
    } catch (error) {
      at = { refused: refusal(error, 'That could not be done. Try again.') }
      draw()
    }
  }

  // A friend pressed in the dock, or anywhere on the page (an Updates card's
  // Open chat), opens their conversation: one no longer a friend by the name
  // it was pressed with, to read. Open friends (the account's Friends page)
  // opens the list.
  let click = (e: MouseEvent) => {
    if (
      e.defaultPrevented || e.button > 0 || e.metaKey || e.ctrlKey ||
      e.shiftKey || e.altKey
    ) {
      return
    }
    // A page swap fetches a redirected URL without its fragment. Follow
    // plain links to the invite in place too, just like the gift button.
    let link = (e.target as Element).closest?.('a[href]')
    let href = link?.getAttribute('href')
    let invite = managePath('invite')
    let inviteLink = link?.getAttribute('aria-controls') == INVITE_PANE ||
      (!link?.hasAttribute('target') &&
        (href == invite || href == win?.location?.origin + invite))
    if (inviteLink && openInvite(doc)) {
      e.preventDefault()
      return
    }
    let hit = (e.target as Element).closest?.(
      '[data-dock-friend], [data-dock-back], [data-friend-remove], [data-dock-open]',
    ) as HTMLElement | null
    let anywhere = hit?.dataset.dockFriend != undefined ||
      hit?.hasAttribute('data-dock-open')
    if (!hit || !root.contains(hit) && !anywhere) return
    if (hit.hasAttribute('data-dock-open')) open(undefined)
    else if (hit.dataset.friendRemove) void remove(hit.dataset.friendRemove)
    else open(hit.dataset.dockFriend, hit.dataset.dockName)
  }

  let ask = async (form: HTMLFormElement) => {
    let input = form.querySelector<HTMLInputElement>('[name=email]')!
    let email = input.value.trim()
    if (!email) return
    askResult = undefined
    tell(form, '')
    try {
      await o.graph.mutate([{ entity: { eid: mint() }, friendAsk: { email } }])
      let field = askField()
      if ((field?.value ?? askEmail).trim() == email) {
        if (field) field.value = ''
        askEmail = ''
      }
      askResult = {
        words: `Asked ${email}. They are in your friends, waiting to say yes.`,
      }
    } catch (error) {
      askResult = {
        words: refusal(error, 'That could not be sent. Try again.'),
        refused: true,
      }
    }
    draw()
  }

  let submit = async (e: Event) => {
    let form = e.target as HTMLFormElement
    if (form.hasAttribute('data-friend-ask')) {
      e.preventDefault()
      return ask(form)
    }
    let to = form.dataset.friendMessage
    if (to === undefined) return
    e.preventDefault()
    let input = form.querySelector<HTMLTextAreaElement>('[name=say]')!
    let words = input.value.trim()
    if (!words) return
    tell(form, '')
    let drafts = o.drafts()
    void drafts.spend(to!)
    input.value = ''
    try {
      await o.graph.mutate([{
        entity: { eid: mint() },
        friendMessage: {
          from: me,
          to,
          words,
          at: new Date(now()).toISOString(),
          read: true,
          operator: false,
        },
      }])
    } catch (error) {
      drafts.restore(to!, words)
      let back = root.querySelector<HTMLFormElement>(
        `[data-friend-message="${to}"]`,
      )
      if (back) {
        tell(back, refusal(error, 'That could not be sent. Try again.'), true)
      }
    }
  }

  let moved = (e: Event) => {
    let was = opened
    opened = (e as CustomEvent<Change>).detail.state.open == FRIENDS_TAB
    if (opened == was) return
    if (opened) {
      unfit = fit(doc)
      step()
    } else {
      unfit()
      unfit = () => {}
      unstep()
    }
    if (opened) at.toast = undefined
    draw()
  }

  // Back to the step under the pane's own closes it.
  let popped = () => {
    if (!stepped || win!.history.state?.[STEP]) return
    stepped = false
    side.move({ type: 'close' })
  }

  let off = [
    friends.subscribe(() => {
      fromAddress()
      draw()
    }),
    messages.subscribe(() => {
      heard()
      draw()
    }),
  ]
  composing(doc)
  doc.addEventListener('click', click)
  root.addEventListener('submit', submit)
  car.addEventListener('sidecar', moved)
  win?.addEventListener('popstate', popped)
  let page = () => {
    fromAddress()
    draw()
  }
  doc.addEventListener(PAGE, page)
  win?.addEventListener('hashchange', fromAddress)
  heard()
  page()
  return () => {
    doc.removeEventListener(PAGE, page)
    doc.removeEventListener('click', click)
    root.removeEventListener('submit', submit)
    car.removeEventListener('sidecar', moved)
    win?.removeEventListener('popstate', popped)
    win?.removeEventListener('hashchange', fromAddress)
    list?.held.stop()
    unfit()
    field?.stop()
    for (let stop of off) stop()
    friends.close()
    messages.close()
  }
}

// What the dock draws from on a page: the tab's page graph, and the
// person's drafts, made when first wanted.
let onPage = (): (person: string) => Docking => {
  let drafts: Typed | undefined
  return (person) => ({
    graph: pageGraph([accountWords], person),
    drafts: () => drafts ??= settingsDrafts({ scope: 'friends', by: person }),
  })
}

/** Keep the dock on screen bound, by one copy of this script: a page from a
 * newer release runs its copy beside this one, and the newer takes the dock
 * over (@yaks/ui/navigate `hold`). A copy binds a dock once, and lets it go
 * once a page without it took its place. */
export let start = (
  doc: Document = document,
  docking: (person: string) => Docking = onPage(),
) => {
  tips(doc)
  searchLists(doc)
  let held: { root: Element; stop: () => void } | undefined
  let each = () => {
    if (held && !held.root.isConnected) {
      held.stop()
      held = undefined
    }
    let root = doc.querySelector<HTMLElement>(VIEW)
    if (!root || held) return
    let { person } = JSON.parse(root.dataset.friendsDock!) as DockView
    let stop = () => {}
    held = { root, stop: () => stop() }
    hold(root, VIEW, () => {
      let o = docking(person)
      let off = bindDock(root, o)
      let drafts: ReturnType<typeof settingsDrafts> | undefined
      let feedback = feedbackCorner(
        root.closest<HTMLElement>('.Sidecar')!,
        '',
        () => {
          drafts = settingsDrafts({ scope: 'feedback', by: person })
          return { person, drafts, api: '' }
        },
      )
      let pane = doc.getElementById(INVITE_PANE)
      let unpane = pane ? bindInvitePane(pane, () => o.graph) : () => {}
      stop = () => {
        stop = () => {}
        off()
        unpane()
        feedback()
        drafts?.close()
      }
      return () => stop()
    })
  }
  each()
  doc.addEventListener(PAGE, each)
}

if (inPage()) start()
