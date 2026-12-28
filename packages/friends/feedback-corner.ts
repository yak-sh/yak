/** The feedback pane of a hosted page's sidecar. @module */
import { feedbackSidecar } from '@yaks/feedback/sidecar'
import { sidecar } from '@yaks/ux/sidecar'
import { bindHome } from '@yaks/dashboard/way-home'
export { prepareSidecarFold, resolveSidecarFold } from '@yaks/ux/sidecar-fold'

/** The platform's own support door, for yaks.app's pages (including the home
 * app). An app's visitor talks to the space's Operator in its chat. */
export let feedbackCorner = (
  car: HTMLElement,
  api = '',
  options?: Parameters<typeof feedbackSidecar>[2],
): () => void => {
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
export let appSidecar = (
  { root, api }: { root: ShadowRoot; api: string },
): () => void => {
  let car = root.querySelector<HTMLElement>('.Sidecar')!
  bindHome(car)
  return feedbackCorner(car, api)
}
