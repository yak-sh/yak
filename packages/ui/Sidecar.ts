/**
 * A corner pill holds the yak and a row of tabs. The selected tab has a
 * raised capsule under its face. Its pane opens above the bar. Tabs can
 * share a pane by listing their names in its `data-pane`.
 * `Sidecar.Head` keeps Close after the pane's own actions.
 * Use `Sidecar.Content` at the root of a pane's iframe to give it the
 * same control and text sizes as a pane in the page.
 * On a pane for typing, `data-first-field` selects the field to focus
 * after opening, including a composer loaded on demand.
 *
 * @yaks/ux/sidecar moves the selection (`data-open`), slides panes in
 * tab order (`data-slide`) and folds the pill into the yak (`data-tucked`).
 * While folded the yak carries the badge for everything waiting.
 *
 * `Sidecar-held` puts the pill in the flow for a host positioning it
 * over an app or showing it in the style guide.
 *
 * @module
 */
import type { Sheet } from './sheet.ts'
import {
  cloneElement,
  createElement as h,
  Fragment,
  type ReactElement,
  type ReactNode,
} from 'react'
import { block, type Part, type Props } from './el.ts'
import { withContents } from './container.ts'
import { Badge } from './Badge.ts'
import { Button } from './Button.ts'
import { Composer } from './Composer.ts'
import { Dock } from './Dock.ts'
import { Dot } from './Dot.ts'
import { Field } from './Field.ts'
import { Icon } from './Icon.ts'
import { IconButton } from './IconButton.ts'
import { Modal } from './Modal.ts'
import { closeIcon } from './modal-head.ts'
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
  Content: 'section',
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
  Actions: 'div',
  Words: 'span',
  Yak: 'button',
  Mark: 'img',
})

/** A pane's title bar always ends with the same compact Close action. */
let Head = (
  { actions, ...props }: Parameters<typeof Modal.Head>[0],
): ReactNode =>
  h(Modal.Head, {
    ...props,
    as: Dock.Head,
    actions: h(
      Fragment,
      null,
      actions,
      h(IconButton, {
        label: 'Close',
        of: closeIcon,
        'data-panel-close': '',
      }),
    ),
  })

/** The side-car, its pill of tabs, the yak beside it and the panes they
 * open. */
export let Sidecar:
  & Part
  & { Head: typeof Head }
  & Record<
    | 'Panes'
    | 'Pane'
    | 'Content'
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
    | 'Actions'
    | 'Words'
    | 'Yak'
    | 'Mark',
    Part
  > = Object.assign(Base, {
    Head,
    Panes: withContents(Base.Panes),
    Pane: withContents(Base.Pane),
    Toasts: withContents(Base.Toasts),
  })

/** What it is, in a line. */
export let description =
  "yaks.app's controls in a page's corner: a pill of tabs with the yak at its end, and the pane a tab opens."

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
  Sidecar_Edit: { col: true, gap: true },
  Sidecar_Actions: { row: true, spaced: true },
})

/** A tab names the pane it opens, its accessible label, face and badges. */
export type Tab = {
  name: string
  label: string
  face: ReactNode
  waits?: ReactNode
  /** the pane it opens where another tab's answers it too, whose
   * `data-pane` names them both */
  pane?: string
}

/** Only the current tab holds the sliding capsule. */
export let item = (
  { name, label, face, waits, pane: opens = name }: Tab,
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
      role: 'tab',
      'aria-selected': String(on),
      'aria-controls': pane(opens),
    },
    on ? h(Sidecar.Capsule, { 'aria-hidden': 'true' }) : null,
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

// Whole addresses, since the guide is also drawn inside apps (apps/vale).
let YAK = 'https://yaks.app/yak.webp'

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

let chatPane = () =>
  h(
    Sidecar.Content,
    { style: { display: 'flex', flexDirection: 'column' } },
    h(Sidecar.Head, { title: 'Operator chat' }),
    h(Dock.Body, { style: { flex: 1 } }, 'How can I help?'),
    h(
      Dock.Foot,
      null,
      h(
        Composer,
        null,
        h(Composer.Field, {
          lines: true,
          placeholder: 'Message the Operator',
          'aria-label': 'Message the Operator',
          'data-example': 'focus',
        }),
        h(Composer.Send, { type: 'button' }, 'Send'),
      ),
    ),
  )

let editPane = (changed: boolean) =>
  h(
    Sidecar.Edit,
    null,
    h(Sidecar.Words, null, 'Choose any outlined words to change them.'),
    changed && h('span', null, '2 changes'),
    changed &&
      h(Field, {
        lines: true,
        rows: 2,
        placeholder: 'What changed and why? (optional)',
      }),
    changed && h(
      Sidecar.Actions,
      null,
      h(Button, { mod: 'go', type: 'button' }, 'Save'),
      h(Button, { mod: 'quiet', type: 'button' }, 'Discard'),
    ),
    h(
      Sidecar.Actions,
      null,
      h(Button, { mod: 'quiet', type: 'button' }, 'Done'),
    ),
  )

let drawn = (
  { open, tucked, changed, toast, empty, examples, alone }: {
    alone?: Tab
    examples?: boolean
    open?: string
    tucked?: boolean
    changed?: boolean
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
    },
    h(
      Sidecar.Panes,
      null,
      open && h(
        Sidecar.Pane,
        {
          id: pane(open),
          mod: open == 'chat' ? 'tall' : undefined,
          'data-pane': open,
          'data-first-field': open == 'chat' ? '.Composer_Field' : undefined,
          role: 'tabpanel',
          empty: empty && paneWords(empty),
        },
        open != 'chat' && h(Sidecar.Head, {
          title: open == 'edit' ? 'Edit mode' : 'Friends',
        }),
        empty
          ? null
          : open == 'edit'
          ? editPane(!!changed)
          : open == 'chat'
          ? chatPane()
          : paneWords('What the tab opens'),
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
      h(
        Sidecar.Pill,
        { role: 'tablist', 'aria-label': 'yaks.app' },
        (alone ? [alone] : TABS).map((t) => {
          if (!examples) return item(t, t.name == open)
          let tab = item({ ...t, waits: null }, t.name == 'chat')
          if (t.name == 'edit') {
            return cloneElement(tab, { 'data-example': 'hover' })
          }
          if (t.name == 'setup') {
            return cloneElement(tab, { 'data-example': 'focus' })
          }
          return tab
        }),
      ),
      !alone && yak(YAK, tucked ? h(Badge, null, '2') : null, tucked),
    ),
  )

/** At rest, tucked into the yak, with the friends pane open, in edit mode,
 * and with a toast over the tabs. */
export let specimens = (): Specimen[] => [
  ['Sidecar', drawn({})],
  ['Sidecar, tucked', drawn({ tucked: true })],
  [
    'Sidecar, one tab without a yak',
    drawn({
      alone: {
        name: 'chat',
        label: 'Chat',
        face: h(Icon, { of: message }),
      },
    }),
  ],
  ['Sidecar, hover, focus and current', drawn({ examples: true })],
  ['Sidecar, a pane open', drawn({ open: 'friends' })],
  [
    'Sidecar, an empty pane',
    drawn({ open: 'friends', empty: 'No friends yet.' }),
  ],
  ['Sidecar, a tall pane ready to type', drawn({ open: 'chat' })],
  ['Sidecar, editing', drawn({ open: 'edit' })],
  ['Sidecar, changes to save', drawn({ open: 'edit', changed: true })],
  ['Sidecar, a toast over the tabs', drawn({ toast: true })],
]
