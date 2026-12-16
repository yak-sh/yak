import { sidecar } from '@yaks/ux/sidecar'
import { INVITE_PANE, INVITE_TAB } from './invite-view.ts'

/** Open the gift pane in place. Pages without a sidecar use the invite URL. */
export let openInvite = (doc: Document): boolean => {
  let car = doc.getElementById(INVITE_PANE)?.closest<HTMLElement>('.Sidecar')
  if (!car) return false
  sidecar(car).move({ type: 'open', name: INVITE_TAB })
  let location = doc.defaultView?.location
  if (location?.hash == '#menu' || location?.hash == '#' + INVITE_PANE) {
    location.replace('#')
  }
  return true
}
