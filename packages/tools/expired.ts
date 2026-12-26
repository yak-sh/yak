// What stands in for a tool's output once it was deleted for its age: the
// `expired` mark says when, by what limit and how much there was, and every
// reader of the output says so in these words.
import type { Bundle, Comp } from '@yaks/graph'

/** The words read in place of output that was deleted, or undefined for a row
 * whose output was not. */
/// expiredNote({ entity: { eid: 'r' }, expired: { days: 30, size: 12 } }) -> '[This output was deleted after 30 days. It was 12 characters long.]'
/// expiredNote({ entity: { eid: 'r' } }) -> undefined
export let expiredNote = (b: Bundle): string | undefined => {
  let gone = b.expired as Comp | null | undefined
  if (!gone) return
  let days = gone.days == null ? '' : ` after ${gone.days} days`
  let size = gone.size == null ? '' : ` It was ${gone.size} characters long.`
  return `[This output was deleted${days}.${size}]`
}
