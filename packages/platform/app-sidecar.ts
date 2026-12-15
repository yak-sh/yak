/**
 * yaks.app's side-car on an app's pages, for a member who may write the app
 * (public/edit.js loads this, apps.ts `editOf`): the yak, the Operator's
 * chat in its pane (./operator-corner.ts), the person's friends and the
 * gift that adds one sharing theirs (./friends-corner.ts), and the edit tab.
 * Pressed, edit
 * loads edit mode (./edit-mode.ts, at the app's `./api/_edit.js`) and the
 * app's store client, and edit mode has the pill while it is on: how many
 * changes, the release's message, Save and Done. Edit mode stays on across
 * a reload of the tab until Done.
 *
 * The page draws the side-car from its look (./app-sidecar-view.ts), which
 * the deploy writes beside this script (`look`), into a shadow root of its
 * own in the corner the platform's scripts share (corner.js), which moves
 * it off the app's own controls.
 *
 * @module
 */
import { feedbackCorner } from './feedback-corner.ts'
import { sidecar } from '@yaks/ux/sidecar'
export { prepareSidecarFold } from '@yaks/ux/sidecar-fold'
import { tips } from '@yaks/ui/parts'
import { CHAT, operatorCorner } from './operator-corner.ts'
import { friendsCorner } from './friends-corner.ts'
import { FRIENDS_TAB } from './friends-pane.ts'
import type { PageContext } from './operator-panel.ts'

/** The tab that turns edit mode on and off. */
export let EDIT = 'edit'

/** Where the side-car stands and what its tag said: the app's mount, its
 * own `api/`, the Operator's chat for it, where a save's time is sent, and
 * the release the page is. */
export type Opening = {
  root: ShadowRoot
  host: HTMLElement
  at: string
  api: string
  ask: string
  report?: string
  version: () => string | undefined
}

/** Keep the side-car drawn in `root` moving: its chat, its friends, edit
 * mode, and edit mode kept on across a reload. */
export let appSidecar = (o: Opening) => {
  let { root, host, at, api, ask } = o
  let doc = host.ownerDocument
  let win = doc.defaultView!
  tips(root)
  let car = root.querySelector<HTMLElement>('.Sidecar')!
  let side = sidecar(car)
  feedbackCorner(car, api == at ? api : '')
  let chat = car.querySelector<HTMLElement>(`[data-item="${CHAT}"]`)!
  let pane = car.querySelector<HTMLElement>(`[data-pane="${CHAT}"]`)!
  let strip = car.querySelector<HTMLElement>('.Sidecar_Edit')!
  let yak = car.querySelector<HTMLImageElement>('.Sidecar_Mark')
  if (yak) yak.src = new URL('/yak.webp', ask).href
  let KEPT = 'yaks:editing:' + at
  type Mode = { picked: () => Element | null; stop: () => Promise<unknown> }
  let mode: Mode | null = null
  let closing: Promise<unknown> | undefined

  // What the person is looking at: the page, its title, what they have
  // selected and the section it is in, the element edit mode picked, and
  // the release.
  let context = (): PageContext => {
    let sel = doc.getSelection?.()
    let node = sel?.anchorNode
    let anchor = node?.nodeType == 1
      ? node as Element
      : node?.parentElement ?? null
    let secret = anchor?.closest(
      'input,textarea,select,[data-private],[data-sensitive]',
    )
    let text = sel && !sel.isCollapsed && !secret ? String(sel).trim() : ''
    let picked = mode?.picked() ?? null
    let el = picked ?? (text ? anchor : null)
    let section = ''
    for (let up = el; up && !section; up = up.parentElement) {
      for (
        let s: Element | null = up;
        s && !section;
        s = s.previousElementSibling
      ) {
        if (/^H[1-6]$/.test(s.tagName)) section = s.textContent!.trim()
      }
    }
    let release = o.version()
    return {
      page: win.location.href,
      title: doc.title.slice(0, 200),
      ...text ? { selection: text.slice(0, 1000) } : {},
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
  })
  friendsCorner({
    pane: car.querySelector<HTMLElement>(`[data-pane~="${FRIENDS_TAB}"]`)!,
    tab: car.querySelector<HTMLElement>(`[data-item="${FRIENDS_TAB}"]`)!,
    side,
    platform: ask,
  })

  let kept = (on: boolean) => {
    try {
      if (on) win.sessionStorage.setItem(KEPT, '1')
      else win.sessionStorage.removeItem(KEPT)
    } catch { /* a page with no storage forgets edit mode on reload */ }
  }
  let close = () => {
    closing = mode?.stop()
    mode = null
    kept(false)
    side.move({ type: 'edit', on: false })
  }
  let start = async () => {
    let tab = car.querySelector<HTMLButtonElement>(`[data-item="${EDIT}"]`)!
    tab.disabled = true
    try {
      let [client, edit] = await Promise.all([
        import(api + 'api/client.js'),
        import(api + 'api/_edit.js'),
      ])
      await closing
      mode = edit.editMode(doc, client.drafts(), {
        panel: strip,
        at: api,
        ask,
        report: o.report,
        done: close,
      }) as Mode
      kept(true)
      side.move({ type: 'edit', on: true })
    } catch (e) {
      // The pill says so, and Done gives the tabs back to try again.
      let says = doc.createElement('p')
      says.textContent = `Edit mode could not load. ${
        win.matchMedia('(pointer: coarse)').matches ? 'Tap' : 'Click'
      } the pencil to try again.`
      let done = doc.createElement('button')
      done.type = 'button'
      done.className = 'Button Button-quiet'
      done.textContent = 'Done'
      done.addEventListener('click', () => {
        strip.replaceChildren()
        side.move({ type: 'edit', on: false })
      })
      strip.replaceChildren(says, done)
      side.move({ type: 'edit', on: true })
      globalThis.reportError?.(e)
    } finally {
      tab.disabled = false
    }
  }
  car.addEventListener('sidecar-press', (e) => {
    if ((e as CustomEvent<{ name: string }>).detail.name != EDIT) return
    if (mode) close()
    else void start()
  })
  let on = false
  try {
    on = win.sessionStorage.getItem(KEPT) == '1'
  } catch { /* no storage: edit mode starts off */ }
  if (on) void start()
}
