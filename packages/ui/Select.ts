/**
 * A select: one choice among several, shown in a box as tall as every
 * control beside it (--control-height), its words at the start and its caret (a
 * chevron up and down) at the end. It shares a button's raised surface
 * and opens a list of its choices in the kit's `Menu`.
 *
 * `<Select name value onChange>` holds a native `<select>` (`Select_Native`)
 * given every prop but the box's own (`mod`, `className`, `style`), and its
 * `option`s: a form sends it, a script reads its value and hears its
 * `change`, a screen reader names it, and a phone opens its own sheet on a
 * tap. Where the pointer is fine, @yaks/ux/select opens the kit's list in its
 * place (`Select.List`, `Select.Option`).
 *
 * A Select whose choices go somewhere (the space switcher) is a `Menu.Fold`
 * holding a `Select.Button` and a `Select.List` of `Select.Option` links.
 * `Select-bare` is the box with no edge or fill, for a choice inside a part
 * already drawn.
 *
 * @module
 */

import type { Sheet } from './sheet.ts'
import { createElement as h, type HTMLAttributes } from 'react'
// @ts-types="./lucide.d.ts"
import chevrons from 'lucide/dist/esm/icons/chevrons-up-down.mjs'
// @ts-types="./lucide.d.ts"
import plus from 'lucide/dist/esm/icons/plus.mjs'
import { Button, native as buttons } from './Button.ts'
import { Field } from './Field.ts'
import { Icon } from './Icon.ts'
import { IconButton } from './IconButton.ts'
import { Identity } from './Identity.ts'
import { Menu } from './Menu.ts'
import { bare, Surface } from './Surface.ts'
import { block, el, type Part, type Props } from './el.ts'
import type { Colors, Native, Specimen, Style } from './theme.ts'

let Box = block(Surface.Press, 'Select', {
  Native: 'select',
  Caret: 'span',
  Value: 'span',
})
let Summary = el(Surface.Press, 'Select_Button')

/** The caret every Select ends in. */
let caret = (mod?: string) =>
  h(
    Box.Caret,
    { mod, 'aria-hidden': 'true' },
    h(Icon, { of: chevrons, width: '1em', height: '1em' }),
  )

/** One choice among several. */
export let Select:
  & Part
  & Record<'Button' | 'List' | 'Option' | 'Value' | 'Native', Part> = Object
    .assign(
      ({ mod, className, class: named, style, children, ...props }: Props) =>
        h(
          Box,
          { as: 'span', mod, className, class: named, style },
          h(Box.Native, props, children),
          caret('native'),
        ),
      {
        /** A Select's box as a fold's summary: what is chosen, and the caret. */
        Button: ({ children, ...props }: Props) =>
          h(Summary, { as: 'summary', ...props }, children, caret()),
        /** The list a Select opens: one choice to a row. */
        List: (props: Props) =>
          h(Menu.Popover, {
            role: 'listbox',
            ...props,
            className: [props.className, 'Select_List'].filter(Boolean).join(
              ' ',
            ),
          }),
        /** One choice in the list, `aria-selected` where it is the one chosen. */
        Option: (props: Props) =>
          h(Menu.Item, {
            role: 'option',
            tabIndex: -1,
            ...props,
            className: [props.className, 'Select_Option'].filter(Boolean)
              .join(' '),
          }),
        Value: Box.Value,
        Native: Box.Native,
      },
    )

/** What it is, in a line. */
export let description =
  'One choice among several, in a box as tall as a press, its caret at the end.'

/** A terminal paints a native select's chosen option and its own ▾; the
 * caret is a glyph it has no lines for. */
export let sheet = (c: Colors): Sheet => ({
  Select: { fg: c.text },
  Select_Button: { fg: c.text },
  Select_Caret: { hidden: true },
})

/** The box wears the skin's button face. Its native picker gets the
 * padding so the whole face opens the list. The picker draws its own caret. */
export let native = (c: Colors, press: Style = buttons(c).Button): Native => ({
  Select: { ...press, paddingHorizontal: 0 },
  Select_Native: { ...bare, paddingHorizontal: press.paddingHorizontal },
  'Select_Caret-native': { display: 'none' },
  Select_Button: { ...press, paddingVertical: 10 },
  'Select-bare': bare,
})

let options = (...words: string[]) =>
  words.map((w) => h('option', { key: w, value: w.toLowerCase() }, w))

let row = (...kids: unknown[]) =>
  h(
    'div',
    {
      style: {
        display: 'flex',
        flexWrap: 'wrap',
        gap: '.5rem',
        alignItems: 'center',
      },
    } as HTMLAttributes<HTMLDivElement>,
    ...kids as never[],
  )

// A space as the switcher lists it: its logo where it has one, else its
// first letter, its name, and who its Operator is.
let space = (name: string, note: string, logo?: string) =>
  h(
    Identity,
    {},
    logo
      ? h(Identity.Avatar, { as: 'img', src: logo, alt: '' })
      : h(Identity.Avatar, { 'aria-hidden': 'true' }, name.charAt(0)),
    h(
      Identity.Text,
      {},
      h(Identity.Name, {}, name),
      h(Identity.Note, {}, note),
    ),
  )

// A logo for the specimens: a filled circle, drawn inline.
let LOGO =
  "data:image/svg+xml,%3Csvg xmlns='http://www.w3.org/2000/svg' viewBox='0 0 32 32'%3E%3Crect width='32' height='32' fill='%23e8b04a'/%3E%3Ccircle cx='16' cy='16' r='9' fill='%23b4462b'/%3E%3C/svg%3E"

// A space's logo in a Select's box. A drawn initial is visible text, so
// beside the name it would read "SStudio", words its label does not hold.
let logo = h(Identity.Avatar, { as: 'img', mod: 'small', src: LOGO, alt: '' })

let sorts = [
  h(Select.Option, { 'aria-selected': 'true' }, 'Recent'),
  h(Select.Option, { mod: 'hover' }, 'Name'),
  h(Select.Option, {}, 'Most used'),
]

let spaces = [
  h(Select.Option, { 'aria-selected': 'true' }, space('Studio', 'Robin', LOGO)),
  h(Select.Option, { mod: 'hover' }, space('Craft & Concept', 'Ember')),
]

// A box's name holds the words it shows (WCAG 2.5.3): what it chooses,
// then what is chosen.
let open = (
  scheme?: 'light' | 'dark',
  button: unknown[] = [h(Select.Value, {}, 'Recent')],
  options: unknown[] = sorts,
  label = 'Sort: Recent',
  list = 'Sort',
) =>
  h(
    'div',
    {
      style: {
        colorScheme: scheme,
        inlineSize: '18rem',
        maxInlineSize: '100%',
        paddingBottom: '10rem',
        position: 'relative',
      },
    } as HTMLAttributes<HTMLDivElement>,
    h(
      Menu.Fold,
      { open: true },
      h(Select.Button, { 'aria-label': label }, ...button as never[]),
      // Drawn in place: Select.List is a popover, shown only once opened.
      h(
        Menu,
        {
          mod: 'below',
          role: 'listbox',
          className: 'Select_List',
          'aria-label': list,
        },
        ...options as never[],
      ),
    ),
  )

/** Every control in a row at one size, each as tall as the others whatever
 * it is: a Field, both Selects, both Buttons and an IconButton. A
 * part holding smaller ones re-points --control-height to --control-small. */
let controls = (height?: string) =>
  h(
    'div',
    { style: { '--control-height': height } } as HTMLAttributes<
      HTMLDivElement
    >,
    row(
      h(Field, { placeholder: 'Filter apps…', 'aria-label': 'Filter apps' }),
      h(
        Select,
        { defaultValue: 'recent', 'aria-label': 'Sort' },
        options('Recent', 'Name'),
      ),
      h(
        Menu.Fold,
        {},
        h(
          Select.Button,
          { 'aria-label': 'Change space: Studio' },
          logo,
          h(Select.Value, {}, 'Studio'),
        ),
      ),
      h(Button, { type: 'button' }, 'Save'),
      h(Button, { type: 'button', mod: 'go' }, 'Invite a friend'),
      h(IconButton, { of: plus, label: 'Add an app' }),
    ),
  )

/** Closed and open, beside every other control at each size, as the space
 * switcher, bare, and light and dark. */
export let specimens = (): Specimen[] => [
  [
    'Select',
    h(
      Select,
      { defaultValue: 'recent', 'aria-label': 'Sort' },
      options(
        'Recent',
        'Name',
        'Most used',
      ),
    ),
  ],
  [
    'Native select',
    h('select', { 'aria-label': 'Sort' }, options('Recent', 'Name')),
  ],
  ['Every control', controls()],
  ['Every control, small', controls('var(--control-small)')],
  [
    'Select.Button, a space',
    h(
      Menu.Fold,
      {},
      h(
        Select.Button,
        { 'aria-label': 'Change space: Studio' },
        logo,
        h(Select.Value, {}, 'Studio'),
      ),
    ),
  ],
  ['Select, open', open()],
  ['Select, open, dark', open('dark')],
  [
    'Select, open, spaces',
    open(
      'light',
      [logo, h(Select.Value, {}, 'Studio')],
      spaces,
      'Change space: Studio',
      'Spaces',
    ),
  ],
  [
    'Space picker with a scrollable list',
    h(
      Menu.Fold,
      { style: { maxInlineSize: '18rem', paddingBottom: '11rem' } },
      h(
        Select.Button,
        { 'aria-label': 'Change space: Studio' },
        h(Select.Value, {}, 'Studio'),
      ),
      h(
        Menu,
        {
          mod: 'below',
          role: 'listbox',
          className: 'Select_List',
          'aria-label': 'Sample spaces',
          style: { '--menu-height': '10rem' },
        },
        ['Home', 'Craft & Concept', 'Recipes', 'Studio', 'Workshop', 'Garden']
          .map((name) =>
            h(
              Select.Option,
              { key: name, 'aria-selected': name == 'Home' },
              space(name, ''),
            )
          ),
      ),
    ),
  ],
  [
    'Select, closed, dark',
    h(
      'div',
      { style: { colorScheme: 'dark' } } as HTMLAttributes<HTMLDivElement>,
      h(
        Select,
        { defaultValue: 'name', 'aria-label': 'Sort' },
        options(
          'Recent',
          'Name',
        ),
      ),
    ),
  ],
  [
    'Select, disabled',
    h(Select, { disabled: true, 'aria-label': 'Sort' }, options('Recent')),
  ],
  [
    'Select-bare',
    h(
      Select,
      { mod: 'bare', defaultValue: 'open', 'aria-label': 'Status' },
      options('Open', 'Done'),
    ),
  ],
]
