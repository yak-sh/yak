import * as system from '@yaks/process/system'
import { visualLines } from './visual.ts'
import { scrollbar } from './scrollbar.ts'
/**
 * The ANSI backend: a tree of fake-DOM nodes becomes lines, and lines become
 * bytes on a terminal.
 *
 * The seam. A `Backend` is `{size, start, draw, reset, stop}` — five calls,
 * the whole contract `run()` knows. `draw(root)` is handed the rendered tree
 * and returns `{written, metrics}`: how many screen lines it actually wrote
 * (diagnostics, and what the snappiness test asserts on) and what it measured
 * while laying out (`{total, height}` per `id`, which is how a scroll region
 * learns how much content it has). Swapping this file for another renderer —
 * OpenTUI's renderable tree, say — means implementing those five, not touching
 * the widgets.
 *
 * Layout is structural attributes, because only the painter knows how wide
 * and tall the terminal is: `row` lays element children side by side
 * (`width` fixed, `grow` takes the rest), `col` stacks them (`grow` takes the
 * leftover rows), `height` fixes a box, and `scroll` windows a box's content
 * from that offset. A class's style in the sheet can say `row`, `col`,
 * `width`, `grow`, `wrap` and `border` as well, and `grid`, which gives every
 * row under it the same columns (./grid.ts); `ellipsis` and `align` say how
 * an element sits in the width it is cut or padded to, as CSS's
 * `text-overflow` and `text-align` do. Everything else flows: block elements
 * stack as lines, inline elements run into them, class names look up the
 * sheet. A form field paints what a browser shows of it: a text field
 * (`input`, `textarea`) its `value`, or its `placeholder` while empty, with a
 * painted cursor at `data-caret`; a checkbox or a radio its mark; a `select`
 * its chosen option.
 *
 * The boundary. Every text node and every href loses the C0/DEL/C1 class
 * before anything is painted (`@yaks/text`'s `safe`, with `\n` kept because a
 * newline inside a text node means a line break here). Every escape the
 * terminal sees is emitted by `ansi()` or by `draw()` — never by content.
 *
 * @module
 */

import { safe as strip, safeHref } from '@yaks/text'
import { doc, TElement, type TNode, touch, TText } from '@yaks/dom'
import { table } from './table.ts'
import { type Track, tracks } from './grid.ts'
import { graphics } from './graphics.ts'
import { contentsHidden } from '@yaks/ui/container'
import type { Sheet, Style } from '@yaks/ui/sheet'
import { base, compose } from './theme.ts'
import type { ImageSource } from './Image.ts'

/** A run of text under one style. */
export type Seg = {
  /** Layout decoration, excluded from text selection copies. */
  decorative?: boolean
  /** This segment ends a visual wrap, not a source line break. */
  softBreak?: boolean
  text: string
  style: Style
  owner?: TElement
  image?: {
    source: ImageSource
    row: number
    rows: number
    width: number
  }
}

/** A virtual list's window: the lines it shows at a width and height. */
export type Viewport = (
  width: number,
  height: number,
  style: Style,
  sheet: Sheet,
) => Line[]

// What an element paints in place of its children, kept here by the element
// rather than on it: the DOM is every painter's, and these are the
// terminal's.
/** The image an element (`Image`) paints. */
export let images: WeakMap<TElement, ImageSource> = new WeakMap()
/** The window a virtual list's element paints. */
export let viewports: WeakMap<TElement, Viewport> = new WeakMap()
/** One screen line, as styled runs. */
export type Line = Seg[]
/** What a scroll region measured on the last paint, per element id: its
 * content lines, the rows it shows, its width, and the first line of the
 * element inside it marked `reveal`, where one is. */
export type Metrics = Record<
  string,
  { total: number; height: number; width: number; reveal?: number }
>

/** The five calls `run()` makes of whatever draws the screen. */
export type Backend = {
  /** Receive an APC/DCS terminal protocol response, never keyboard text. */
  control?: (body: string) => void
  /** The terminal's size, in cells. */
  size: () => { columns: number; rows: number }
  /** Take the screen (alt screen, raw mode's escapes, hidden cursor). */
  start: () => void
  /** Paint the tree; report lines written and what was measured. */
  draw: (
    root: TElement,
  ) => {
    written: number
    metrics: Metrics
    lines?: Line[]
    /** what the sheet hid */
    hidden?: Set<TElement>
  }
  /** Forget what is on screen, so the next draw repaints every line. */
  reset: () => void
  /** Request clipboard write; terminals may deny it. */
  copy?: (text: string) => void
  /** Give the screen back exactly as it was found. */
  stop: () => void
}

// A newline inside a text node is a line break the painter honours, so the
// text host's boundary is applied per line rather than to the whole string.
let safe = (text: string) =>
  text.replaceAll('\t', '  ').split('\n').map(strip).join('\n')

// Semantic HTML emitted by shared Preact renderers. ANSI stays in this backend.
// A bare anchor wears the sheet's `Link`; one with a class is a part that
// says its own look there.
let semantic = (el: TElement, sheet: Sheet): Style => {
  let tag = el.localName
  if (tag == 'a' && !el.className) return { ...sheet.Link }
  if (tag == 'strong' || tag == 'b' || /^h[1-6]$/.test(tag) || tag == 'th') {
    return { bold: true }
  }
  if (tag == 'em' || tag == 'i') return { italic: true }
  if (tag == 'del') return { strike: true }
  if (tag == 'code' || tag == 'pre') return { ...sheet.Code }
  if (tag == 'blockquote') return { indent: 2, ...sheet.Quote }
  if (tag == 'hr') return { glyph: '────────', dim: true }
  return {}
}

// A link's href is part of its style, however it is laid out: inline, or as
// a block its sheet makes of it. An href is content too, and it is emitted
// inside an OSC 8 sequence, where a single BEL byte ends the sequence and lets
// the rest of the URL be interpreted as terminal input.
let own = (el: TElement, sheet: Sheet): Style => {
  let out = semantic(el, sheet)
  if (el.className) {
    for (let name of el.className.split(/\s+/)) {
      if (name && sheet[name]) Object.assign(out, sheet[name])
    }
  }
  // The cursor (@yaks/ux/keys) and the focus show as a browser rings them;
  // never a box focused only to hear keys (tabindex -1, a dialog).
  let focused = doc.activeElement == el && el.attr('tabindex') != '-1'
  if (focused || el.attr('data-cursor') != null) out.inverse = true
  let href = el.localName == 'a' && el.attr('href')
  if (href) out.href = safeHref(href)
  return out
}

// Inherit text style down the tree; glyph/indent/gap act only where set.
let inherit = (parent: Style, node: Style): Style => ({
  fg: node.fg ?? parent.fg,
  bg: node.bg ?? parent.bg,
  bold: node.bold ?? parent.bold,
  dim: node.dim ?? parent.dim,
  italic: node.italic ?? parent.italic,
  underline: node.underline ?? parent.underline,
  strike: node.strike ?? parent.strike,
  inverse: node.inverse ?? parent.inverse,
  href: node.href ?? parent.href,
})

let INLINE = new Set([
  'span',
  'br',
  'b',
  'i',
  'strong',
  'em',
  'del',
  'mark',
  'code',
  'a',
  'time',
  'button',
  'label',
  'input',
  'textarea',
  'select',
])

// Whether a node runs into its line: text does, and an inline tag does unless
// its sheet says `block`.
let runs = (n: TNode, sheet: Sheet) =>
  n instanceof TText ||
  (INLINE.has((n as TElement).localName) &&
    !(n as TElement).className.split(/\s+/).some((k) => sheet[k]?.block))

// `spaced` is for a tree drawn by components written for a browser, whose
// inline siblings are kept apart by CSS gaps rather than by characters: a space
// goes between two inline siblings unless one side brings its own, except
// inside an `Md_Code` run, where every character is the code's. `columns` are
// the widths a grid gives the rows under it.
type Ctx = {
  sheet: Sheet
  metrics: Metrics
  spaced?: boolean
  columns?: number[]
  /** what the sheet hid, for elements to say they don't show */
  hidden?: Set<TElement>
}

// What a closed `details` holds but its summary, which a browser does not
// show until it is opened.
let shut = (el: TElement) => {
  let up = el.parentNode as TElement | null
  return up?.localName == 'details' && !up.hasAttribute('open') &&
    el.localName != 'summary'
}

// Record hidden elements so they leave the paint and the focus order.
let shows = (el: TElement, c: Ctx, o?: Style) => {
  let hid = o?.hidden || el.hasAttribute('hidden') || shut(el) ||
    contentsHidden(el)
  if (hid) c.hidden?.add(el)
  return !hid
}

// Whether a spaced layout puts a space between what a line holds and the run
// that follows it: when neither side brings its own.
let apart = (cur: Seg[], next: Seg[]): boolean =>
  !!cur.length && !!next.length && !/\s$/.test(cur[cur.length - 1].text) &&
  !/^\s/.test(next[0].text)

let inline = (n: TNode, st: Style, c: Ctx): Seg[] => {
  if (n instanceof TText) {
    let text = safe(n.data)
    return text ? [{ text, style: st, owner: n.parentNode ?? undefined }] : []
  }
  let el = n as TElement
  let o = own(el, c.sheet)
  if (!shows(el, c, o)) return []
  if (el.localName == 'br') return [{ text: '\n', style: st, owner: el }]
  let s = inherit(st, o)
  if (o.glyph) return [{ text: o.glyph, style: s, owner: el }]
  // A picture with no pixels to paint (`Image`) is its words.
  if (el.localName == 'img') {
    let alt = el.attr('alt')
    return alt ? [{ text: safe(alt), style: s, owner: el }] : []
  }
  let typed = el.attr('data-caret') != null && el.isContentEditable
  if (el.localName == 'input' || el.localName == 'textarea' || typed) {
    return field(el, s, c)
  }
  if (el.localName == 'select') {
    return [{ text: `${chosen(el)} ▾`, style: s, owner: el }]
  }
  // A block the sheet makes of an element keeps its runs apart, as it would
  // on a line of its own, even where it is painted inline (a `dd`); so does
  // one its sheet spaces, wherever it is painted.
  let spaced = (c.spaced && o.block) || o.spaced
  let out: Seg[] = []
  for (let k of el.childNodes) {
    let segs = inline(k, s, c)
    if (spaced && apart(out, segs)) out.push({ text: ' ', style: s })
    out.push(...segs)
  }
  return out
}

// What a checkbox and a radio show, unchecked and checked.
let MARKS: Record<string, [string, string]> = {
  checkbox: ['☐', '☑'],
  radio: ['○', '◉'],
}

// A field paints what a browser shows in it: a checkbox or a radio its mark,
// a password its dots, and any other its value (text typed over in place, its
// text), its placeholder (dimmed, as the text entry's hint is) while empty,
// and a painted cursor where `data-caret` puts the caret, since a terminal has
// no focus to show it by.
let field = (el: TElement, s: Style, c: Ctx): Seg[] => {
  let type = el.attr('type') ?? 'text'
  let seg = (text: string, style: Style): Seg[] =>
    text ? [{ text, style, owner: el }] : []
  let mark = MARKS[type]
  if (mark) return seg(mark[el.attr('checked') == null ? 0 : 1], s)
  if (!shows(el, c, { hidden: type == 'hidden' })) return []
  let value = safe(
    el.isContentEditable ? el.textContent : el.attr('value') ?? '',
  )
  if (type == 'password' || el.hasAttribute('data-sensitive')) {
    value = value.replace(/[^\n]/g, '•')
  }
  let hint = value ? [] : seg(
    safe(el.attr('placeholder') ?? ''),
    inherit(s, c.sheet.Entry_Hint ?? base.Entry_Hint),
  )
  let at = num(el, 'data-caret')
  if (at == null) return value ? seg(value, s) : hint
  at = Math.min(Math.max(0, at), value.length)
  // At the end of the value, or of one of its lines, the cursor is a cell of
  // its own.
  let under = value[at] && value[at] != '\n' ? value[at] : ''
  return [
    ...seg(value.slice(0, at), s),
    ...seg(under || ' ', inherit(s, c.sheet.Cursor ?? base.Cursor)),
    ...seg(value.slice(at + under.length), s),
    ...hint,
  ]
}

// A node's text, sanitized by the same function — a text node's data is never
// painted raw, whichever branch reaches it.
let text = (n: TNode): string =>
  n instanceof TText
    ? safe(n.data)
    : (n as TElement).childNodes.map(text).join('')

// A select's chosen option, as it shows closed: the one its value names, or
// the one marked selected, or the first.
let chosen = (el: TElement): string => {
  let options = kids(el).flatMap((k) =>
    k.localName == 'optgroup' ? kids(k) : [k]
  ).filter((k) => k.localName == 'option')
  let value = el.attr('value')
  let pick = options.find((o) => (o.attr('value') ?? text(o)) == value) ??
    options.find((o) => o.attr('selected') != null) ?? options[0]
  return pick ? text(pick) : ''
}

let kids = (el: TElement) =>
  el.childNodes.filter((n) => !(n instanceof TText)) as TElement[]

let visible = (el: TElement, c: Ctx) =>
  kids(el).filter((k) => shows(k, c, own(k, c.sheet)))

let num = (el: TElement, k: string) => {
  let v = el.attr(k)
  return v == null || v === '' ? null : +v
}

// How an element is boxed: by its attribute, or by its classes in the sheet,
// so a part styled for a browser and a terminal alike says its layout where
// it says its colours.
let grows = (el: TElement, sheet: Sheet) =>
  el.attr('grow') != null || !!own(el, sheet).grow
let wide = (el: TElement, sheet: Sheet) =>
  num(el, 'width') ?? own(el, sheet).width ?? null

// Block flow: text and inline children run into a line, element children stack.
// A lone element child inherits the box: a wrapper div is not a layout, so the
// screen's height reaches the `col` or `row` an app returns from its root.
let flow = (
  el: TElement,
  s: Style,
  w: number,
  h: number | null,
  c: Ctx,
  o = own(el, c.sheet),
): Line[] => {
  let lines: Line[] = []
  let cur: Seg[] = []
  let flush = () => {
    if (cur.length) lines.push(cur)
    cur = []
  }
  if (el.localName == 'tr') {
    for (let [i, cell] of visible(el, c).entries()) {
      if (i) cur.push({ text: ' | ', style: s })
      cur.push(...inline(cell, s, c))
    }
    flush()
    return lines
  }
  if (el.localName == 'hr') return [[{ text: '────────', style: s }]]
  if (el.localName == 'dl') {
    // A term and the description after it share a line, `term: description`,
    // as @yaks/text prints them.
    for (let k of visible(el, c)) {
      if (k.localName == 'dd' && cur.length) {
        cur.push({ text: ' ', style: s }, ...inline(k, s, c))
        flush()
      } else if (k.localName == 'dt') {
        flush()
        cur.push(...inline(k, s, c), { text: ':', style: s })
      } else {
        flush()
        lines.push(...lay(k, s, w, null, c))
      }
    }
    flush()
    return lines
  }
  if (el.localName == 'pre') {
    // A preformatted block keeps its newlines and the styles of what it holds
    // (a highlighter's spans), and paints its allocated width, including
    // blank rows. Keep long lines intact so the enclosing layout retains its
    // wrap policy.
    let rows: Seg[][] = [[]]
    for (let seg of el.childNodes.flatMap((k) => inline(k, s, c))) {
      seg.text.split('\n').forEach((t, i) => {
        if (i) rows.push([])
        if (t) rows.at(-1)!.push({ ...seg, text: t })
      })
    }
    for (let row of rows) {
      let used = row.reduce((n, seg) => n + seg.text.length, 0)
      let pad = ' '.repeat(Math.max(0, w - used))
      let last = row.at(-1)
      lines.push(
        last && alike(last.style, s)
          ? [...row.slice(0, -1), { ...last, text: last.text + pad }]
          : pad || !row.length
          ? [...row, { text: pad, style: s }]
          : row,
      )
    }
    return lines
  }
  let previousParagraph = false
  let spaced = (c.spaced || o.spaced) &&
    !el.className.split(/\s+/).includes('Md_Code')
  let children = el.childNodes.filter((n) =>
    !(n instanceof TElement) || shows(n, c)
  )
  let wrapper = children.length == 1 && !runs(children[0], c.sheet)
  for (let n of children) {
    // White space opening a line says nothing, as a browser collapses it: the
    // space a tree puts between two blocks for a plain-text reader is no line.
    if (n instanceof TText && !cur.length && !n.data.trim()) continue
    if (runs(n, c.sheet)) {
      let segs = inline(n, s, c)
      if (!segs.length) continue
      previousParagraph = false
      if (spaced && apart(cur, segs)) cur.push({ text: ' ', style: s })
      for (let seg of segs) {
        // Newlines inside a text node are line breaks.
        seg.text.split('\n').forEach((part, i) => {
          if (i) {
            lines.push(cur) // even empty — a blank line is content here
            cur = []
          }
          if (part) cur.push({ ...seg, text: part })
        })
      }
    } else {
      flush()
      // HTML paragraphs have a visual boundary even without literal newlines.
      // Keep it between paragraphs, not after every paragraph/list item.
      let paragraph = (n as TElement).localName == 'p'
      if (paragraph && previousParagraph) lines.push([])
      previousParagraph = paragraph
      lines.push(...lay(n as TElement, s, w, wrapper ? h : null, c))
    }
  }
  flush()
  return lines
}

// Stack element children; `grow` children share whatever rows are left.
let col = (el: TElement, s: Style, w: number, h: number | null, c: Ctx) => {
  let all = visible(el, c)
  let fixed = new Map<TElement, Line[]>()
  for (let k of all) {
    if (!grows(k, c.sheet)) fixed.set(k, lay(k, s, w, null, c))
  }
  let used = [...fixed.values()].reduce((n, l) => n + l.length, 0)
  let growers = all.filter((k) => grows(k, c.sheet))
  let left = h == null ? null : Math.max(0, h - used)
  let out: Line[] = []
  if (left != null) {
    let shares = new Map<TElement, number>()
    let fitters = growers.filter((k) => k.attr('grow-fit') != null)
    let fair = Math.floor(left / Math.max(1, growers.length))
    for (let k of fitters) {
      let natural = lay(k, s, w, null, c).length
      let share = Math.min(natural, fair)
      shares.set(k, share)
      left -= share
    }
    let expanding = growers.filter((k) => !shares.has(k))
    expanding.forEach((k, i) => {
      let share = Math.floor(left! / (expanding.length - i))
      shares.set(k, share)
      left! -= share
    })
    for (let k of growers) fixed.set(k, lay(k, s, w, shares.get(k)!, c))
  }
  for (let k of all) out.push(...(fixed.get(k) ?? lay(k, s, w, null, c)))
  return out
}

// Lay element children side by side; `width` is fixed, `grow` takes the rest.
// Under a grid, the grid's columns say how wide each is instead (`cells`).
let row = (el: TElement, s: Style, w: number, h: number | null, c: Ctx) => {
  if (c.columns) return cells(el, s, w, h, c)
  let all = visible(el, c)
  let fixed = all.map((k) => wide(k, c.sheet))
  let spare = w - fixed.reduce((n: number, v) => n + (v ?? 0), 0)
  let growers = fixed.filter((v) => v == null).length
  let taken = 0
  let widths = fixed.map((v, i) => {
    if (v != null) return v
    let last = fixed.lastIndexOf(null) == i
    let share = last ? spare - taken : Math.floor(spare / growers)
    taken += share
    return Math.max(0, share)
  })
  let cols = all.map((k, i) => lay(k, s, widths[i], h, c))
  let rows = h ?? Math.max(0, ...cols.map((l) => l.length))
  return Array.from({ length: rows }, (_, y) =>
    all.flatMap((k, i) => {
      let o = own(k, c.sheet)
      let line = clip(cols[i][y] ?? [], widths[i], o.ellipsis)
      // The last column is not padded: the screen's own erase ends the line.
      return i == all.length - 1 ? line : pad(line, widths[i], o.align)
    }))
}

// How far apart a grid's columns stand.
let GAP = 2

// How wide a grid measures a cell's content at: wider than any terminal.
let MEASURE = 1000

// The rows under a grid, through whatever holds them (a head, a body), but
// not into a row, or a grid of its own.
let rowsUnder = (el: TElement, c: Ctx): TElement[] =>
  visible(el, c).flatMap((k) =>
    k.attr('row') != null || own(k, c.sheet).row
      ? [k]
      : own(k, c.sheet).grid
      ? []
      : rowsUnder(k, c)
  )

// Lay a grid out: measure every row's cells, column by column, give each
// column its width (./grid.ts), then lay the grid's children out as they
// would be, every row under it in those columns.
let grid = (el: TElement, s: Style, w: number, h: number | null, c: Ctx) => {
  let free = { ...c, columns: undefined }
  let cols: Track[] = []
  for (let r of rowsUnder(el, c)) {
    visible(r, c).forEach((k, i) => {
      let t = cols[i] ??= { content: 0 }
      let lines = layout(k, s, MEASURE, null, free)
      t.content = Math.max(
        t.content,
        ...lines.map((l) => l.map((seg) => seg.text).join('').trimEnd().length),
      )
      t.grow ||= grows(k, c.sheet)
      t.width ??= wide(k, c.sheet)
    })
  }
  return flow(el, s, w, h, { ...c, columns: tracks(cols, w, GAP) })
}

// A row under a grid: its cells in the grid's columns, a gap apart, each cut
// to its column and set to its side of it, and the row's own colours under
// the whole line, as a subgrid row's background runs under its gaps.
let cells = (el: TElement, s: Style, w: number, h: number | null, c: Ctx) => {
  let widths = c.columns!
  let free = { ...c, columns: undefined }
  let all = visible(el, c)
  let laid = all.map((k, i) => owned(k, layout(k, s, widths[i] ?? 0, h, free)))
  let rows = h ?? Math.max(0, ...laid.map((l) => l.length))
  let gap: Seg = { text: ' '.repeat(GAP), style: s, decorative: true }
  return Array.from({ length: rows }, (_, y) =>
    pad(
      all.flatMap((k, i) => {
        let o = own(k, c.sheet)
        let n = widths[i] ?? 0
        let cell = pad(clip(laid[i][y] ?? [], n, o.ellipsis), n, o.align, s)
        return i ? [gap, ...cell] : cell
      }),
      w,
      'left',
      s,
    ))
}

// The first element under `el` marked `reveal`, and everything under it.
let mark = (el: TElement): TElement[] | undefined => {
  if (el.attr('reveal') != null) {
    let all: TElement[] = []
    let add = (n: TElement) => (all.push(n), kids(n).forEach(add))
    add(el)
    return all
  }
  for (let k of kids(el)) {
    let found = mark(k)
    if (found) return found
  }
}

// The first of a box's lines that an element marked `reveal` inside it paints,
// or -1.
let marked = (box: TElement, lines: Line[]) => {
  let own = new Set(kids(box).flatMap((k) => mark(k) ?? []))
  return own.size
    ? lines.findIndex((l) => l.some((seg) => own.has(seg.owner!)))
    : -1
}

// Window a box's content from its scroll offset, recording what it measured.
let windowed = (
  el: TElement,
  lines: Line[],
  h: number | null,
  c: Ctx,
  width: number,
) => {
  let height = h ?? lines.length
  let id = el.attr('id')
  if (id) {
    let reveal = marked(el, lines)
    c.metrics[id] = {
      total: lines.length,
      height,
      width,
      ...reveal < 0 ? {} : { reveal },
    }
  }
  let top = Math.min(
    Math.max(0, num(el, 'scroll') ?? 0),
    Math.max(0, lines.length - height),
  )
  return lines.slice(top, top + height)
}

/** The lines an element becomes, given a content width and allotted rows. */
let layout = (
  el: TElement,
  st: Style,
  w: number,
  h: number | null,
  c: Ctx,
  o = own(el, c.sheet),
): Line[] => {
  let image = images.get(el)
  if (image) {
    let rows = Math.max(1, Math.min(16, Math.floor(image.rows) || 8))
    return Array.from({ length: rows }, (_, row) => [{
      text: row == 0
        ? safe(image.alt).replaceAll('\n', ' ').slice(0, w).padEnd(w)
        : ' '.repeat(w),
      style: st,
      owner: el,
      image: { source: image, row, rows, width: w },
    }])
  }
  let selected = visualLines(el.attr('id') ?? '', w, h ?? 6)
  if (selected) return selected
  let viewport = viewports.get(el)
  if (viewport) return viewport(w, h ?? 0, st, c.sheet)
  let s = inherit(st, o)
  if (el.localName == 'svg') {
    return o.glyph ? [[{ text: o.glyph, style: s, owner: el }]] : []
  }
  let wraps = el.attr('wrap') != null || !!o.wrap
  let outer = num(el, 'height') ?? h
  // Borders consume real layout space; descendants measure the inner width.
  let border = el.attr('border') ?? o.border
  let framed = border != null && w >= 3
  let box = outer == null ? null : Math.max(0, outer - (framed ? 2 : 0))
  let bar = el.attr('scrollbar') != null && el.attr('scroll') != null &&
    w - (o.indent ?? 0) - (framed ? 2 : 0) >= 2
  let contentWidth = Math.max(
    0,
    w - (o.indent ?? 0) - (framed ? 2 : 0) - (bar ? 1 : 0),
  )
  let lines = el.matches('input,textarea,select')
    ? [inline(el, st, c)]
    : el.localName == 'table'
    ? table(
      el,
      contentWidth,
      s,
      c.sheet,
      (cell, width) => {
        let ancestors: TElement[] = []
        for (
          let node = cell.parentNode;
          node && node !== el;
          node = node.parentNode
        ) {
          ancestors.unshift(node)
        }
        let inherited = ancestors.reduce(
          (style, node) => inherit(style, own(node, c.sheet)),
          s,
        )
        return lay(cell, inherited, width, null, c)
      },
      wrap,
    )
    : o.grid
    ? grid(el, s, contentWidth, box, c)
    : el.attr('row') != null || o.row
    ? row(el, s, contentWidth, box, c)
    : el.attr('col') != null || o.col
    ? col(el, s, contentWidth, box, c)
    : flow(
      el,
      s,
      contentWidth,
      wraps || el.attr('scroll') != null ? null : box,
      c,
      o,
    )
  if (el.localName == 'summary' && lines.length) {
    // The mark a browser puts before a summary: whether it is open.
    let open = (el.parentNode as TElement | null)?.hasAttribute('open')
    lines = [
      [{ text: open ? '▾ ' : '▸ ', style: s }, ...lines[0]],
      ...lines.slice(1),
    ]
  }
  if (el.localName == 'li') {
    let marker = safe(el.attr('data-marker') ?? '• ')
    lines = lines.map((
      line,
      i,
    ) => [{ text: i ? ' '.repeat(marker.length) : marker, style: s }, ...line])
  }
  if (wraps) {
    lines = lines.flatMap((line) => wrap(line, contentWidth))
  }
  const maximum = num(el, 'max-height')
  if (maximum != null && maximum >= 0 && lines.length > maximum) {
    lines = lines.slice(0, maximum)
    const overflow = el.attr('overflow-text')
    if (overflow) lines.push([{ text: safe(overflow), style: s }])
  }
  if (el.attr('scroll') != null) {
    let total = lines.length
    lines = windowed(el, lines, box, c, contentWidth)
    if (bar) {
      lines = scrollbar(lines, contentWidth + 1, {
        total,
        height: box ?? total,
        top: Math.min(
          Math.max(0, total - (box ?? total)),
          Math.max(0, num(el, 'scroll') ?? 0),
        ),
        bottom: el.attr('scroll-snapped') != null,
      }, c.sheet)
    }
  }
  if (o.indent) {
    lines = lines.map((
      l,
    ) => [{ text: ' '.repeat(o.indent!), style: s, decorative: true }, ...l])
  }
  if (o.gap && lines.length) lines.push([])
  if (box != null) lines = fit(lines, box)
  if (framed) {
    let edge = c.sheet[border!] ?? {}
    let rule = (left: string, right: string): Line => [{
      text: left + '─'.repeat(Math.max(0, w - 2)) + right,
      style: edge,
      decorative: true,
    }]
    lines = [
      rule('╭', '╮'),
      ...lines.map((line): Line => [
        { text: '│', style: edge, decorative: true },
        ...pad(clip(line, w - 2), w - 2),
        { text: '│', style: edge, decorative: true },
      ]),
      rule('╰', '╯'),
    ]
  }
  if (el.attr('fill') != null) {
    lines = lines.map((line) => {
      let clipped = clip(line, w)
      let remaining = Math.max(
        0,
        w - clipped.reduce((n, part) => n + part.text.length, 0),
      )
      return [...clipped, {
        text: ' '.repeat(remaining),
        style: s,
        decorative: true,
      }]
    })
  }
  return outer == null ? lines : fit(lines, outer)
}

/** Ownership travels with the painted cells through windowing, wrapping and clipping. */
export let lay = (
  el: TElement,
  st: Style,
  w: number,
  h: number | null,
  c: Ctx,
): Line[] => {
  let o = own(el, c.sheet)
  if (!shows(el, c, o)) return []
  let boxed = viewports.has(el) || el.attr('scroll') != null ||
    num(el, 'width') != null || o.width != null ||
    el.attr('grow') != null || o.grow
  let lines = layout(el, st, w, h, c, o)
  return owned(
    el,
    boxed ? lines.map((l) => pad(clip(l, w, o.ellipsis), w, o.align)) : lines,
  )
}

// Every cell an element painted is its own, unless something under it
// claimed it first; a viewport's are all its own.
let owned = (el: TElement, lines: Line[]): Line[] =>
  lines.map((line) =>
    line.map((seg) =>
      !viewports.has(el) && seg.owner ? seg : { ...seg, owner: el }
    )
  )

let fit = (lines: Line[], h: number): Line[] =>
  lines.length >= h
    ? lines.slice(0, h)
    : [...lines, ...Array.from({ length: h - lines.length }, () => [] as Line)]

let width = (l: Line) => l.reduce((n, s) => n + s.text.length, 0)

// Fill a line out to `w` columns in `style`, the line set to `align`'s side.
let pad = (
  l: Line,
  w: number,
  align: Style['align'] = 'left',
  style: Style = {},
): Line => {
  let n = w - width(l)
  if (n <= 0) return l
  let before = align == 'right' ? n : align == 'center' ? n >> 1 : 0
  let fill = (k: number): Line =>
    k ? [{ text: ' '.repeat(k), style, decorative: true }] : []
  return [...fill(before), ...l, ...fill(n - before)]
}

/// let texts = (l: Line) => l.map((s) => s.text)
/// let line = [{ text: 'hello ', style: {} }, { text: 'world', style: {} }]
/// texts(clip(line, 8)) -> ['hello ', 'wo']
/// texts(clip(line, 8, true)) -> ['hello ', 'w', '…']
/// texts(clip(line, 11, true)) -> ['hello ', 'world']
/** Cut a line to a column count, keeping whole segments where it can; with
 * `ellipsis`, a line that is cut ends in `…`. */
export let clip = (line: Line, w: number, ellipsis = false): Line => {
  if (ellipsis && w > 0 && width(line) > w) {
    let out = clip(line, w - 1)
    let { style, owner } = out.at(-1) ?? line[0]
    return [...out, { text: '…', style, owner }]
  }
  let out: Line = []
  let len = 0
  for (let s of line) {
    if (len + s.text.length <= w) {
      out.push(s)
      len += s.text.length
    } else {
      if (w > len) out.push({ ...s, text: s.text.slice(0, w - len) })
      break
    }
  }
  return out
}

/** Fold at word boundaries (hard-fold long words), preserving every styled
 * character. Uses the same column units as clip; runs before scroll measures. */
export let wrap = (line: Line, columns: number): Line[] => {
  let w = Math.floor(columns)
  if (w <= 0) return [[]]
  let text = line.map((s) => s.text).join('')
  if (text.length <= w) return [line]
  let out: Line[] = []
  let start = 0, seg = 0, offset = 0
  while (start < text.length) {
    let end = Math.min(start + w, text.length)
    if (end < text.length) {
      let space = text.slice(start, end).lastIndexOf(' ')
      if (space >= 0) end = start + space + 1
    }
    let row: Line = []
    let left = end - start
    while (left > 0 && seg < line.length) {
      let s = line[seg]
      let n = Math.min(left, s.text.length - offset)
      if (n) {
        row.push({ ...s, text: s.text.slice(offset, offset + n) })
      }
      left -= n
      offset += n
      if (offset == s.text.length) {
        seg++
        offset = 0
      }
    }
    if (end < text.length && row.length) {
      row[row.length - 1] = { ...row.at(-1)!, softBreak: true }
    }
    out.push(row)
    start = end
  }
  return out
}

let rgb = (hex: string) =>
  [hex.slice(1, 3), hex.slice(3, 5), hex.slice(5, 7)].map((h) =>
    parseInt(h, 16)
  )

// Whether two styles paint alike, so a run in one can carry on in the other.
let alike = (a: Style, b: Style) =>
  ansi([{ text: '', style: a }]) == ansi([{ text: '', style: b }])

/** The bytes a line becomes — every escape the terminal sees is emitted here. */
export let ansi = (line: Line): string =>
  line.map((s) => {
    let codes: string[] = []
    if (s.style.fg) codes.push(`38;2;${rgb(s.style.fg).join(';')}`)
    if (s.style.bg) codes.push(`48;2;` + rgb(s.style.bg).join(';'))
    if (s.style.bold) codes.push('1')
    if (s.style.dim) codes.push('2')
    if (s.style.italic) codes.push('3')
    if (s.style.underline) codes.push('4')
    if (s.style.inverse) codes.push('7')
    if (s.style.strike) codes.push('9')
    let t = codes.length ? `\x1b[${codes.join(';')}m${s.text}\x1b[0m` : s.text
    return s.style.href // OSC 8: the terminal makes it clickable
      ? `\x1b]8;;${s.style.href}\x07${t}\x1b]8;;\x07`
      : t
  }).join('')

/** The whole screen a tree produces at a given size — the function the tests
 * assert against. */
export let screenful = (
  root: TElement,
  columns: number,
  rows: number,
  sheet: Sheet = {},
): { lines: Line[]; metrics: Metrics; hidden: Set<TElement> } => {
  let c: Ctx = { sheet: compose(sheet), metrics: {}, hidden: new Set() }
  let lines = lay(root, {}, columns, rows, c)
  return { lines, metrics: c.metrics, hidden: c.hidden! }
}

/** A tree painted once, as tall as it is, for a command that prints and exits:
 * the layout and escapes a held screen gets, folded at word boundaries to the
 * terminal's width, with no screen kept. `sheet` extends {@link base}, as it
 * does for {@link ansiBackend}. */
export let printout = (
  root: TElement,
  columns: number,
  sheet: Sheet = {},
): string => {
  let lines = lay(root, {}, columns, null, {
    sheet: compose(sheet),
    metrics: {},
  }).flatMap((line) => wrap(line, columns))
  while (lines.length && !width(lines.at(-1)!)) lines.pop()
  return lines.map((line) => ansi(line).trimEnd()).join('\n')
}

let enc = new TextEncoder()

/**
 * OSC 52: hand text to the clipboard through the terminal — the escape travels
 * the tty like any output, so it works across ssh (tmux needs set-clipboard on).
 */
export let clipboard = (text: string): string =>
  `\x1b]52;c;${
    btoa(Array.from(enc.encode(text), (b) => String.fromCharCode(b)).join(''))
  }\x07`

// A DEC private mode the terminal may already have set (a parent app's mouse,
// its focus reports): saved before it is set, and on the way out reset and
// then restored. A terminal that keeps saved modes gets back what it had; one
// that ignores save and restore (tmux among them) is left with it off, never
// still on.
let saved = (n: number): [string, string] => [
  `\x1b[?${n}s\x1b[?${n}h`,
  `\x1b[?${n}l\x1b[?${n}r`,
]

/**
 * Every mode the ANSI backend turns on, as `[on, off]`: `start` writes each
 * `on` in order and `stop` each `off` in reverse, so the terminal is given
 * back as it was found.
 */
export let MODES: [on: string, off: string][] = [
  ['\x1b[?1049h', '\x1b[?1049l'], // alt screen
  ['\x1b[?25l', '\x1b[?25h'], // hidden cursor
  ['\x1b[?2004h', '\x1b[?2004l'], // bracketed paste
  ['\x1b[?1007h', '\x1b[?1007l'], // alternate scroll: the wheel as arrow keys
  saved(1004), // focus reports
  saved(1000), // mouse clicks and wheel
  saved(1006), // mouse reported as SGR
  ['\x1b[>4;2m', '\x1b[>4;0m'], // modifyOtherKeys
  // kitty disambiguate: without it the terminal collapses Shift+Enter to CR
  ['\x1b[>1u', '\x1b[<u'],
]

/**
 * The ANSI backend. Paints only the lines that changed since the last frame:
 * a keystroke moves one line, so a keystroke writes one line. `size` and
 * `write` are injected so a test can drive it without a terminal. A `sheet`
 * given as a function is read at every paint, so the theme can change while
 * the app runs.
 */
export let ansiBackend = (opts: {
  sheet?: Sheet | (() => Sheet)
  size?: () => { columns: number; rows: number }
  write?: (s: string) => void
  graphics?: 'kitty' | 'none'
  tmux?: boolean
} = {}): Backend => {
  let pictures = graphics({
    enabled: opts.graphics == 'kitty',
    tmux: opts.tmux,
    changed: touch,
  })
  let sheet = () => typeof opts.sheet == 'function' ? opts.sheet() : opts.sheet
  let size = opts.size ?? (() => system.consoleSize())
  let write = opts.write ??
    ((s: string) => void system.stdout.writeSync(enc.encode(s)))
  let last: string[] = []
  return {
    size,
    copy: (text) => write(osc52(text)),
    control: pictures.reply,
    start: () => write(MODES.map(([on]) => on).join('')),
    stop: () =>
      write(pictures.close() + MODES.map(([, off]) => off).reverse().join('')),
    reset: () => {
      last = []
      pictures.reset()
    },
    draw: (root) => {
      let { columns, rows } = size()
      let { lines, metrics, hidden } = screenful(root, columns, rows, sheet())
      let annotated = pictures.annotate(lines)
      let out = ''
      let written = 0
      for (let y = 0; y < rows; y++) {
        let s = ansi(clip(annotated[y] ?? [], columns))
        if (s === last[y]) continue
        last[y] = s
        out += `\x1b[${y + 1};1H${s}\x1b[K`
        written++
      }
      last.length = rows
      out += pictures.draw(
        lines.slice(0, rows).map((line) => clip(line, columns)),
        !!out,
      )
      if (out) write(out)
      return {
        written,
        metrics,
        hidden,
        lines: lines.slice(0, rows).map((line) => clip(line, columns)),
      }
    },
  }
}

/** Clipboard bytes are base64, never interpolated as terminal controls. */
export let osc52 = (text: string): string => {
  let bytes = new TextEncoder().encode(text)
  let binary = ''
  for (let b of bytes) binary += String.fromCharCode(b)
  return '\x1b]52;c;' + btoa(binary) + '\x07'
}
