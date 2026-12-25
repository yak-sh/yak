// The gate a page loads (`<script type="module" data-yak-replay="…">`): it
// decides whether this tab is recorded, and only then loads the recorder
// (./record.ts) once the page is idle, so a page nobody records loads a few
// hundred bytes and no more.
//
// Not recorded: a browser asking not to be tracked (Do Not Track, Global
// Privacy Control), one a program drives (`navigator.webdriver`), a page shown
// in a frame, a path the site never records, and a tab the sample leaves out.
// A tab is sampled once, as its first recorded page opens, and keeps its
// session id and its answer for as long as the tab is open (sessionStorage).
import { inPage } from '@yaks/ui/in-page'
import { declined, type Privacy, skipped } from './privacy.ts'

/** What a page's tag says, as JSON in `data-yak-replay`. */
export type Gate = Privacy & {
  /** where chunks are posted */
  to: string
  /** the recorder's address */
  record: string
  /** the share of tabs recorded, 0 to 1 */
  rate: number
}

/** The tab's session: its id, and whether the sample took it. */
export type Tab = { session: string; on: boolean }

let KEY = 'yak-replay'

/** The tab's session as it stands, or a new one sampled at `rate`. Null where
 * the tab cannot keep one: a browser refusing storage throws as it is
 * reached. */
export let tabOf = (
  storage: () => Pick<Storage, 'getItem' | 'setItem'>,
  rate: number,
  random: () => number = Math.random,
  mint = (): string => crypto.randomUUID(),
): Tab | null => {
  try {
    let store = storage()
    let kept = JSON.parse(store.getItem(KEY) ?? 'null') as Tab | null
    if (kept?.session) return kept
    let tab = { session: mint(), on: random() < rate }
    store.setItem(KEY, JSON.stringify(tab))
    return tab
  } catch {
    return null
  }
}

/** Whether a page is recorded, from what its window says of itself. A page
 * drawn on another host than its door's is not: the door keeps only what its
 * own origin's pages post. */
export let recorded = (
  gate: Pick<Gate, 'skip' | 'to'>,
  win: {
    top: unknown
    self: unknown
    navigator: Navigator & { globalPrivacyControl?: boolean }
    location: { pathname: string; origin: string }
    doNotTrack?: string | null
  },
): boolean =>
  win.top == win.self && !win.navigator.webdriver &&
  new URL(gate.to, win.location.origin).origin == win.location.origin &&
  !declined(win.navigator) && win.doNotTrack != '1' &&
  !skipped(win.location.pathname, gate.skip) &&
  typeof CompressionStream == 'function'

let begin = async () => {
  let tag = document.querySelector<HTMLScriptElement>('script[data-yak-replay]')
  let gate = JSON.parse(tag?.dataset.yakReplay ?? 'null') as Gate | null
  if (!gate || !recorded(gate, window)) return
  let tab = tabOf(() => sessionStorage, gate.rate)
  if (!tab?.on) return
  let { record } = await import(gate.record) as typeof import('./record.ts')
  record({ ...gate, session: tab.session })
}

if (inPage()) {
  let idle = globalThis.requestIdleCallback ??
    ((f: () => void) => setTimeout(f, 1))
  let go = () => idle(() => void begin())
  if (document.readyState == 'complete') go()
  else addEventListener('load', go, { once: true })
}
