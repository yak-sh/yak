import { sidecar } from '@yaks/ux/sidecar'
import { INVITE_PANE, INVITE_TAB } from './invite-view.ts'

/** Open the gift pane in place, closing the phone's menu first so the
 * pane's own address stands over the page. Pages without a sidecar use the
 * invite URL. */
export let openInvite = (doc: Document): boolean => {
  let car = doc.getElementById(INVITE_PANE)?.closest<HTMLElement>('.Sidecar')
  if (!car) return false
  let location = doc.defaultView?.location
  if (location?.hash == '#menu') location.replace('#')
  sidecar(car).move({ type: 'open', name: INVITE_TAB })
  return true
}
