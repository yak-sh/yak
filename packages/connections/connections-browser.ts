import { inPage } from '@yaks/ui/in-page'
import { overlays } from '@yaks/ui/overlays'
import { type Address, navigable } from '@yaks/ui/navigable'
/**
 * A space's Connections page in the browser (D-475 step 5). The page is drawn
 * from its `connectionsPage` row (./connections-view.ts), and here it is drawn
 * again from the tab's page graph as the row moves: a key saved in another
 * tab, an app given a connection by an agent, a server signed in to.
 *
 * What the page shows follows its address. The hash opens one thing in the
 * page's dialog, drawn from the row at once, unless it names a place on the
 * page; one the row does not hold (a
 * service from the integration directory) is asked of the server
 * (`?detail=`). The dialog is a navigable modal (@yaks/ui/navigable):
 * opening it pushes one entry, Back closes it, and closing it any other way
 * takes that entry back. The search, a kind of service and the trash ask the row
 * again, as the page's line names them (./connections-page.ts `askOf`).
 *
 * Each button the page's forms send writes a `connectionAct` through the
 * graph, which the door does as the person: what it says is said where the
 * button was pressed, and a sign-in sends the person to the service. A
 * sign-in into another tab (a broker's) is the form's own post. A space at
 * its plan's connections is offered the Plus plan, whose button writes a
 * `leave` as the Billing page's does (@yaks/platform/leave `leaveTo`).
 *
 * The view is `[data-view="connections"]`, saying what it draws for in
 * `data-connections-view` (`ConnectionsView`).
 *
 * @module
 */
import { type Clock, system } from '@yaks/fp'
import { fragment } from '@yaks/html/dom'
import { able, answer as signed, declined } from '@yaks/passkey/browser'
import { copying, shown as copyable } from '@yaks/ui/copy-browser'
import type { RecoveryKey } from './recovery-browser.ts'
import { searchFor } from '@yaks/ux/search'
import type { Bundle } from '@yaks/graph'
import type { Client } from '@yaks/client'
import { mint } from '@yaks/graph'
import { CallError } from '@yaks/tools/errors'
import { showError } from '@yaks/ui/ErrorNotice'
import { DRAW, type Drawing, leaving, morph, PAGE } from '@yaks/ui/navigate'
import { actionFailure, tell } from '@yaks/platform/page-feedback'
import { bindConnectionIcon } from './connection-icon-browser.ts'
import { drawn, pageGraph } from '@yaks/dashboard/page-graph'
import { leaveTo, leaveWords } from '@yaks/platform/leave'
import { SAVE_THROUGH, type SavingForm } from '@yaks/dashboard/page-parts'
import {
  actedOf,
  askOf,
  type Connections,
  connectionsPage,
  connectionsWords,
  pageOf,
  sentOf,
  UNCONFIRMED,
} from './connections-page.ts'
import {
  chosen,
  connectionPath,
  type ConnectionsView,
  connectionsView,
  connectionWords,
  holds,
  recoveryMade,
} from './connections-view.ts'

/** The Connections view. */
export let VIEW = '[data-view="connections"]'

// The rows the page carried for its first paint, and what a press said,
// stay as they are.
let KEPT = {
  leave: (n: Node) => {
    let e = n as Element
    return e.localName == 'script' || e.hasAttribute?.('data-said') ||
      e.hasAttribute?.('data-save-mounted') ||
      e.hasAttribute?.('data-recovery-made') ||
      e.hasAttribute?.('data-error-notice')
  },
  keeps: (e: Element, name: string) =>
    name == 'open' && e.hasAttribute('data-save-fold'),
}

/** What the address's hash opens, if anything. A place on the page
 * (`placed`: the frame's `#menu`, a skip link's
 * `#main`, a contents link to a heading) opens nothing. */
export let openedIn = (
  hash: string,
  placed: (id: string) => boolean = () => false,
): string | undefined => {
  try {
    let key = decodeURIComponent(hash.slice(1))
    return key && key != 'find' && key != 'new:connection' && !placed(key)
      ? key
      : undefined
  } catch {
    return undefined
  }
}

// Whether `dialog` is open over the page, not only open in it, as a
// document that knows no `:modal` says by its being open.
let modal = (dialog: HTMLDialogElement) => {
  try {
    return dialog.matches(':modal')
  } catch {
    return dialog.open
  }
}

// Show the dialog over the page while it is open, or put it away.
let shown = (dialog: HTMLDialogElement | null, opening: boolean) => {
  if (!opening && dialog?.open) dialog.close()
  if (opening && dialog && !modal(dialog)) {
    if (dialog.open) dialog.close()
    dialog.showModal()
  }
}

/** Draw `root` again from `c`, its dialog open on `opened`. */
export let drawConnections = (
  root: HTMLElement,
  view: ConnectionsView,
  c: Connections,
  opened: string | null,
): void => {
  let doc = root.ownerDocument
  let next = root.cloneNode(false) as HTMLElement
  next.append(
    fragment(doc, connectionsView(view, c, opened)),
  )
  let opening = !!next.querySelector('#connect[open]')
  if (!opening) shown(root.querySelector('#connect'), false)
  morph(root, next, KEPT)
  shown(root.querySelector('#connect'), opening)
}

/** Open `root`'s dialog on `opened` as drawn from `c`, or close it, by
 * showing the one body of the many already drawn: what a press on a card
 * does, where drawing the page again redraws thousands of nodes to change
 * a few. False when the page holds no body for it, which only drawing the
 * page again can add. */
export let chooseConnection = (
  root: HTMLElement,
  c: Connections,
  opened: string | null,
): boolean => {
  let dialog = root.querySelector<HTMLDialogElement>('#connect')
  if (!dialog) return false
  let { key, label } = opened ? chosen(c, opened) : { key: null, label: '' }
  let bodies = [...dialog.children].filter((b) => b.hasAttribute('data-key'))
  let body = key ? bodies.find((b) => b.getAttribute('data-key') == key) : null
  if (key && !body) return false
  for (let b of bodies) b.toggleAttribute('hidden', b != body)
  if (body) dialog.setAttribute('data-modal-key', key!)
  else dialog.removeAttribute('data-modal-key')
  dialog.setAttribute('aria-label', body ? label : 'Manage connection')
  root.querySelector('[data-connections]')?.toggleAttribute('inert', !!body)
  root.querySelector('[data-connections-missing]')?.remove()
  shown(dialog, !!body)
  return true
}

// The script that makes a recovery key, at its own address: a variable, so the
// bundler leaves it out of this one.
let RECOVERY_SCRIPT = '/_recovery.js'

/** What the page asks of the browser beyond its document: a passkey's answer
 * to a request, null where the person chose none, and a new recovery key. */
export type Asks = {
  passkey: (options: object) => Promise<object | null>
  recoveryKey: () => Promise<RecoveryKey>
}

let asks: Asks = {
  passkey: async (options) => {
    if (!able()) {
      throw new CallError('arguments', 'This browser cannot use passkeys.')
    }
    try {
      return await signed(options as Record<string, unknown>)
    } catch (e) {
      if (declined(e)) return null
      throw e
    }
  },
  recoveryKey: async () => (await import(RECOVERY_SCRIPT)).recoveryKey(),
}

/** Keep the Connections view `root` drawn from `graph`, following the
 * address it is at, and send its presses through it. The answer lets go of
 * it all. */
export let bindConnections = (
  root: HTMLElement,
  graph: Pick<Client, 'watch' | 'mutate'>,
  win:
    & Pick<Window, 'location' | 'history' | 'addEventListener'>
    & Partial<Pick<Window, 'removeEventListener' | 'open'>> = globalThis,
  after: Clock['after'] = system.after,
  { passkey, recoveryKey }: Asks = asks,
): () => void => {
  let view = JSON.parse(root.dataset.connectionsView!) as ConnectionsView
  overlays(root.ownerDocument)
  let placed = (id: string) => !!root.ownerDocument.getElementById(id)
  let find = searchFor(root)
  let field = find?.querySelector<HTMLInputElement>('input[name=q]')
  let space = view.space.eid
  let path = win.location.pathname
  let origin = new URL(win.location.href).origin
  // What the address asks, and what the watch asks: the same, or with the
  // one thing the dialog opened that the row was not read for.
  let base = view.ask
  let ask = ''
  let held: Connections | undefined = pageOf(
    drawn(view.person, root)?.rows ?? [],
  )
  let watch: ReturnType<typeof graph.watch> | undefined
  // What the page was drawn from last.
  let drew: { c: Connections; ask: string } | undefined
  let off = () => {}
  let icons = new Map<HTMLElement, () => void>()
  let icon = () => {
    for (let [mark, close] of icons) {
      if (root.contains(mark)) continue
      close()
      icons.delete(mark)
    }
    let mark = root.querySelector<HTMLElement>(
      'dialog[open] .Modal_Body:not([hidden]) [data-connection-icon]',
    )
    if (!mark || !mark.closest('details')?.open || icons.has(mark)) return
    icons.set(
      mark,
      bindConnectionIcon(mark, view.person, win.location.pathname),
    )
  }
  let asking = (next: string) => {
    if (watch && next == ask) return
    ask = next
    off()
    watch?.close()
    let now = graph.watch(connectionsPage(space, ask))
    watch = now
    off = now.subscribe(draw)
  }
  // A refusal said out of sight of the form it came from: at the head of the
  // dialog body `at`, or of the page where `at` is null. Drawing again keeps
  // it until the person dismisses it, presses again, or closes that body.
  let refused: { at: string | null; words: string } | undefined
  let notice = (at: string | null) => {
    if (at == null) {
      return root.querySelector<HTMLElement>(
        '[data-connections] > [data-connections-status]',
      )
    }
    let body = [...root.querySelectorAll<HTMLElement>('.Modal_Body')]
      .find((b) => b.dataset.modalKey == at && !b.hasAttribute('hidden'))
    return body?.querySelector<HTMLElement>('[data-connections-status]') ??
      null
  }
  // The address alone says what the dialog shows: its hash, or the
  // `detail` or `mcp` the server drew it opened on. Under it is the same
  // address without them.
  let address: Address = {
    read: (l) => {
      let search = new URLSearchParams(l.search)
      let hash = openedIn(l.hash, placed)
      let mcp = search.get('mcp')
      return hash && hash != `mcp-${mcp}`
        ? hash
        : search.get('detail') ?? (mcp ? `mcp:${mcp}` : undefined)
    },
    at: (key, l) => address.under(l) + '#' + encodeURIComponent(key),
    under: (l) => {
      let to = new URL(l.href)
      to.searchParams.delete('detail')
      to.searchParams.delete('mcp')
      return to.pathname + to.search
    },
  }
  let draw = () => {
    let c = watch && pageOf(watch.value)
    if (c) held = c
    if (!held) return
    let search = new URLSearchParams(win.location.search)
    let key = address.read(win.location)
    // One the row was not read for is asked of the server, drawn loading
    // until it answers.
    if (key && !holds(held, key)) {
      let asked = new URLSearchParams(base)
      asked.set('detail', key)
      asking(askOf(asked))
    } else if (!key && ask != base) {
      asking(base)
    }
    // A press that moves only the hash shows one of the bodies drawn.
    // The field keeps the space typed before the next word. Only the
    // page graph's query needs the normalized address.
    let asked = search.toString()
    if (field && drew?.ask != asked) {
      let words = connectionWords(search)
      if (field.value != words) field.value = words
    }
    let same = drew?.c == held && drew.ask == asked
    if (!same || !chooseConnection(root, held, key ?? null)) {
      drawConnections(root, { ...view, ask: asked }, held, key ?? null)
    }
    drew = { c: held, ask: asked }
    if (refused?.at != null && !notice(refused.at)) refused = undefined
    showError(
      notice(null),
      watch?.refused
        ? 'These are the last connections we could load. Reload the page to see newer changes.'
        : refused?.at === null
        ? refused.words
        : '',
    )
    if (refused?.at != null) showError(notice(refused.at), refused.words)
    icon()
    // Settings without a credential use the graph's write door. The key
    // form posts directly so the page graph never queues the pasted value.
    for (let form of root.querySelectorAll<SavingForm>('form[data-save]')) {
      if (!form.hasAttribute('data-save-reset')) form[SAVE_THROUGH] = press
    }
  }
  let stopSearch: (() => void) | undefined
  // The page at `to`, whose search is what the page asks of its row.
  let go = (to: URL, push = true) => {
    stopSearch?.()
    let at = `${to.pathname}${to.search}${to.hash}`
    // What the open dialog asks next (an MCP server's tools) stays on its
    // entry; a new entry is the page's.
    if (nav.showing() !== undefined && address.read(to) !== undefined) {
      push = false
    }
    if (push) nav.forget(), win.history.pushState(null, '', at)
    else win.history.replaceState(win.history.state, '', at)
    let next = askOf(to.searchParams)
    if (next != base) asking(base = next)
    draw()
  }
  // A press of one of the page's buttons, the fields its form sent: what
  // the page says of it, or, for a sign-in, the person sent to the service,
  // in `tab` where it leaves in a tab of its own. What the door refuses is
  // thrown as what the page says.
  let press = async (body: FormData, tab?: Window): Promise<string> => {
    let answer: Bundle[]
    try {
      answer = await graph.mutate([{
        entity: { eid: mint() },
        connectionAct: {
          space,
          page: `${win.location.pathname}${win.location.search}`,
          form: sentOf(body),
        },
      }])
    } catch (error) {
      throw new CallError(
        'arguments',
        actionFailure(error, UNCONFIRMED),
      )
    }
    let acted = actedOf(answer)
    if (acted?.no) {
      throw new CallError(
        'arguments',
        acted.say ?? UNCONFIRMED,
      )
    }
    if (acted?.passkey) {
      let { options, held } = acted.passkey
      let used = await passkey(options)
      if (!used) return ''
      let next = new FormData()
      next.set('do', 'recovery-change')
      next.set('held', held)
      next.set('passkey', JSON.stringify(used))
      return press(next)
    }
    if (acted?.go) (tab ?? win).location.assign(acted.go)
    return acted?.say ?? ''
  }
  let here = () => new URL(win.location.href)
  // The dialog closed: its entry taken back, or its address replaced.
  let shut = () => {
    void nav.closed()
    if (address.read(win.location) === undefined) return draw()
    go(new URL(address.under(win.location), win.location.href), false)
  }
  // The plan offered at the space's connections leaves for its checkout.
  let checkout = async (button: HTMLButtonElement) => {
    let card = button.closest<HTMLElement>('.Bill')
    let lost = 'Checkout could not open. Try again.'
    tell(card, '')
    button.disabled = true
    try {
      let to = await leaveTo(graph, space, button)
      if (to) return win.location.assign(to)
      tell(card, lost, true)
    } catch (error) {
      tell(card, actionFailure(error, lost), true)
    }
    button.disabled = false
  }
  // A recovery key made here and shown in the page's slot for it, in place of
  // one made before and not saved. It is never sent, only its public half is.
  let making = async (button: HTMLButtonElement) => {
    let form = button.closest('form')
    tell(form, '')
    button.disabled = true
    try {
      let key = await recoveryKey()
      let slot = root.querySelector<HTMLElement>('[data-recovery-slot]')
      slot?.replaceChildren(
        fragment(root.ownerDocument, recoveryMade(key, form?.action ?? '')),
      )
      if (slot) copyable(slot)
    } catch (error) {
      tell(form, actionFailure(error, 'No key was made. Try again.'), true)
    }
    button.disabled = false
  }
  let click = (e: Event) => {
    let event = e as MouseEvent
    let make = (e.target as Element).closest<HTMLButtonElement>(
      '[data-recovery-make]',
    )
    if (make) return void making(make)
    if ((e.target as Element).closest('[data-error-dismiss]')) {
      refused = undefined
    }
    let buy = (e.target as Element).closest<HTMLButtonElement>('.Bill_Go')
    if (buy) return void checkout(buy)
    let link = (e.target as Element).closest<HTMLAnchorElement>('a[href]')
    if (
      !link || event.defaultPrevented || event.button > 0 || event.metaKey ||
      event.ctrlKey || event.shiftKey || event.altKey || link.target ||
      link.hasAttribute('download')
    ) return
    let to = new URL(link.getAttribute('href')!, win.location.href)
    let now = here()
    if (link.hasAttribute('data-modal-close')) {
      event.preventDefault()
      return shut()
    }
    if (to.origin != now.origin || to.pathname != now.pathname) return
    event.preventDefault()
    // A link that only opens the dialog gives it its entry.
    let key = to.search == now.search ? address.read(to) : undefined
    if (key !== undefined) {
      nav.opened(key)
      return draw()
    }
    go(to)
  }
  let cancel = (e: Event) => {
    e.preventDefault()
    shut()
  }
  let searching = () => {
    let to = connectionPath(view, held, here().searchParams.has('trash'))
    to.searchParams.set('q', field!.value)
    go(to, false)
  }
  let typed = () => {
    stopSearch?.()
    stopSearch = after(200, searching)
  }
  let submit = (event: Event) => {
    event.preventDefault()
    searching()
  }
  let sent = async (e: Event) => {
    if (e.defaultPrevented) return
    let event = e as SubmitEvent
    let form = event.target as HTMLFormElement
    let by = event.submitter as HTMLButtonElement | null
    let target = by?.getAttribute('formtarget') ?? form.getAttribute('target')
    let to = new URL(form.getAttribute('action') ?? '', win.location.href)
    let apart = target == '_blank'
    if (
      form.method != 'post' || form.enctype == 'multipart/form-data' ||
      (target && target != '_self' && !apart) ||
      to.pathname != win.location.pathname
    ) return
    event.preventDefault()
    // A sign-in that leaves in a tab of its own has the tab opened now, while
    // the press still allows it, and sent on once the door answers; a refusal
    // closes it and is said here, beside the button.
    let tab = apart ? win.open?.('', '_blank') ?? undefined : undefined
    if (tab) tab.opener = null
    let body = new FormData(form, by)
    // A form an item's menu sends may be out of sight: what came of it is said
    // at the head of the dialog it is in, where that is open and has one, or
    // else of the page.
    let away = form.checkVisibility?.() === false
    let key = form.closest<HTMLElement>('.Modal_Body')?.dataset.modalKey
    let at = away && key != null && notice(key) ? key : null
    let said = away ? notice(at) : form
    if (refused) showError(notice(refused.at), '')
    refused = undefined
    tell(said, '')
    by?.setAttribute('aria-busy', 'true')
    try {
      let words = await press(body, tab)
      // A recovery key saved is put away, and said beside where it was made.
      if (words && form.hasAttribute('data-recovery-made')) {
        form.remove()
        said = root.querySelector<HTMLElement>('form[data-recovery]')
      }
      tell(said, words)
    } catch (error) {
      tab?.close()
      let words = error instanceof CallError ? error.message : actionFailure(
        error,
        UNCONFIRMED,
      )
      if (away) refused = { at, words }
      tell(said, words, true)
    } finally {
      by?.removeAttribute('aria-busy')
    }
  }
  let within = (to: URL) => to.origin == origin && to.pathname == path
  let moved = () => {
    let to = here()
    if (within(to)) go(to, false)
  }
  // Back and Forward inside Connections are driven by its page graph.
  // Claim them before the frame navigator swaps in a loading page.
  let drawing = (event: Event) => {
    let asked = (event as CustomEvent<Drawing>).detail
    if (within(asked.to)) asked.draw = () => go(asked.to, false)
  }
  // Back closes the dialog, Forward or a loaded address opens it.
  let nav = navigable(win, 'connection', { show: draw, hide: draw }, address)
  nav.start()
  root.ownerDocument.addEventListener(DRAW, drawing)
  let uncopy = copying(root)
  root.addEventListener('click', click)
  root.addEventListener('cancel', cancel, true)
  find?.addEventListener('input', typed)
  find?.addEventListener('submit', submit)
  root.addEventListener('submit', sent)
  root.addEventListener('toggle', icon, true)
  win.addEventListener('popstate', moved)
  asking(base)
  draw()
  return () => {
    stopSearch?.()
    uncopy()
    root.removeEventListener('click', click)
    root.removeEventListener('cancel', cancel, true)
    find?.removeEventListener('input', typed)
    find?.removeEventListener('submit', submit)
    root.removeEventListener('submit', sent)
    root.removeEventListener('toggle', icon, true)
    for (let close of icons.values()) close()
    win.removeEventListener?.('popstate', moved)
    nav.stop()
    root.ownerDocument.removeEventListener(DRAW, drawing)
    off()
    watch?.close()
  }
}

let start = (doc: Document = document) => {
  let bound = new Set<Element>()
  let each = () => {
    for (let root of doc.querySelectorAll<HTMLElement>(VIEW)) {
      if (bound.has(root)) continue
      bound.add(root)
      let { person } = JSON.parse(
        root.dataset.connectionsView!,
      ) as ConnectionsView
      let stop = bindConnections(
        root,
        pageGraph([connectionsWords, leaveWords], person),
      )
      leaving(doc).addEventListener('abort', () => {
        bound.delete(root)
        stop()
      }, { once: true })
    }
  }
  each()
  doc.addEventListener(PAGE, each)
}

if (inPage()) start()
