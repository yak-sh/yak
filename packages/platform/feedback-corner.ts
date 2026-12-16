/** The feedback pane of a hosted page's sidecar. @module */
import { feedbackSidecar } from '@yaks/feedback/sidecar'
import { sidecar } from '@yaks/ux/sidecar'
export { prepareSidecarFold, resolveSidecarFold } from '@yaks/ux/sidecar-fold'
import type { Recipient } from '@yaks/feedback/routing'
import type { Opening } from './app-sidecar.ts'

/** The app's API is under its mount, and its pane names the app, its space
 * and their Operator. The platform's pages (including the home app) use the
 * platform's own support door. */
export let feedbackCorner = (
  car: HTMLElement,
  api = '',
  options?: Parameters<typeof feedbackSidecar>[2],
  to?: Recipient,
) => {
  let load = () => {
    let path = api ? api + 'api/_feedback.js' : '/_feedback.js'
    return import(new URL(path, car.ownerDocument.location.href).href)
  }
  return feedbackSidecar(
    sidecar(car),
    load,
    options ?? (() => ({
      api: api ? new URL(api, car.ownerDocument.location.href).href : '',
      to,
    })),
  )
}

/** The sidecar for a visitor without editing tools. */
export let appSidecar = ({ root, api, to }: Opening) =>
  feedbackCorner(
    root.querySelector<HTMLElement>('.Sidecar')!,
    api,
    undefined,
    to,
  )
