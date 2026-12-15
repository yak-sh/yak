/** The feedback pane of a hosted page's sidecar. @module */
import { feedbackSidecar } from '@yaks/feedback/sidecar'
import { sidecar } from '@yaks/ux/sidecar'
export { prepareSidecarFold, resolveSidecarFold } from '@yaks/ux/sidecar-fold'
import type { Opening } from './app-sidecar.ts'

/** The app's API is under its mount. The platform's pages (including
 * the home app) use the platform's own support door. */
export let feedbackCorner = (
  car: HTMLElement,
  api = '',
  options?: Parameters<typeof feedbackSidecar>[2],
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
    })),
  )
}

/** The sidecar for a visitor without editing tools. */
export let appSidecar = ({ root, api }: Opening) =>
  feedbackCorner(root.querySelector<HTMLElement>('.Sidecar')!, api)
