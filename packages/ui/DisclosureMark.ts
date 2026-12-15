/** A disclosure points right when closed and down when open. A summary
 * follows its own details element, and a button follows aria-expanded.
 * The browser draws the chevron in derived.css for every skin.
 * @module
 */
import { createElement as h } from 'react'
import { el, type Part } from './el.ts'

/** A button or the summary of a native disclosure. */
export let DisclosureMark = Object.assign(el('button', 'DisclosureMark'), {
  Summary: el('summary', 'DisclosureMark'),
})

/** A toggle also accepts the kit's open variant. When the mark alone is
 * the button, give native and terminal hosts a text glyph. */
export let toggle = (part: Part): Part => ({ children, ...props }) => {
  let expanded = props['aria-expanded'] ?? [props.mod].flat().includes('open')
  return h(
    part,
    { as: DisclosureMark, ...props, 'aria-expanded': expanded },
    children ?? h(
      'span',
      { className: 'DisclosureMark_Glyph', 'aria-hidden': true },
      String(expanded) == 'true' ? '▾' : '▸',
    ),
  )
}
