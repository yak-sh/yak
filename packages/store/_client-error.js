import { createElement as h } from 'react'
import { fragment } from '@yaks/html/dom'
import { ErrorNotice, place, showError } from '@yaks/ui/parts'
import icon from '@yaks/ui/Icon.css' with { type: 'text' }
import overlay from '@yaks/ui/Overlay.css' with { type: 'text' }
import notice from '@yaks/ui/ErrorNotice.css' with { type: 'text' }

export { toast } from './toast.ts'

let sheets = new WeakSet()
let banners = new WeakMap()
let actions = new WeakMap()

let draw = (at, props, words) => {
  let doc = at.ownerDocument
  if (!sheets.has(doc)) {
    let style = doc.createElement('style')
    style.textContent = [icon, overlay, notice].join('\n')
    doc.head.append(style)
    sheets.add(doc)
  }
  return fragment(doc, h(ErrorNotice, props, words)).firstElementChild
}

/** Show one shared banner in place of a view's loading status or clear it. */
export let pageError = (status, message) => {
  banners.get(status)?.remove()
  banners.delete(status)
  status.textContent = ''
  if (!message) return
  let banner = draw(status, null, message)
  status.after(banner)
  banners.set(status, banner)
}

/** Clear an action's error before attempting it again. */
export let clearError = (action) => actions.get(action)?.()

/** Float the shared error notice beside a control on a static page. */
export let actionError = (action, message) => {
  clearError(action)
  if (!action.isConnected) return
  let doc = action.ownerDocument
  let view = doc.defaultView
  let dialog = action.closest('dialog[open]')
  let host = doc.createElement('div')
  host.className = 'Overlay'
  host.append(draw(action, { mod: 'float' }))
  let close = () => {
    host.remove()
    actions.delete(action)
    view.removeEventListener('hashchange', close)
    view.removeEventListener('resize', move)
    doc.removeEventListener('scroll', move, true)
    dialog?.removeEventListener('close', close)
  }
  let move = () => {
    if (!action.isConnected) return close()
    place(host, action.getBoundingClientRect(), 'above')
  }
  actions.set(action, close)
  ;(dialog ?? doc.body).append(host)
  showError(host, message)
  host.querySelector('[data-error-dismiss]').onclick = close
  move()
  view.addEventListener('hashchange', close)
  view.addEventListener('resize', move)
  doc.addEventListener('scroll', move, true)
  dialog?.addEventListener('close', close)
}
