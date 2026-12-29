// Whether a game's page survived its own loading. A phone ends a page that
// holds too much memory, and the page gets no error to report. So a loading
// game leaves a mark in the browser, takes it back once it can be played, and
// the next open that finds one knows the last ended while it loaded. The mark
// is the seconds loaded so far: nothing of the browser or the person.

/** What the page and its browser supply; each has the browser's own by
 * default. */
export type LoadingOptions = {
  /** told `died` with the seconds the last open had loaded for, at most once,
   * and `ready` with this one's */
  say: (how: 'died' | 'ready', seconds: number) => void
  /** which game this is among those kept at one origin */
  name?: string
  store?: () => Pick<Storage, 'getItem' | 'setItem' | 'removeItem'>
  now?: () => number
  /** run something each second until the answer is called */
  each?: (beat: () => void) => () => void
  page?: EventTarget
  doc?: EventTarget & { hidden: boolean }
}

let second = (beat: () => void) => {
  let timer = setInterval(beat, 1000)
  return () => clearInterval(timer)
}

/** Start watching a game load, before anything large is made. Call the answer
 * once the player can move. A page left or hidden takes its mark back, since a
 * phone may end a hidden page for another app's sake. A second tab opened
 * while the first still loads reads that tab's mark as a death.
 *
 * ```ts
 * import { loading } from '@yaks/game/loading'
 * import { equal } from '@yaks/testing'
 *
 * let kept = new Map([['yak-loading vale', '18']]), said: unknown[] = []
 * let playable = loading({
 *   name: 'vale',
 *   say: (...all) => said.push(all),
 *   store: () => ({
 *     getItem: (k) => kept.get(k) ?? null,
 *     setItem: (k, v) => void kept.set(k, v),
 *     removeItem: (k) => void kept.delete(k),
 *   }),
 *   now: () => 0,
 *   each: () => () => {},
 *   page: new EventTarget(),
 *   doc: Object.assign(new EventTarget(), { hidden: false }),
 * })
 * equal(said, [['died', 18]])
 * playable()
 * equal([said.at(-1), kept.size], [['ready', 0], 0])
 * ```
 */
export let loading = ({
  say,
  name = location.pathname,
  store = () => localStorage,
  now = () => performance.now(),
  each = second,
  page = globalThis,
  doc = document,
}: LoadingOptions): () => void => {
  let key = `yak-loading ${name}`
  // A browser that keeps nothing leaves no mark.
  let quietly = <T>(does: () => T): T | null => {
    try {
      return does()
    } catch {
      return null
    }
  }
  let from = now(), open = true
  let clear = () => quietly(() => store().removeItem(key))
  let beat = () => {
    if (!open) return
    if (doc.hidden) return clear()
    let seconds = Math.round((now() - from) / 1000)
    quietly(() => store().setItem(key, String(seconds)))
  }
  let left = quietly(() => store().getItem(key))
  if (left != null) say('died', Number(left) || 0)
  beat()
  let rest = each(beat)
  page.addEventListener('pagehide', clear)
  page.addEventListener('pageshow', beat)
  doc.addEventListener('visibilitychange', beat)
  return () => {
    if (!open) return
    open = false
    rest()
    clear()
    page.removeEventListener('pagehide', clear)
    page.removeEventListener('pageshow', beat)
    doc.removeEventListener('visibilitychange', beat)
    say('ready', Math.round((now() - from) / 100) / 10)
  }
}
