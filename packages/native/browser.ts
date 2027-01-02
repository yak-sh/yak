/**
 * Painted nodes as plain browser elements, the counterpart of the iOS shell's
 * `Draw` (`native/kit.tsx`). A React Native style is nearly CSS flexbox, so
 * each node is an element laid out as React Native lays out its view, and a
 * look can be seen with no phone. A claimed part is drawn from its painted
 * boxes, since the phone's own control is only on a phone.
 *
 * @module
 */

import { createElement as h, type CSSProperties, type ReactNode } from 'react'
import type {
  Dialog,
  Drawing,
  Field,
  Menu,
  Node,
  Pick,
  Run,
  Shape,
  Sheet,
  Style,
  Toggle,
} from './mod.ts'

// What React Native lays out by where a style says nothing.
let VIEW = {
  boxSizing: 'border-box',
  position: 'relative',
  minWidth: 0,
  minHeight: 0,
  flexShrink: 0,
}
// A browser gives its own controls an edge and room a phone's have not.
let CONTROL = { margin: 0, padding: 0, borderWidth: 0 }
let BOX = { ...VIEW, display: 'flex', flexDirection: 'column' }
let WORDS = {
  ...VIEW,
  fontFamily: 'var(--font)',
  fontSize: 14,
  fontWeight: '400',
  lineHeight: 'normal',
  whiteSpace: 'pre-wrap',
  overflowWrap: 'anywhere',
}

// React Native reads an edge from its own key, then its axis, then the whole.
let edges = (style: Style, of: 'padding' | 'margin') =>
  Object.fromEntries(
    Object.entries({
      Top: 'Vertical',
      Bottom: 'Vertical',
      Left: 'Horizontal',
      Right: 'Horizontal',
    }).flatMap(([edge, axis]) => {
      let size = style[of + edge] ?? style[of + axis] ?? style[of]
      return size == null ? [] : [[of + edge, size]]
    }),
  )

/** A React Native style as CSS. The general comes before the particular
 * (`borderWidth` before `borderLeftWidth`), as React Native ranks them
 * whatever their order. */
export let css = (style: Style): CSSProperties => {
  let rest = Object.entries(style)
    .filter(([k]) => !/^(padding|margin)/.test(k))
    .sort(([a], [b]) => a.length - b.length)
    // React writes a bare line height as a multiple; a phone's is a size.
    .map(([k, v]) => [
      k,
      k == 'lineHeight' && typeof v == 'number' ? `${v}px` : v,
    ])
  return {
    ...Object.fromEntries(rest),
    ...edges(style, 'padding'),
    ...edges(style, 'margin'),
  }
}

// A border is solid, and only on the sides given a width.
let look = (base: object, ...styles: Style[]) => {
  let style: Style = Object.assign({}, ...styles)
  let edged = Object.keys(style).some((k) => /^border.*Width$/.test(k))
  return {
    ...base,
    ...edged && { borderWidth: 0, borderStyle: 'solid' },
    ...css(style),
  } as CSSProperties
}

let act = (press?: () => void) =>
  press && { role: 'button', tabIndex: 0, onClick: press }

let run = (r: Run, i: number): ReactNode =>
  typeof r == 'string' ? r : h(
    'span',
    { key: r.key ?? i, style: css(r.style), ...act(r.press) },
    r.runs.map(run),
  )

// The shapes the phone draws (`native/kit.tsx` `SHAPES`).
let SHAPES = new Set([
  'circle',
  'ellipse',
  'g',
  'line',
  'path',
  'polygon',
  'polyline',
  'rect',
])
let CASED: Record<string, string> = {
  viewbox: 'viewBox',
  preserveaspectratio: 'preserveAspectRatio',
}
let attrs = (given: Record<string, string>) =>
  Object.fromEntries(
    Object.entries(given)
      .filter(([k]) =>
        !/^(aria-|data-|xmlns)/.test(k) &&
        !['class', 'style', 'focusable', 'role', 'id'].includes(k)
      )
      .map(([k, v]) => [
        CASED[k] ?? k.replace(/-(\w)/g, (_, c) => c.toUpperCase()),
        v,
      ]),
  )

let shape = (s: Shape, i: number): ReactNode =>
  SHAPES.has(s.tag)
    ? h(
      s.tag,
      { key: i, ...attrs(s.attrs), style: css(s.style) },
      ...s.shapes.map(shape),
    )
    : null

// As tall as its look says, or across its width at its viewBox's shape.
let drawn = ({ style, attrs: given, shapes }: Drawing) => {
  let { width, height, ...props } = attrs(given)
  let [, , w, t] = (props.viewBox ?? '0 0 24 24').split(/[\s,]+/).map(Number)
  let sized = style.width != null || style.height != null
  return h(
    'div',
    {
      style: look(
        BOX,
        sized ? {} : { width: '100%', aspectRatio: w / t || 1 },
        style,
      ),
    },
    h('svg', {
      ...props,
      width: sized ? '100%' : width ?? '100%',
      height: sized ? '100%' : height ?? '100%',
      style: { display: 'block' },
    }, ...shapes.map(shape)),
  )
}

let field = (n: Field) =>
  h(n.lines ? 'textarea' : 'input', {
    style: {
      ...look(
        { ...WORDS, ...CONTROL, appearance: 'none', width: 'auto' },
        n.style,
      ),
      ...n.lines && { resize: 'none' },
    },
    ...n.lines
      ? { rows: 1 }
      : { type: n.traits.secureTextEntry ? 'password' : 'text' },
    value: n.value,
    placeholder: n.placeholder,
    readOnly: n.traits.editable === false,
    onChange: (e: { target: { value: string } }) => n.type(e.target.value),
    onKeyDown: (e: { key: string; preventDefault: () => void }) => {
      if (n.lines || e.key != 'Enter') return
      e.preventDefault()
      n.submit()
    },
  })

let ROW: Style = { flexDirection: 'row', alignItems: 'center' }

// iOS's switch, its words beside it.
let toggle = (n: Toggle) =>
  h(
    'div',
    {
      style: look(BOX, n.style, { ...ROW, gap: 12 }),
      role: 'switch',
      tabIndex: 0,
      'aria-checked': n.on,
      onClick: n.flip,
    },
    h(
      'div',
      {
        style: look(BOX, {
          width: 51,
          height: 31,
          padding: 2,
          borderRadius: 99,
          alignItems: n.on ? 'flex-end' : 'flex-start',
          backgroundColor: n.on ? 'var(--accent)' : 'var(--border2)',
        }),
      },
      h('div', {
        style: look(BOX, {
          width: 27,
          height: 27,
          borderRadius: 99,
          backgroundColor: 'white',
        }),
      }),
    ),
    n.label.length
      ? h(
        'div',
        { style: look(WORDS, wordsOf(n.style), { flex: 1 }) },
        n.label.map(run),
      )
      : null,
  )

// The words' share of a style whose box is drawn apart.
let wordsOf = (style: Style): Style =>
  Object.fromEntries(
    Object.entries(style).filter(([k]) =>
      /^(color|font|letter|line|text)/.test(k)
    ),
  )

// The chosen option, over it a select that offers the rest.
let pick = (n: Pick) =>
  h(
    'div',
    { style: look(BOX, n.style, { ...ROW, gap: 8 }) },
    h(
      'div',
      { style: look(WORDS, wordsOf(n.style), { flex: 1 }) },
      n.options.find((o) => o.value == n.value)?.label ?? '',
    ),
    h('div', {
      style: look(WORDS, wordsOf(n.style), { color: 'var(--dim)' }),
    }, '⌄'),
    h(
      'select',
      {
        style: { position: 'absolute', inset: 0, width: '100%', opacity: 0 },
        value: n.value,
        disabled: n.disabled,
        onChange: (e: { target: { value: string } }) =>
          n.choose(e.target.value),
      },
      n.options.map((o, i) => h('option', { key: i, value: o.value }, o.label)),
    ),
  )

// An item's menu and a dialog while they stand open, in place.
let over = {
  backgroundColor: 'var(--bg)',
  borderColor: 'var(--border)',
  borderWidth: 1,
  borderRadius: 14,
  padding: 16,
  gap: 8,
}
let menu = (n: Menu) =>
  h(
    'div',
    { role: 'menu', 'aria-label': n.label, style: look(BOX, over) },
    n.items.map((i) =>
      h('div', {
        key: i.words,
        style: look(WORDS, {
          fontSize: 17,
          color: i.danger ? 'var(--negative)' : 'var(--accent)',
        }),
        ...act(i.press),
      }, i.words)
    ),
  )
let dialog = (n: Dialog) =>
  h(
    'div',
    { role: 'dialog', 'aria-label': n.label, style: look(BOX, over, n.style) },
    n.children.map((c) => h(Draw, { key: c.key, node: c })),
  )

// iOS's sheet while it is open, in place rather than over the page.
let sheet = (n: Sheet) =>
  n.open
    ? h(
      'div',
      {
        style: look(BOX, {
          backgroundColor: 'var(--bg)',
          borderColor: 'var(--border)',
          borderWidth: 1,
          borderRadius: 14,
          padding: 16,
          gap: 8,
        }),
      },
      h(
        'div',
        {
          style: look(WORDS, {
            color: 'var(--heading)',
            fontSize: 19,
            fontWeight: '700',
          }),
        },
        n.label,
      ),
      n.choices.map((c) =>
        h(
          'div',
          { key: c.key, style: look(BOX, { ...ROW, gap: 8 }) },
          h(
            'div',
            { style: look(BOX, { flex: 1 }) },
            h(Draw, { node: c.node }),
          ),
          c.chosen
            ? h('div', { style: look(WORDS, { color: 'var(--accent)' }) }, '✓')
            : null,
        )
      ),
    )
    : null

/** A painted node as browser elements. Its presses, fields and picks act as
 * they do on a phone. Colours and the face the phone's host picks for itself
 * (a switch's, a notice's) are the theme's custom properties. */
export let Draw = ({ node: n }: { node: Node }): ReactNode => {
  switch (n.kind) {
    case 'text':
      // A press is a box of its own around its words, as on a phone.
      if (n.press) {
        let words = wordsOf(n.style)
        let box = Object.fromEntries(
          Object.entries(n.style).filter(([k]) => !(k in words)),
        )
        return h(
          'div',
          { style: look(BOX, box), ...act(n.press) },
          h('div', { style: look(WORDS, words) }, n.runs.map(run)),
        )
      }
      return h(
        'div',
        { style: { ...look(WORDS, n.style), display: 'block' } },
        n.runs.map(run),
      )
    case 'box':
      return h(
        'div',
        { style: look(BOX, n.style), ...act(n.press) },
        n.children.map((c) => h(Draw, { key: c.key, node: c })),
      )
    case 'field':
      return field(n)
    case 'toggle':
      return toggle(n)
    case 'pick':
      return pick(n)
    case 'drawing':
      return drawn(n)
    case 'image':
      return h('img', {
        src: n.uri || undefined,
        alt: n.alt,
        style: look({ ...VIEW, objectFit: 'cover' }, n.style),
      })
    case 'sheet':
      return sheet(n)
    case 'menu':
      return menu(n)
    case 'dialog':
      return dialog(n)
    case 'web':
      return h(
        'div',
        {
          style: look(WORDS, {
            color: 'var(--muted)',
            fontSize: 15,
            borderColor: 'var(--border2)',
            borderWidth: 1,
            borderStyle: 'dashed',
            borderRadius: 14,
            padding: 16,
          }),
        },
        `This part shows on the app’s web page${
          n.words ? `: ${n.words}` : ''
        }.`,
      )
  }
}
