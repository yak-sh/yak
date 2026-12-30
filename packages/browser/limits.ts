// The bounds of a browser visit: how large its window, how long it waits and
// how many steps it takes. They stand apart from the visit (./visit.ts) so a
// tool's words can say them without loading the browser driver, which only a
// Worker runs.

let size = { minimum: 240, maximum: 2560 }
export let PREVIEW_WAIT = { minimum: 0, maximum: 3000 }
export let PREVIEW_VIEW = {
  width: { ...size, default: 1280 },
  height: { ...size, default: 900 },
  wait: { ...PREVIEW_WAIT, default: 1000 },
}

export let PREVIEW_STEPS = 6
export let PREVIEW_WAIT_EXAMPLE = 500
export let PREVIEW_WAIT_SPAN =
  `${PREVIEW_WAIT.minimum}–${PREVIEW_WAIT.maximum} ms`
export let PREVIEW_WAIT_RANGE =
  `A wait step takes ${PREVIEW_WAIT_SPAN} in whole numbers.`
export let PREVIEW_WAIT_CAPPED =
  `Longer waits are capped at ${PREVIEW_WAIT.maximum} ms.`
export let PREVIEW_WAIT_HELP = PREVIEW_WAIT_RANGE +
  ` ${PREVIEW_WAIT_CAPPED} For example, {"wait": ${PREVIEW_WAIT_EXAMPLE}} pauses for half a second.`
export let PREVIEW_STEPS_HELP = `steps takes 0–${PREVIEW_STEPS} actions.`

export let RENDER = 15_000
// A step's time. Cloudflare's browser has no GPU, so a WebGL page draws each
// frame in software, and every DevTools command a tap sends waits for one:
// a tap on a 3D game took 2.6 to 4.4 s there.
export let STEP = 4_000

// The most an app_preview's work may take: the load and capture, and six
// steps (its most). The most a visit's planned waits get, too.
export let MOST = RENDER + PREVIEW_STEPS * STEP

// How long a step waits for the element it names to appear.
export let FIND = 5_000

/** Whether a step only watches the page, so a visit made of such steps can be
 * taken again.
 *
 * ```ts
 * import { assertEquals } from '@std/assert'
 * import { watches } from '@yaks/browser/limits'
 * assertEquals([{ until: 'text=Done' }, { tap: '#go' }].map(watches), [true, false])
 * ```
 */
export let watches = (step: object): boolean =>
  'wait' in step || 'until' in step || 'shot' in step

/** How long a settling wait goes with nothing the page draws loading before
 * it ends: room for the script a response ran to ask for what comes next. */
export let QUIET = 200

/** The most a settling wait goes on while a request for the page's data is
 * still out: past it the page is captured as it is, and the answer says so. */
export let DATA = 5_000

/** The most a visit waits for a page that is still out of sight to show,
 * before it takes its picture: past the three seconds an app page may hold its
 * first paint (@yaks/serving/hold). */
export let REVEAL = 3_500
/** How often it asks whether the page shows yet. */
export let REVEAL_POLL = 50
