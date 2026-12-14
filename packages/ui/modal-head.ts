// @ts-types="./lucide.d.ts"
import X from 'lucide/dist/esm/icons/x.mjs'

export let closeIcon = X
export let closeLabel = { 'aria-label': 'Close', 'data-tip': 'Close' }
export let headStyle = {
  display: 'grid',
  gridTemplateColumns: 'minmax(0, 1fr) auto',
  alignItems: 'start',
  gap: '.5rem',
}
export let titleStyle = {
  minWidth: '0',
  marginBlock: '0',
  whiteSpace: 'normal',
  overflowWrap: 'anywhere',
}
export let closeStyle = {
  display: 'inline-grid',
  placeItems: 'center',
  boxSizing: 'border-box',
  width: '44px',
  height: '44px',
  minWidth: '44px',
  minHeight: '44px',
  padding: '0',
}
/** An icon button's glyph: the kit's small words' height and a little more,
 * whatever size the words around the button are drawn at. IconButton.css
 * draws its glyph at this size too. */
export let glyphSize = 'calc(1.1 * var(--small, 1em))'
export let iconStyle = {
  width: glyphSize,
  height: glyphSize,
  fill: 'none',
  stroke: 'currentColor',
  strokeWidth: '2',
  strokeLinecap: 'round',
  strokeLinejoin: 'round',
}

/** Wrap a heading in the shared dialog header on a page drawn without React. */
export let modalHead = (
  title: HTMLElement,
  close: () => void,
): HTMLElement => {
  let doc = title.ownerDocument
  let header = doc.createElement('header')
  header.className = 'Modal_Head'
  Object.assign(header.style, headStyle)
  title.classList.add('Modal_Title')
  Object.assign(title.style, titleStyle)

  let button = doc.createElement('button')
  button.className = 'Button Button-quiet Modal_Close Modal_Close-quiet'
  button.type = 'button'
  for (let [name, value] of Object.entries(closeLabel)) {
    button.setAttribute(name, value)
  }
  Object.assign(button.style, closeStyle)
  button.addEventListener('click', close)

  let svg = (tag: string) =>
    doc.createElementNS('http://www.w3.org/2000/svg', tag)
  let icon = svg('svg')
  icon.setAttribute('viewBox', '0 0 24 24')
  icon.setAttribute('aria-hidden', 'true')
  Object.assign(icon.style, iconStyle)
  for (let [tag, attrs] of closeIcon) {
    let node = svg(tag)
    for (let [key, value] of Object.entries(attrs)) {
      node.setAttribute(key, String(value))
    }
    icon.appendChild(node)
  }
  button.appendChild(icon)
  title.replaceWith(header)
  header.appendChild(title)
  header.appendChild(button)
  return header
}
