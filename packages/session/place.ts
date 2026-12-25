// A child's place under the concurrency bound, read off its components. A leaf,
// so admission and RAM's computed status share it.

import type { Bundle, Comp } from '@yaks/graph'

let dispatch = (b: Bundle | undefined) => b?.dispatch as Comp | undefined

/** During expansion the old server's value wins. After conversion only marks
 * remain; no dispatch means no place, not a queued root. */
export let dispatchStatus = (b: Bundle | undefined): unknown => {
  let d = dispatch(b)
  if (!d) return null
  return d.state ??
    (b?.waiting ? 'waiting' : b?.admitted ? 'active' : 'queued')
}
