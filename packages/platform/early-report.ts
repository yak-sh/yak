import { esc } from './escape.ts'

/** Load the full reporter without holding up the document parser. */
export let reportTag = (
  src: string,
  at: string,
  deploy?: string,
  version?: number,
): string =>
  `<script src="${esc(src)}" async fetchpriority="low" data-yak-at="${
    esc(at)
  }"${deploy ? ` data-yak-deploy="${esc(deploy)}"` : ''}${
    version == null ? '' : ` data-yak-version="${version}"`
  }></script>`

/** Hand the asynchronous reporter the errors raised while it loads.
 * The window slot is cleared when the full reporter takes over. */
export let EARLY_REPORT = `(() => {
  let key = Symbol.for('yaks.early-report')
  if (globalThis[key] || globalThis[Symbol.for('yaks.page-report')]) return
  let pending = []
  let hold = (event) => { if (pending.length < 20) pending.push(event) }
  addEventListener('error', hold, true)
  addEventListener('unhandledrejection', hold)
  globalThis[key] = () => {
    removeEventListener('error', hold, true)
    removeEventListener('unhandledrejection', hold)
    delete globalThis[key]
    return pending
  }
})()`
