/**
 * yaks.app's own controls over any page, pinned to the window's foot at its
 * right where a thumb reaches: a floating `Bar`, the `Yak` at its head and
 * the `Pill` of tabs after it. Each `Item` is a tab with its `Face` (an icon, a few faces), what
 * waits on it (`Of`, "3/4"; a `Badge`; an `Unread` dot, in the negative
 * tone as a badge is) and a `Tip` naming it
 * under the pointer. A tab opens its `Pane`, which rises over the pill out
 * of the tab, one at a time, with no head of its own: the open tab is a
 * raised `Capsule` under it, sliding from tab to tab as another opens, and
 * the pill is the pane's tab bar. A pane may answer more than one tab, its
 * `data-pane` naming each, and stays open as the capsule moves between them.
 * `Toasts`
 * over the pill holds a quiet word about what just came (a Dock `Toast`).
 *
 * What it shows is on the root, so a page draws it and @yaks/ux/sidecar
 * moves it: `data-open` names the open pane, `data-tucked` folds the tabs
 * into the yak, `data-editing` gives the pill to edit mode's `Edit` (its
 * count of changes, Save and Done) in place of the tabs, and `data-slide`
 * says which way the panes move as one tab gives way to another, in the
 * tabs' order. Tucked, the yak wears a `Badge` of what waits on the tabs. The yak plays a little turn of its own for each tab as it
 * opens (`data-yak`, the tab's name).
 *
 * `Sidecar-held` stands it where what holds it puts it rather than in the
 * window's corner: in the flow, as the style guide shows it, or in an app's
 * corner that moves it off the app's own controls.
 *
 * @module
 */
import type { Sheet } from './sheet.ts'
import {
  cloneElement,
  createElement as h,
  type ReactElement,
  type ReactNode,
} from 'react'
import { block, type Part, type Props } from './el.ts'
import { withContents } from './container.ts'
import { Badge } from './Badge.ts'
import { Button } from './Button.ts'
import { Dock } from './Dock.ts'
import { Dot } from './Dot.ts'
import { Icon } from './Icon.ts'
import { Identity } from './Identity.ts'
import { Surface, tagged } from './Surface.ts'
import type { Colors, Specimen } from './theme.ts'
// @ts-types="./lucide.d.ts"
import listChecks from 'lucide/dist/esm/icons/list-checks.mjs'
// @ts-types="./lucide.d.ts"
import pencil from 'lucide/dist/esm/icons/pencil.mjs'
// @ts-types="./lucide.d.ts"
import message from 'lucide/dist/esm/icons/message-circle.mjs'

let Base = block('div', 'Sidecar', {
  Panes: 'div',
  Pane: tagged(Surface.Raised, 'section'),
  Toasts: 'div',
  Bar: Surface.Raised,
  Pill: 'div',
  Capsule: 'span',
  Item: 'button',
  Face: 'span',
  Faces: 'span',
  Of: 'span',
  Unread: Dot,
  Edit: 'div',
  Words: 'span',
  Yak: 'button',
  Mark: 'img',
})

/** The side-car, its pill of tabs, the yak beside it and the panes they
 * open. */
export let Sidecar:
  & Part
  & Record<
    | 'Panes'
    | 'Pane'
    | 'Toasts'
    | 'Bar'
    | 'Pill'
    | 'Capsule'
    | 'Item'
    | 'Face'
    | 'Faces'
    | 'Of'
    | 'Unread'
    | 'Edit'
    | 'Words'
    | 'Yak'
    | 'Mark',
    Part
  > = Object.assign(Base, {
    Panes: withContents(Base.Panes),
    Pane: withContents(Base.Pane),
    Toasts: withContents(Base.Toasts),
  })

/** What it is, in a line. */
export let description =
  "yaks.app's controls in a page's corner: a pill with the yak at its head, its tabs, and the pane a tab opens."

/** A terminal lays it in the flow: the panes over the bar, the bar a row. */
export let sheet = (c: Colors): Sheet => ({
  Sidecar: { col: true },
  Sidecar_Panes: { col: true },
  Sidecar_Pane: { col: true, gap: true },
  Sidecar_Bar: { row: true, spaced: true },
  Sidecar_Pill: { row: true, spaced: true },
  Sidecar_Item: { row: true, fg: c.text },
  Sidecar_Of: { fg: c.muted, bold: true },
  Sidecar_Capsule: { hidden: true },
  Sidecar_Edit: { row: true, spaced: true },
})

/** One tab as a page draws it: its name (the pane it opens, or the mode it
 * turns on), what it says to a reader who cannot see it, its face and what
 * waits on it. */
export type Tab = {
  name: string
  label: string
  face: ReactNode
  waits?: ReactNode
  /** a mode it turns on and off (edit), not a pane it opens */
  mode?: boolean
  /** the pane it opens where another tab's answers it too, whose
   * `data-pane` names them both */
  pane?: string
}

/** A tab of the pill: a pane's tab, or a mode's toggle, `on` when its
 * pane is open, the capsule in it, or its mode is. */
export let item = (
  { name, label, face, waits, mode, pane: opens = name }: Tab,
  on = false,
): ReactElement<Props> =>
  h(
    Sidecar.Item,
    {
      key: name,
      type: 'button',
      'data-item': name,
      'aria-label': label,
      'data-tip': label,
      ...mode ? { 'aria-pressed': String(on) } : {
        role: 'tab',
        'aria-selected': String(on),
        'aria-controls': pane(opens),
      },
    },
    on && !mode ? h(Sidecar.Capsule, { 'aria-hidden': 'true' }) : null,
    h(Sidecar.Face, null, face),
    waits ?? null,
  )

/** The id of the pane a tab opens. */
export let pane = (name: string) => `sidecar-${name}`

/** The yak, folding the tabs away and back, with `waits` on it while they
 * are folded: its picture at `src`, or set once the page knows where. */
export let yak = (src?: string, waits?: ReactNode, tucked = false): ReactNode =>
  h(
    Sidecar.Yak,
    {
      type: 'button',
      'data-yak-button': '',
      'aria-label': 'yaks.app',
      'data-tip': 'yaks.app',
      'aria-expanded': String(!tucked),
    },
    h(Sidecar.Mark, { src: src || undefined, alt: '', width: 36, height: 36 }),
    waits ?? null,
  )

// ---- The style guide's -------------------------------------------------

let YAK = '/yak.webp'

let faces = h(
  Sidecar.Faces,
  null,
  h(Identity.Avatar, { person: 'ada' }, 'A'),
  h(Identity.Avatar, { person: 'bo' }, 'B'),
)

let TABS: Tab[] = [
  {
    name: 'setup',
    label: 'Finish setting up, 3 of 4',
    face: h(Icon, { of: listChecks }),
    waits: h(Sidecar.Of, null, '3/4'),
  },
  {
    name: 'friends',
    label: 'Friends, 2 online',
    face: faces,
    waits: h(Badge, null, '1'),
  },
  {
    name: 'edit',
    label: "Edit this page's words",
    face: h(Icon, { of: pencil }),
    mode: true,
  },
  {
    name: 'chat',
    label: 'Chat with the Operator',
    face: h(Icon, { of: message }),
    waits: h(Sidecar.Unread, null),
  },
]

let paneWords = (words: string) =>
  h('p', { style: { margin: 0, padding: '1rem' } }, words)

let drawn = (
  { open, tucked, editing, toast, empty, examples }: {
    examples?: boolean
    open?: string
    tucked?: boolean
    editing?: boolean
    toast?: boolean
    empty?: string
  },
) =>
  h(
    Sidecar,
    {
      mod: 'held',
      'data-open': open,
      'data-tucked': tucked ? '' : undefined,
      'data-editing': editing ? '' : undefined,
    },
    h(
      Sidecar.Panes,
      null,
      open && h(
        Sidecar.Pane,
        {
          id: pane(open),
          mod: 'tall',
          'data-pane': open,
          role: 'tabpanel',
          empty: empty && paneWords(empty),
        },
        empty ? null : paneWords('What the tab opens'),
      ),
    ),
    h(
      Sidecar.Toasts,
      null,
      toast &&
        h(Dock.Toast, { type: 'button' }, h('b', null, 'Ada'), ': Lunch?'),
    ),
    h(
      Sidecar.Bar,
      null,
      yak(YAK, tucked ? h(Badge, null, '2') : null, tucked),
      h(
        Sidecar.Pill,
        { role: 'tablist', 'aria-label': 'yaks.app' },
        TABS.map((t) => {
          if (!examples) return item(t, t.mode ? !!editing : t.name == open)
          let tab = item({ ...t, waits: null }, t.name == 'chat')
          if (t.name == 'edit') {
            return cloneElement(tab, { 'data-example': 'hover' })
          }
          if (t.name == 'setup') {
            return cloneElement(tab, { 'data-example': 'focus' })
          }
          return tab
        }),
        h(
          Sidecar.Edit,
          null,
          h(Sidecar.Words, null, h('b', null, '2 changes')),
          h(Button, { mod: 'go', type: 'button' }, 'Save'),
          h(Button, { mod: 'quiet', type: 'button' }, 'Done'),
        ),
      ),
    ),
  )

/** At rest, tucked into the yak, with the friends pane open, in edit mode,
 * and with a toast over the tabs. */
export let specimens = (): Specimen[] => [
  ['Sidecar', drawn({})],
  ['Sidecar, tucked', drawn({ tucked: true })],
  ['Sidecar, hover, focus and current', drawn({ examples: true })],
  ['Sidecar, a pane open', drawn({ open: 'friends' })],
  [
    'Sidecar, an empty pane',
    drawn({ open: 'friends', empty: 'No friends yet.' }),
  ],
  ['Sidecar, editing', drawn({ editing: true })],
  ['Sidecar, a toast over the tabs', drawn({ toast: true })],
]
