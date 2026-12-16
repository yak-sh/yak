/** The highlight and its floating note in a rendered document. @module */
import css from './Highlight.css' with { type: 'text' }
import { place } from './placement.ts'

export let mark = 'data-yak-highlight'

/** Outline a target and keep its note beside it until dismissed. */
export let paint = (target: Element, note?: string): () => void => {
  let doc = target.ownerDocument
  // The page may wear only a subset of the kit, or none of it.
  if (!doc.getElementById('yak-highlight-sheet')) {
    let sheet = doc.createElement('style')
    sheet.id = 'yak-highlight-sheet'
    sheet.textContent = css
    doc.head.append(sheet)
  }
  target.setAttribute(mark, '')
  target.scrollIntoView?.({
    block: 'center',
    inline: 'nearest',
    behavior: 'instant',
  })
  let clear = () => target.removeAttribute(mark)
  if (!note) return clear
  let win = doc.defaultView!
  let tip = doc.createElement('div')
  tip.className = 'Surface_Raised Highlight'
  tip.setAttribute('popover', 'manual')
  tip.setAttribute('role', 'status')
  let layer = target.closest('dialog[open], [popover]') ?? doc.body
  layer.append(tip)
  tip.showPopover?.()
  tip.textContent = note
  let move = () =>
    place(tip, target.getBoundingClientRect(), 'above', 'center', 14)
  move()
  win.addEventListener('resize', move)
  doc.addEventListener('scroll', move, true)
  doc.addEventListener('transitionend', move)
  return () => {
    clear()
    tip.remove()
    win.removeEventListener('resize', move)
    doc.removeEventListener('scroll', move, true)
    doc.removeEventListener('transitionend', move)
  }
}
