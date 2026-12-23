// Whether a rendered page fits its window's width, and its text its boxes. A
// page wider than its window scrolls sideways on a phone, and text that spills
// past a card's or a button's edge is easy to miss in a screenshot, so a
// preview says both in words beside the accessibility report. A diagnostic,
// never a deploy restriction.

/** A page's width against its window's; the outermost elements reaching past
 * the window's right edge, each named as CSS would select it with how far
 * right it reaches; and the boxes their own text spills out of, each named
 * with its first words and how far the text reaches past which edge. */
export type Fit = {
  page: number
  window: number
  past: string[]
  /** Absent from a renderer deployed before it measured this. */
  spilled?: string[]
}

/**
 * The script a render runs in the page to measure its {@link Fit}: a function
 * of the document and the window. An element whose own box scrolls or clips
 * (`overflow-x` other than visible) holds what reaches past it, so the walk
 * does not go inside one; an element past the edge is listed and its children
 * are not. A box is an element that draws one (a button, a border, a
 * background or a shadow), and its text is what flows inside it: not what it
 * clips or scrolls, nor what is positioned or transformed out of it. A line of
 * text has an eighth of its height to spare above and below, where a tight
 * line-height leaves only the font's own leading past the box. Written as the script it runs, since a bundler's
 * helpers would not come along with a function's own text.
 *
 * ```ts
 * import { equal } from '@yaks/testing'
 * import { FIT } from '@yaks/platform/preview-fit'
 * type Box = { left: number; top: number; right: number; bottom: number }
 * let at = (left: number, top: number, right: number, bottom: number) =>
 *   ({ left, top, right, bottom, width: right - left, height: bottom - top })
 * let text = (words: string, ...lines: Box[]) =>
 *   ({ nodeType: 3, textContent: words, lines })
 * let el = (
 *   cls: string,
 *   box: Box,
 *   childNodes: { nodeType: number; textContent: string }[] = [],
 *   tagName = 'DIV',
 * ): any => ({
 *   nodeType: 1, tagName, id: '', classList: [cls], childNodes,
 *   children: childNodes.filter((n) => n.nodeType == 1),
 *   textContent: childNodes.map((n) => n.textContent).join(' '),
 *   getBoundingClientRect: () => box,
 * })
 * let style = {
 *   display: 'block', overflowX: 'visible', overflowY: 'visible',
 *   position: 'static', transform: 'none', backgroundColor: 'rgba(0, 0, 0, 0)',
 *   backgroundImage: 'none', boxShadow: 'none',
 * }
 * let picked: any
 * let doc = (scrollWidth: number, ...children: object[]) => ({
 *   documentElement: { scrollWidth },
 *   body: el('page', at(0, 0, 390, 800), children as any),
 *   createRange: () => ({
 *     selectNodeContents: (node: any) => picked = node,
 *     getClientRects: () => picked.lines,
 *   }),
 * })
 * let view = { innerWidth: 390, getComputedStyle: () => style }
 * let fit = (page: ReturnType<typeof doc>) => (0, eval)(FIT)(page, view)
 *
 * let wide = el('today', at(0, 0, 470, 40), [el('inner', at(0, 0, 470, 40))])
 * equal(fit(doc(470, wide, el('ok', at(0, 50, 380, 90)))).past, ['div.today (470 px)'])
 * equal(fit(doc(390, wide)).past, [])
 *
 * // three lines of words in a button one control tall
 * let card = el('Map', at(10, 100, 200, 144), [
 *   el('name', at(20, 80, 190, 100), [text('Meadow Pass', at(20, 80, 120, 100))]),
 *   el('note', at(20, 140, 190, 164), [text('A gentle start', at(20, 140, 130, 164))]),
 * ], 'BUTTON')
 * equal(fit(doc(390, card)).spilled, [
 *   'button.Map "Meadow Pass A gentle start" (20 px past its top)',
 * ])
 * // a tight line's leading is not a spill
 * let tight = el('Tag', at(0, 0, 80, 20), [text('New', at(4, -3, 40, 23))], 'BUTTON')
 * equal(fit(doc(390, tight)).spilled, [])
 * ```
 */
export let FIT = `((doc, view) => {
  let width = view.innerWidth
  let page = doc.documentElement.scrollWidth
  let past = []
  let name = (el) => el.tagName.toLowerCase() +
    (el.id ? '#' + el.id : el.classList.length ? '.' + el.classList[0] : '')
  let walk = (el) => {
    if (past.length >= 5) return
    let box = el.getBoundingClientRect()
    if (box.width > 0 && box.right > width + 1) {
      past.push(name(el) + ' (' + Math.round(box.right) + ' px)')
      return
    }
    if (view.getComputedStyle(el).overflowX != 'visible') return
    for (let i = 0; i < el.children.length; i++) walk(el.children[i])
  }
  if (page > width && doc.body) {
    for (let i = 0; i < doc.body.children.length; i++) walk(doc.body.children[i])
  }
  let spilled = []
  let range = doc.createRange()
  let solid = (color) => !!color && color != 'transparent' &&
    !(color.startsWith('rgba(') && color.endsWith(', 0)')) && !color.endsWith('/ 0)')
  let drawn = (el, style) => el.tagName == 'BUTTON' ||
    solid(style.backgroundColor) || style.backgroundImage != 'none' ||
    style.boxShadow != 'none' || ['Top', 'Right', 'Bottom', 'Left'].some((side) =>
      parseFloat(style['border' + side + 'Width']) > 0 &&
      solid(style['border' + side + 'Color']))
  // The furthest a box's lines reach past one of its edges.
  let worst = (box, lines) => {
    let most
    for (let line of lines) {
      let lead = Math.max(2, line.height / 8)
      for (let [edge, by, spare] of [
        ['top', box.top - line.top, lead],
        ['bottom', line.bottom - box.bottom, lead],
        ['left', box.left - line.left, 2],
        ['right', line.right - box.right, 2],
      ]) {
        if (by > spare && !(most && most.by >= by)) most = { edge, by }
      }
    }
    return most
  }
  // The lines of text flowing in an element that no box inside it has
  // already answered for.
  let read = (el) => {
    let style = view.getComputedStyle(el)
    if (style.display == 'none' || style.opacity == '0') return []
    if (style.display != 'contents' && el.checkVisibility?.() === false) return []
    let lines = []
    for (let node of el.childNodes) {
      if (node.nodeType == 1) { for (let line of read(node)) lines.push(line) }
      else if (node.nodeType == 3 && style.visibility != 'hidden' && node.textContent.trim()) {
        range.selectNodeContents(node)
        for (let line of range.getClientRects()) lines.push(line)
      }
    }
    if (style.overflowX != 'visible' || style.overflowY != 'visible') return []
    if (lines.length && drawn(el, style)) {
      let box = el.getBoundingClientRect()
      let most = box.width > 0 && box.height > 0 && worst(box, lines)
      if (most) {
        let words = el.textContent.replace(/\\s+/g, ' ').trim().slice(0, 40)
        if (spilled.length < 5) {
          spilled.push(name(el) + ' ' + JSON.stringify(words) + ' (' +
            Math.round(most.by) + ' px past its ' + most.edge + ')')
        }
        return []
      }
    }
    return style.position == 'absolute' || style.position == 'fixed' ||
        style.transform != 'none'
      ? []
      : lines
  }
  if (doc.body) { for (let el of doc.body.children) read(el) }
  return { page, window: width, past, spilled }
})`

/**
 * What a preview says of how its page fits: a line for its width, and one more
 * when text spills out of a box.
 *
 * ```ts
 * import { equal } from '@yaks/testing'
 * import { fitted } from '@yaks/platform/preview-fit'
 * let fits = { page: 390, window: 390, past: [], spilled: [] }
 * equal(fitted(fits), 'Layout: the page fits the 390 px window.')
 * equal(
 *   fitted({ ...fits, page: 470, past: ['div.today (470 px)'] }),
 *   'Layout: the page is 470 px wide in a 390 px window, so it scrolls sideways. Past the right edge: div.today (470 px).',
 * )
 * equal(
 *   fitted({ ...fits, spilled: ['button.Map "Meadow Pass" (20 px past its top)'] }),
 *   'Layout: the page fits the 390 px window.\nText spills out of its box: button.Map "Meadow Pass" (20 px past its top).',
 * )
 * ```
 */
export let fitted = ({ page, window, past, spilled = [] }: Fit): string =>
  (page <= window
    ? `Layout: the page fits the ${window} px window.`
    : `Layout: the page is ${page} px wide in a ${window} px window, so it scrolls sideways.` +
      (past.length ? ` Past the right edge: ${past.join(', ')}.` : '')) +
  (spilled.length ? `\nText spills out of its box: ${spilled.join(', ')}.` : '')
