/** Scrolling and highlighting shared by deep links and floating notes. @module */
import { type Clock, system } from '@yaks/fp'

export let mark = 'data-yak-highlight'

/** Center and mark an element until the caller clears it. */
export let highlightTarget = (target: Element): () => void => {
  target.setAttribute(mark, '')
  target.scrollIntoView?.({
    block: 'center',
    inline: 'nearest',
    behavior: 'instant',
  })
  return () => target.removeAttribute(mark)
}

/** Center a destination and mark it briefly. Cancel on leaving the view. */
export let flash = (target: Element, clock: Clock = system): () => void => {
  let clear = highlightTarget(target)
  let cancel = clock.after(1800, clear)
  return () => {
    cancel()
    clear()
  }
}
