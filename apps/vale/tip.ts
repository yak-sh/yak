// The cards: a thing with more to show than words (a piece of gear, beside
// what is worn) has a card, which whoever drew it draws in the tip in place of
// them as the tip shows. It is asked for then, so a sheet of many things draws
// none until one is looked at. The tips themselves are the kit's (@yaks/ui
// `tips`), told how the glass behaves in ui/theme.css.
import { type ComponentChild, render } from 'preact'

/** Draw the cards of the things in `box`: as a tip is about to show over one,
 * `card` gives what it shows in place of its words, or nothing to keep them. A
 * screen reader still hears the words. */
export let cards = (
  box: HTMLElement,
  card: (e: Element) => ComponentChild | undefined,
) => {
  let holder = box.ownerDocument.createElement('div')
  holder.className = 'Tip_Cards'
  box.addEventListener('tipcard', (ev) => {
    let { target, detail } = ev as CustomEvent<{ card?: Node }>
    let drawn = card(target as Element)
    if (drawn == null || drawn === false) return
    render(drawn, holder)
    detail.card = holder
  })
}
