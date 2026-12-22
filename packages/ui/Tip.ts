/**
 * A tooltip: the words a pointer resting on something reveals. Showing it is
 * the caller's. `tips` (./float.ts) listens for `[data-tip]` and opens a Tip
 * in the top layer.
 *
 * A thing says its tip in its attributes: its name (`data-tip`), and where
 * there is more to say, the key that does the same (`data-tip-key`), a note in
 * small (`data-tip-note`) and what it does (`data-tip-says`). `tipProps` gives
 * them to an element being drawn, `tipped` to markup and `tipOn` to an element
 * already there, so the words are there for a screen reader too.
 *
 * @module
 */

import type { Sheet } from './sheet.ts'
import { createElement as h } from 'react'
import { el, type Part } from './el.ts'
import { IconButton } from './IconButton.ts'
import { Keycap } from './Keycap.ts'
import { Surface } from './Surface.ts'
import type { Colors, Specimen } from './theme.ts'
// @ts-types="./lucide.d.ts"
import ellipsis from 'lucide/dist/esm/icons/ellipsis.mjs'

/** A tooltip, raised as everything floating over a page is. */
export let Tip: Part = el(Surface.Raised, 'Tip')

/** What a tip says: its name, the key that does the same, a note in small,
 * and what it does. */
export type Hint = {
  name: string
  key?: string
  note?: string
  says?: string
}

let ATTRS: [keyof Hint, string][] = [
  ['name', 'data-tip'],
  ['key', 'data-tip-key'],
  ['note', 'data-tip-note'],
  ['says', 'data-tip-says'],
]

/** The attributes a tip is said in. */
export let tipAttrs: string[] = ATTRS.map(([, a]) => a)

/** What a screen reader hears of a tip, for a thing that names itself. */
export let heard = (t: Hint): string =>
  [t.name, t.note, t.says].filter(Boolean).join('. ')

/** A tip as attributes, for an element that names itself.
 *
 * ```ts
 * import { tipProps } from './Tip.ts'
 * import { equal } from '@yaks/testing'
 *
 * equal(tipProps({ name: 'Iron sword' }), { 'data-tip': 'Iron sword' })
 * ```
 */
export let tipProps = (t: Hint): Record<string, string> =>
  Object.fromEntries(ATTRS.flatMap(([k, a]) => t[k] ? [[a, t[k]]] : []))

let esc = (s: string) => s.replace(/[&<>"']/g, (c) => `&#${c.charCodeAt(0)};`)

/** A tip as attributes, for markup.
 *
 * ```ts
 * import { tipped } from './Tip.ts'
 * import { equal } from '@yaks/testing'
 *
 * equal(
 *   tipped({ name: 'Iron sword', note: 'Tier 2' }),
 *   ' data-tip="Iron sword" data-tip-note="Tier 2" aria-label="Iron sword. Tier 2"',
 * )
 * ```
 */
export let tipped = (t: Hint): string =>
  Object.entries({ ...tipProps(t), 'aria-label': heard(t) })
    .map(([a, v]) => ` ${a}="${esc(v)}"`).join('')

/** Give `e` its tip, in place of any it had. Only what changed is written,
 * so a tip showing is written again only when its words change. */
export let tipOn = (e: Element, t: Hint): void => {
  let set = (a: string, v?: string) => {
    if (!v) e.removeAttribute(a)
    else if (e.getAttribute(a) != v) e.setAttribute(a, v)
  }
  for (let [k, a] of ATTRS) set(a, t[k])
  set('aria-label', heard(t))
}

/** Write a thing's tip into `box`: its name alone, or a head of name and key
 * over its note and what it does. */
export let writeTip = (box: Element, thing: Element): void => {
  let [name, key, note, says] = tipAttrs.map((a) => thing.getAttribute(a))
  if (!key && !note && !says) {
    box.textContent = name
    return
  }
  let doc = box.ownerDocument
  let make = (tag: string, of: string, words?: string | null) => {
    let e = doc.createElement(tag)
    e.className = of
    e.textContent = words ?? ''
    return e
  }
  let head = make('div', 'Tip_Head')
  head.appendChild(make('b', 'Tip_Name', name))
  if (key) head.appendChild(make('kbd', 'Keycap', key))
  box.replaceChildren(
    head,
    ...note ? [make('small', 'Tip_Note', note)] : [],
    ...says ? [make('p', 'Tip_Says', says)] : [],
  )
}

/** What it is, in a line. */
export let description = 'The words a pointer resting on something reveals.'

/** A raised line. */
export let sheet = (c: Colors): Sheet => ({
  Tip: { fg: c.text, bg: c.surface },
  Tip_Name: { bold: true },
  Tip_Note: { fg: c.caution },
  Tip_Says: { fg: c.muted },
})

/** A timestamp, and a trigger at the edge of a scroll pane. */
export let specimens = (): Specimen[] => [
  ['Tip', h(Tip, {}, 'Sep 29th, 2026, 7:12 PM')],
  [
    'Tip with a key, a note and what it does',
    h(
      Tip,
      {},
      h(
        'div',
        { className: 'Tip_Head' },
        h('b', { className: 'Tip_Name' }, 'Sweeping blow'),
        h(Keycap, {}, '2'),
      ),
      h('small', { className: 'Tip_Note' }, 'Ready in 6s'),
      h('p', { className: 'Tip_Says' }, 'Hits every foe within reach.'),
    ),
  ],
  [
    'Tip over a scrolling pane',
    h(
      'div',
      {
        style: { overflow: 'auto', transform: 'translateX(0)', height: '3rem' },
      },
      h(IconButton, { of: ellipsis, label: 'More' }),
      h('div', { style: { height: '3rem' } }),
    ),
  ],
]
