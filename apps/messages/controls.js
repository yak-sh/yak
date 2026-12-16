import { drawButton, drawField, drawFormParts } from '@yaks/ui/parts'
import { html } from './html.js'

// Share the kit's direct-render parts with the app's existing HTML renderer.
// Only the kit supplies tag and attribute names; html escapes all values.
let draw = (tag, props, ...children) => {
  let attrs = Object.entries(props).map(([name, value]) => {
    if (value == null || value === false) return ''
    if (value === true) {
      return html`
        ${name}
      `
    }
    return html`
      ${name}="${value}"
    `
  })
  return tag == 'input'
    ? html`<${tag}${attrs}>`
    : html`<${tag}${attrs}>${children}</${tag}>`
}
export let button = (props, ...children) => drawButton(draw, props, ...children)
export let field = (props) => drawField(draw, props)
export let form = drawFormParts(draw)
