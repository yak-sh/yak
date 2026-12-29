// All hosted pages share the kit's date face and delegated tooltips.
import { tips } from '@yaks/ui/parts'
import { said, tip } from '@yaks/ui/relative'

// The tip each time was last given here: a time keeps it until the server
// draws it again, so a page saying its durations every second formats each
// moment once.
let zoned = new WeakMap<Element, string>()

/** Say server-drawn times again in the reader's clock and timezone: ages,
 * durations and exact moments in words, and every tooltip, which a time inside a menu's trigger
 * lends the trigger. A written day stays the day it was drawn as. The words
 * of a time in a drawing that says the moment it was drawn about
 * (`data-drawn-at`, @yaks/ux Conversation) are its own: the page hydrates
 * over it reading that moment, and words said here first would differ from
 * what it draws. */
export let dates = (doc: Document, now: number = Date.now()): void => {
  for (let time of doc.querySelectorAll<HTMLElement>('time.Time')) {
    let at = time.getAttribute('datetime') ?? ''
    let face = {
      now,
      exact: time.hasAttribute('data-exact'),
      lasting: time.hasAttribute('data-lasting'),
      short: time.hasAttribute('data-short'),
      timeZone: time.dataset.zone,
    }
    let own = !!time.closest('[data-drawn-at]')
    if (
      !own &&
      (face.exact || face.lasting || time.hasAttribute('data-relative'))
    ) {
      let words = said(at, face)
      if (time.textContent != words) time.textContent = words
    }
    if (!time.dataset.tip || zoned.get(time) != time.dataset.tip) {
      time.dataset.tip = tip(at, face)
      zoned.set(time, time.dataset.tip)
    }
    let trigger = time.closest<HTMLElement>('[data-menu-trigger]')
    if (trigger && trigger.dataset.tip != time.dataset.tip) {
      trigger.dataset.tip = time.dataset.tip
    }
  }
  tips(doc)
}
