import { esc } from '@yaks/html/escape'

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
 * rejects after goes to it as well.
 *
 * It also keeps the last sizes the page's ResizeObservers were told of, under
 * `yaks.resizes`: the browser raises a ResizeObserver loop with no stack, and
 * the callback told just before it and the box told just after are what say
 * where it came from. It runs ahead of the page's scripts, so it hears every
 * observer they make. */
export let EARLY_REPORT = `(() => {
  let key = Symbol.for('yaks.early-report')
  if (globalThis[key] || globalThis[Symbol.for('yaks.page-report')]) return
  let pending = []
  let hold = (event) => { if (pending.length < 20) pending.push(event) }
  addEventListener('error', hold, true)
  addEventListener('unhandledrejection', hold)
  let Sizes = globalThis.ResizeObserver
  if (Sizes) {
    let told = globalThis[Symbol.for('yaks.resizes')] = []
    globalThis.ResizeObserver = class ResizeObserver extends Sizes {
      constructor(run) {
        super(typeof run != 'function' ? run : function (entries, observer) {
          told.push({ at: performance.now(), run, entries })
          if (told.length > 30) told.shift()
          return run.call(this, entries, observer)
        })
      }
    }
  }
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
