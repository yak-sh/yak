import { inPage } from '@yaks/ui/in-page'
/** A form the browser sends shows it is sending in the frame of the press:
 * the button pressed waits (`aria-busy`) until the next page replaces this
 * one. A send a script took over (`preventDefault`), one into another tab and
 * a dialog's close are the page's own to show. A page restored by Back is
 * drawn as it was before the send.
 *
 * A page that knows what the answer looks like holds it as a frame (`SENT`):
 * the send draws that frame in place of the page at once, and the browser
 * sends the form behind it.
 * @module
 */

type Window = typeof globalThis

/** The mark on a template holding the frame a send to a path draws at once,
 * its value the path (`/login`), or several space-separated paths. A native
 * send of one of the page's forms to it puts the template's content in place
 * of what stands beside the template, in the press's own frame, and the
 * browser sends the form while it shows: the answer's page is drawn over it
 * when it comes. A link to the path is not a send, and draws nothing. */
export let SENT = 'data-sent'

let self = (at: string | null | undefined) => !at || at.toLowerCase() == '_self'

/** The element that waits on `e`'s send, or none where the page stays. */
export let waiting = (e: SubmitEvent): Element | undefined => {
  let form = e.target as HTMLFormElement | null
  if (!form) return
  let by = e.submitter
  let target = by?.getAttribute('formtarget') ?? form.getAttribute('target')
  let method = by?.getAttribute('formmethod') ?? form.getAttribute('method')
  if (!self(target) || method?.toLowerCase() == 'dialog') return
  return by ?? form
}

// The frame the page holds for where `e` sends its form, on this origin.
let sentFrame = (win: Window, e: SubmitEvent) => {
  let form = e.target as HTMLFormElement
  let action = e.submitter?.getAttribute('formaction') ??
    form.getAttribute('action') ?? ''
  let to: URL
  try {
    to = new URL(action, win.location.href)
  } catch {
    return
  }
  if (to.origin != win.location.origin) return
  return [...win.document.querySelectorAll<HTMLTemplateElement>(
    `template[${SENT}]`,
  )].find((t) => t.getAttribute(SENT)!.split(/\s+/).includes(to.pathname))
}

// Send `form` as the browser would have, with the button that sent it, and
// answer how to take that button's value back out.
let sendNatively = (form: HTMLFormElement, by: HTMLElement | null) => {
  let name = by?.getAttribute('name')
  let carried = name ? form.ownerDocument.createElement('input') : null
  if (carried) {
    carried.type = 'hidden'
    carried.name = name!
    carried.value = by!.getAttribute('value') ?? ''
    form.appendChild(carried)
  }
  form.submit()
  return () => carried?.remove()
}

// Show `frame` in place of what stands beside it, which stays in the page
// (the form being sent is among it), and answer how to take it back.
let drawn = (frame: HTMLTemplateElement) => {
  let region = frame.parentElement!
  let hidden = [...region.children].filter((e) =>
    e != frame && !e.hasAttribute('hidden')
  )
  for (let e of hidden) e.setAttribute('hidden', '')
  let made = [...frame.content.cloneNode(true).childNodes]
  for (let node of made) region.appendChild(node)
  return () => {
    for (let node of made) node.parentNode?.removeChild(node)
    for (let e of hidden) e.removeAttribute('hidden')
  }
}

/** Show each native send of `win`'s forms as pending, and draw the frame the
 * page holds for where it goes (`SENT`). */
export let sending = (win: Window): void => {
  let marked = new Set<Element>()
  let undo: (() => void)[] = []
  win.document.addEventListener('submit', (e) => {
    let at = waiting(e as SubmitEvent)
    if (!at) return
    // Every listener has had its say by the frame the send is drawn in.
    win.requestAnimationFrame(() => {
      if (e.defaultPrevented) return
      at.setAttribute('aria-busy', 'true')
      marked.add(at)
    })
  })
  // After every other listener, so a script that took the send over has.
  win.addEventListener('submit', (e) => {
    let sent = e as SubmitEvent
    if (e.defaultPrevented || !waiting(sent)) return
    let frame = sentFrame(win, sent)
    if (!frame) return
    e.preventDefault()
    undo.push(
      sendNatively(sent.target as HTMLFormElement, sent.submitter),
      drawn(frame),
    )
  })
  win.addEventListener('pageshow', (e) => {
    if (!(e as PageTransitionEvent).persisted) return
    for (let at of marked) at.removeAttribute('aria-busy')
    marked.clear()
    for (let back of undo.splice(0)) back()
  })
}

if (inPage()) sending(globalThis)
