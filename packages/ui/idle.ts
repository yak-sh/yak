/**
 * Run something once the tab has nothing else to do: what a view standing
 * hidden draws ahead of being shown, so a press shows it drawn and still.
 * Where the browser has no idle callback (Safari), it runs a moment after.
 *
 * ```ts
 * import { type Later, whenIdle } from '@yaks/ui/idle'
 * import { equal } from '@yaks/testing'
 *
 * let later: Later = whenIdle
 * equal(typeof later, 'function')
 * ```
 */

/** Runs `run` when the tab is next idle, or a moment from now where the
 * browser has no idle callback. */
export type Later = (run: () => void) => void

/** Run `run` when the tab is next idle, within two seconds. */
export let whenIdle: Later = (run) =>
  globalThis.requestIdleCallback
    ? void globalThis.requestIdleCallback(run, { timeout: 2000 })
    : void setTimeout(run, 500)
