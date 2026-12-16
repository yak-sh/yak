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

/** Hand the asynchronous reporter the errors raised while it loads, and the
 * fetches begun before it wraps fetch that rejected, for it to judge as it
 * judges its own (@yaks/tracker/page.js): a page module can ask its server
 * before the reporter arrives, and an answer that never came is the
 * connection dropping, not a break. The window slot is cleared when the full
 * reporter takes over, handing in its judge; a fetch begun before then that
 * rejects after goes to it as well. */
export let EARLY_REPORT = `(() => {
  let key = Symbol.for('yaks.early-report')
  if (globalThis[key] || globalThis[Symbol.for('yaks.page-report')]) return
  let pending = []
  let hold = (event) => { if (pending.length < 20) pending.push(event) }
  addEventListener('error', hold, true)
  addEventListener('unhandledrejection', hold)
  let plain = globalThis.fetch
  let watching = !!plain
  let judge
  let failed = []
  if (plain) {
    globalThis.fetch = (input, init) => {
      let asked = plain(input, init)
      if (!watching) return asked
      return asked.catch((e) => {
        if (judge) judge(input, init, e)
        else if (failed.length < 20) failed.push([input, init, e])
        throw e
      })
    }
  }
  globalThis[key] = (judging) => {
    removeEventListener('error', hold, true)
    removeEventListener('unhandledrejection', hold)
    delete globalThis[key]
    watching = false
    judge = judging
    for (let [input, init, e] of failed) judge?.(input, init, e)
    failed = []
    return pending
  }
})()`
