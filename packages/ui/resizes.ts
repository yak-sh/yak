/** Size changes heard a frame later. @module */

type Frames = Pick<
  typeof globalThis,
  'ResizeObserver' | 'requestAnimationFrame' | 'cancelAnimationFrame'
>

/** What {@link resizes} answers: a ResizeObserver's `observe` and
 * `disconnect`. */
export type Resizes = {
  observe: (el: Element) => void
  disconnect: () => void
}

/** Run `run` in the next frame whenever an observed box resizes; several
 * changes in a frame run it once. It runs in the frame, never inside the
 * observer's callback: a `run` that resizes an observed box there (placing
 * a popover sets the room it may fill) leaves notifications undelivered, and
 * the browser raises "ResizeObserver loop completed with undelivered
 * notifications". */
export let resizes = (win: Frames, run: () => void): Resizes => {
  let pending: number | null = null
  let sizes = new win.ResizeObserver(() => {
    pending ??= win.requestAnimationFrame(() => {
      pending = null
      run()
    })
  })
  return {
    observe: (el) => sizes.observe(el),
    disconnect: () => {
      sizes.disconnect()
      if (pending != null) win.cancelAnimationFrame(pending)
      pending = null
    },
  }
}
