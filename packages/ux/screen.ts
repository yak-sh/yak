/** Read what the current render shows, without keeping a second page model.
 * @module */
import { contentsHidden, withinHiddenContents } from '@yaks/ui/container'

let fields = 'input, textarea, select'
let secret = '[contenteditable], [data-private], [data-sensitive]'
let outside = 'iframe, yaks-corner, yaks-sidecar, .Sidecar, yaks-operator-chat'

/** Never include what someone typed or what an app marks as private. */
export let PRIVATE: string = fields + ', ' + secret

/** Subtrees excluded from both the screen description and its picture. */
export let OMIT: string = PRIVATE + ', ' + outside

/** The words and data displayed directly here, and the parts inside. */
export type ScreenPart = {
  role: string
  ref?: string
  eid?: string
  label?: string
  purpose?: string
  offscreen?: boolean
  data?: unknown
  text?: string
  children?: ScreenPart[]
}

let skip = secret + ', ' + outside +
  ', script, style, template, noscript, [hidden], input[type=hidden], dialog:not([open])'
let address = '[data-screen], [data-eid], [id]'
let heading = 'h1,h2,h3,h4,h5,h6,[role=heading]'
let regions =
  'main,nav,aside,article,section,dialog,[role=region],.Shell_Main,.Card'
let controls = 'a[href],button,summary,[role=button],[role=link],[role=tab]'
let parts = [address, regions, controls, fields, heading, 'img[alt]'].join(',')

let words = (s: string) => s.replace(/\s+/g, ' ').trim()
let attr = (el: Element, key: string) => el.getAttribute(key) || undefined
let key = (el: Element) =>
  attr(el, 'data-screen') || attr(el, 'data-eid') || el.id

let closed = (el?: Element | null) =>
  el?.localName == 'details' && !el.hasAttribute('open')

let hidden = (el: Element) => {
  if (el.matches(skip) || contentsHidden(el)) return true
  if (closed(el.parentElement) && el.localName != 'summary') return true
  let style = el.ownerDocument.defaultView?.getComputedStyle?.(el) ??
    (el as HTMLElement).style
  return style?.display == 'none' || style?.visibility == 'hidden' ||
    style?.contentVisibility == 'hidden'
}

let shown = (el: Element) => {
  for (let at: Element | null = el; at; at = at.parentElement) {
    if (hidden(at)) return false
  }
  return true
}

let offscreen = (el: Element) => {
  let win = el.ownerDocument.defaultView
  if (!win?.innerHeight || !win.innerWidth) return false
  let box = el.getBoundingClientRect()
  return box.top >= win.innerHeight || box.bottom <= 0 ||
    box.left >= win.innerWidth || box.right <= 0
}

// Never take textContent from a parent of private or hidden content.
let textOf = (el: Element, part?: (child: Element) => void): string => {
  if (el.matches(fields)) return ''
  let text: string[] = []
  for (let child of el.childNodes) {
    if (child.nodeType == 3 && !closed(el)) text.push(child.nodeValue ?? '')
    if (child.nodeType != 1) continue
    let inner = child as Element
    if (hidden(inner)) continue
    if (part && inner.matches(parts)) part(inner)
    else text.push(textOf(inner, part))
  }
  return words(text.join(' '))
}

/** Visible words only, including when a selection crosses a private subtree. */
export let visibleText = (el: Element): string =>
  shown(el) && !el.closest(fields) ? textOf(el) : ''

let labelOf = (el: Element) => {
  let label = (el as HTMLInputElement).labels?.[0]
  let named = attr(el, 'aria-labelledby')?.split(/\s+/).map((id) => {
    let at = el.ownerDocument.getElementById(id)
    return at && visibleText(at)
  }).join(' ').trim()
  return attr(el, 'data-screen-label') || named || attr(el, 'aria-label') ||
    label && visibleText(label) || attr(el, 'alt') ||
    attr(el, 'title') || attr(el, 'placeholder')
}

/** A short outline for a message. Give renderer-named regions precedence
 * over headings in the page contents, regardless of document order. */
export let screenSummary = (doc: Document): string => {
  let names = new Map<string, string>()
  let size = 0
  for (
    let selector of ['[data-screen]:not([data-eid])', 'h1,h2,h3,[role=heading]']
  ) {
    for (let el of doc.querySelectorAll(selector)) {
      if (!shown(el) || el.closest(fields)) continue
      if (!el.hasAttribute('data-screen') && offscreen(el)) continue
      let name = words(labelOf(el) || attr(el, 'data-screen') || textOf(el))
        .slice(0, 64)
      if (!name || names.has(name)) continue
      let ref = attr(el, 'data-screen')
      let entry = ref && ref.length <= 64 ? `${name} [ref=${ref}]` : name
      if (size + entry.length > 240) return [...names.values()].join(' · ')
      names.set(name, entry)
      size += entry.length + 3
    }
  }
  return [...names.values()].join(' · ')
}

let roleOf = (el: Element) =>
  attr(el, 'role') ||
  (el.matches('.Shell_Aside')
    ? 'right sidebar'
    : el.matches('.Shell_Side')
    ? 'left sidebar'
    : el.matches('.Shell_Main')
    ? 'main'
    : el.matches('.Card')
    ? 'section'
    : el.matches(heading)
    ? 'heading'
    : el.matches('a[href]')
    ? 'link'
    : el.localName)

let dataOf = (el: Element) => {
  let data = attr(el, 'data-screen-data')
  if (!data) return
  try {
    return JSON.parse(data)
  } catch {
    // A page can use arbitrary text in a data attribute.
    return data
  }
}

let describe = (doc: Document) => {
  type Item = { el: Element; part: ScreenPart }
  let items = new Map<string, Item>()
  let labels = new Map<string, Item | null>()
  let describePart = (el: Element, scope = ''): ScreenPart => {
    let part: ScreenPart = { role: roleOf(el) }
    if (offscreen(el)) part.offscreen = true
    let ref = key(el)
    let eid = attr(el, 'data-eid')
    if (ref) part.ref = ref
    if (eid) part.eid = eid
    for (let name of [ref, eid, el.id]) {
      if (name && !items.has(name)) items.set(name, { el, part })
    }
    let purpose = attr(el, 'data-screen-purpose')
    if (purpose) part.purpose = purpose
    let field = el.matches(fields)
    let data = field ? undefined : dataOf(el)
    if (data !== undefined) part.data = data
    let children: ScreenPart[] = []
    let body = textOf(
      el,
      (child) => children.push(describePart(child, ref || scope)),
    )
    let label = labelOf(el) ||
      (el.matches(heading + ',' + controls)
        ? body
        : children.find((c) => c.role == 'heading')?.label)
    if (label) part.label = label
    if (body && body != label) part.text = body
    if (children.length) part.children = children
    // A plain control can be addressed by its name when unambiguous.
    if (!ref && label && label.length <= 80) {
      let name = [scope, part.role, label].filter(Boolean).join(':')
      labels.set(name, labels.has(name) ? null : { el, part })
    }
    return part
  }
  let root = describePart(doc.body)
  for (let [name, item] of labels) {
    if (!item || items.has(name)) continue
    item.part.ref = name
    items.set(name, item)
  }
  return { root, items }
}

/** Read all displayed regions, entities and controls, or one by reference. */
export let readScreen = (doc: Document, ref?: string): ScreenPart | null => {
  if (!doc.body || !shown(doc.body)) return null
  let { root, items } = describe(doc)
  return ref ? items.get(ref)?.part ?? null : root
}

/** Resolve the same reference for pointing. A folded target can be revealed
 * even before it appears in the outline. Never interpret a ref as a selector. */
export let screenTarget = (doc: Document, ref: string): Element | null => {
  if (!ref || !doc.body || doc.body.closest(skip)) return null
  let folded: Element | null = null
  for (let el of doc.body.querySelectorAll(address)) {
    if (key(el) != ref && el.id != ref && attr(el, 'data-eid') != ref) continue
    if (
      el.closest(skip) || el.parentElement?.closest(fields) ||
      withinHiddenContents(el)
    ) continue
    if (shown(el)) return el
    folded ??= el
  }
  return folded ??
    (ref.includes(':') ? describe(doc).items.get(ref)?.el ?? null : null)
}
