/**
 * yaks.app's side-car on an app's pages, for a member who may write the app
 * (public/edit.js loads this, apps.ts `editOf`): the yak, the Operator's
 * chat in its pane (./operator-corner.ts), the person's friends and the
 * gift that adds one sharing theirs (./friends-corner.ts), and the edit tab.
 * Opening the pencil loads edit mode (./edit-mode.ts, at the app's
 * `./api/_edit.js`) and the app's store client. Its pane counts changes
 * and holds Save and Done while the person edits the page behind it.
 *
 * The page draws the side-car from its look (./app-sidecar-view.ts), which
 * the deploy writes beside this script (`look`), into a shadow root of its
 * own in the corner the platform's scripts share (corner.js), which moves
 * it off the app's own controls.
 *
 * @module
 */
import { feedbackCorner } from './feedback-corner.ts'
import { type Bound, type Change, sidecar } from '@yaks/ux/sidecar'
export { prepareSidecarFold } from '@yaks/ux/sidecar-fold'
import { tips } from '@yaks/ui/parts'
import { CHAT, operatorCorner } from './operator-corner.ts'
import { draftFrameOf, frameCamera } from './draft-frame-browser.ts'
import { selected } from './operator-page-context.ts'
import { OMIT, visibleText } from '@yaks/ux/screen'
import { redacted } from '@yaks/tracker/report'
import { friendsCorner } from './friends-corner.ts'
import { FRIENDS_TAB } from './friends-pane.ts'
import type { PageContext } from './operator-panel.ts'
import type { Recipient } from '@yaks/feedback/routing'

/** The tab that turns edit mode on and off. */
export let EDIT = 'edit'

/** Where the side-car stands and what its tag said: the app's mount, its
 * own `api/`, the Operator's chat for it, where a save's time is sent, the
 * release the page is, and the names its feedback goes to. */
export type Opening = {
  root: ShadowRoot
  host: HTMLElement
  at: string
  api: string
  ask: string
  editable?: boolean
  propose?: boolean
  report?: string
  version: () => string | undefined
  to?: Recipient
}

/** Keep the side-car drawn in `root` moving: its chat, its friends, edit
 * mode, and edit mode kept on across a reload. */
export let appSidecar = (o: Opening) => {
  let { root, host, at, api, ask } = o
  let doc = host.ownerDocument
  let win = doc.defaultView!
  tips(root)
  let car = root.querySelector<HTMLElement>('.Sidecar')!
  if (o.editable === false) {
    car.querySelector(`[data-item="${EDIT}"]`)?.remove()
    car.querySelector(`[data-pane="${EDIT}"]`)?.remove()
  }
  let side = sidecar(car)
  // On a draft's frame page the draft draws itself (./draft-frame-browser.ts).
  let framed = draftFrameOf(doc)
  feedbackCorner(car, api == at ? api : '', undefined, o.to)
  let chat = car.querySelector<HTMLElement>(`[data-item="${CHAT}"]`)!
  let pane = car.querySelector<HTMLElement>(`[data-pane="${CHAT}"]`)!
  let yak = car.querySelector<HTMLImageElement>('.Sidecar_Mark')
  if (yak) yak.src = new URL('/yak.webp', ask).href
  let pickedElement = o.editable === false
    ? () => null
    : editCorner(side, at, async () => {
      let [client, edit] = await Promise.all([
        import(api + 'api/client.js'),
        import(api + 'api/_edit.js'),
      ])
      return (panel, done) =>
        edit.editMode(doc, client.drafts(), {
          panel,
          note: root.querySelector<HTMLTemplateElement>(
            '[data-translation-note]',
          ),
          at: api,
          ask,
          openChat: o.propose
            ? () => side.move({ type: 'open', name: CHAT })
            : undefined,
          propose: o.propose,
          report: o.report,
          done,
        })
    })

  // What the person is looking at: the page, its title, what they have
  // selected and the section it is in, the element edit mode picked, and
  // the release.
  let context = (): PageContext => {
    let { el: anchor, text } = selected(doc) ?? {}
    let picked = pickedElement()
    if (picked?.closest(OMIT)) picked = null
    let el = picked ?? (text ? anchor : null)
    let section = ''
    for (let up = el; up && !section; up = up.parentElement) {
      for (
        let s: Element | null = up;
        s && !section;
        s = s.previousElementSibling
      ) {
        if (/^H[1-6]$/.test(s.tagName)) section = visibleText(s)
      }
    }
    let release = o.version()
    let draft = doc.documentElement.dataset.yakDraft
    return {
      page: redacted(win.location.href),
      title: doc.title.slice(0, 200),
      ...text ? { selection: text } : {},
      ...section ? { section: section.slice(0, 200) } : {},
      ...picked
        ? {
          element: picked.getAttribute('data-copy') ||
            picked.closest('[data-copy-list]')?.getAttribute(
              'data-copy-list',
            ) ||
            picked.id || picked.tagName.toLowerCase(),
        }
        : {},
      ...release ? { release: Number(release) } : {},
      ...draft ? { draft } : {},
    }
  }
  // A press on the chat's tab clears the selection it means to send, so
  // what the page held is read as the press begins.
  let held: PageContext | undefined
  chat.addEventListener('pointerdown', () => held = context())
  let given = () => {
    let at = held ?? context()
    held = undefined
    return at
  }
  operatorCorner({
    pane,
    tab: chat,
    side,
    host,
    api,
    at: new URL(at, win.location.href).href,
    ask,
    context: given,
  }, framed ? frameCamera(framed) : undefined)
  friendsCorner({
    pane: car.querySelector<HTMLElement>(`[data-pane~="${FRIENDS_TAB}"]`)!,
    tab: car.querySelector<HTMLElement>(`[data-item="${FRIENDS_TAB}"]`)!,
    side,
    platform: ask,
  })
}

type Mode = {
  picked: () => Element | null
  stop: (leaving?: Promise<void>) => Promise<unknown>
}
type Start = (panel: HTMLElement, done: () => void) => Mode

/** The open pane owns the editor. Leave its tools on screen through the
 * closing animation, but stop editing the page as soon as the pane closes.
 * An import or a pending save may finish after the person switches panes. */
export let editCorner = (
  side: Bound,
  at: string,
  load: () => Promise<Start>,
): () => Element | null => {
  let panel = side.root.querySelector<HTMLElement>('.Sidecar_Edit')!
  let doc = panel.ownerDocument
  let win = doc.defaultView!
  let key = 'yaks:editing:' + at
  let mode: Mode | undefined
  let closing: Promise<unknown> | undefined
  let loading = false
  let keep = (on: boolean) => {
    try {
      if (on) win.sessionStorage.setItem(key, '1')
      else win.sessionStorage.removeItem(key)
    } catch { /* a page with no storage forgets edit mode on reload */ }
  }
  let close = () => side.move({ type: 'close' })
  let open = async () => {
    if (loading) return
    loading = true
    panel.textContent = 'Opening edit mode…'
    try {
      let start = await load()
      await closing
      if (side.state().open != EDIT) return
      mode = start(panel, close)
      keep(true)
    } catch (e) {
      globalThis.reportError?.(e)
      if (side.state().open != EDIT) return
      let done = doc.createElement('button')
      done.type = 'button'
      done.className = 'Button Button-quiet'
      done.textContent = 'Done'
      done.addEventListener('click', close)
      panel.replaceChildren(
        'Edit mode could not load. Reopen the pencil to try again.',
        done,
      )
    } finally {
      loading = false
    }
  }
  side.root.addEventListener('sidecar', (e) => {
    let { state, was, leaving } = (e as CustomEvent<Change>).detail
    if (state.open == was.open) return
    if (state.open == EDIT) void open()
    else if (was.open == EDIT) {
      if (mode) closing = mode.stop(leaving)
      mode = undefined
      keep(false)
    }
  })
  let on = false
  try {
    on = win.sessionStorage.getItem(key) == '1'
  } catch { /* no storage: edit mode starts off */ }
  if (on) side.move({ type: 'open', name: EDIT })
  return () => mode?.picked() ?? null
}
