/**
 * A menu: `Menu.Item`s, one to a row, and a `Menu.Rule` between groups. The
 * items are buttons; what each does is the caller's, and so is where the
 * menu floats. `Menu.Popover` floats above clipping ancestors from a
 * `Menu.Fold` summary when the page binds `foldMenus`.
 * `Menu-below` opens under its summary, and `Menu-end` with it
 * runs back from the summary's right edge, for a trigger at the far side of a
 * row. `Menu_Summary-icon` is a summary that is a glyph alone, such as ⋯.
 *
 * `Menu.Context` is an item's own menu, what a right-click or a long press on
 * the item opens at the pointer, and its `Menu.More` (⋯) under it
 * (@yaks/ux/context-menu). It is a popover the browser closes on Escape and
 * on a press elsewhere.
 *
 * @module
 */

import type { Sheet } from './sheet.ts'
import { createElement as h, type HTMLAttributes } from 'react'
import { Surface } from './Surface.ts'
import { block, type Part, type Props } from './el.ts'
import type { Colors, Native, Specimen } from './theme.ts'

let Base = block(
  Surface.Raised,
  'Menu',
  {
    Trigger: 'button',
    Item: 'button',
    Rule: 'hr',
    List: 'div',
    Ask: 'p',
    Footer: 'div',
    Fold: 'details',
    Summary: 'summary',
    More: 'button',
  },
)

/** One menu surface, shared by floating actions and a summary's choices. */
export let Menu:
  & Part
  & Record<
    | 'Trigger'
    | 'Item'
    | 'Rule'
    | 'Ask'
    | 'Footer'
    | 'Fold'
    | 'Popover'
    | 'Context'
    | 'More'
    | 'Summary',
    Part
  > = Object.assign(
    ({ children, ...props }: Props) =>
      h(Base, props, h(Base.List, { 'data-arrive': '' }, children)),
    Base,
    {
      Popover: ({ mod, ...props }: Props) =>
        h(Menu, {
          ...props,
          mod: [mod].flat().concat('popover'),
          popover: 'manual',
        }),
      Context: ({ mod, ...props }: Props) =>
        h(Menu, {
          role: 'menu',
          ...props,
          mod: [mod].flat().concat('popover'),
          popover: 'auto',
        }),
    },
  )

/** What it is, in a line. */
export let description =
  'Things to do, one to a row, with a rule between groups.'

/** An item is a row of its own, as it is in a browser. */
export let sheet = (c: Colors): Sheet => ({
  Menu_Item: { block: true },
  Menu_Ask: { block: true, fg: c.muted },
  Menu_Footer: { block: true },
  'Menu_Item-hover': { bg: c.card },
  'Menu_Item-danger': { fg: c.negative },
  Menu_Rule: { fg: c.border2 },
})

let { Trigger, Item, Rule } = Menu

/** An item on a phone is a row of the sheet its menu opens as. */
export let native = (c: Colors): Native => ({
  Menu_Item: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 12,
    minHeight: 48,
    paddingVertical: 8,
    paddingHorizontal: 0,
    backgroundColor: 'transparent',
    color: c.text,
    fontSize: 16,
    fontWeight: '400',
  },
  'Menu_Item-danger': { color: c.negative },
})

/** Two groups, one item under the pointer, and a dangerous one. */
export let specimens = (): Specimen[] => [
  [
    'Menu Fold, Summary, Ask, Footer',
    h(
      Menu.Fold,
      { open: true },
      h(Menu.Summary, {}, 'Change'),
      h(
        Menu,
        {},
        h(Menu.Ask, {}, 'Choose an action'),
        h(Item, { type: 'button' }, 'Open'),
        h(Rule, {}),
        h(Menu.Footer, {}, h(Item, { type: 'button' }, 'New')),
      ),
    ),
  ],
  [
    'Menu Fold-fit, in a column',
    h(
      'div',
      { style: { display: 'grid' } } as HTMLAttributes<HTMLDivElement>,
      h(
        Menu.Fold,
        { mod: 'fit' },
        h(Menu.Summary, {}, 'Snooze'),
        h(Menu, { mod: 'below' }, h(Item, { type: 'button' }, 'Tomorrow')),
      ),
    ),
  ],
  [
    'Menu-below',
    h(
      'div',
      {
        style: {
          inlineSize: '18rem',
          maxInlineSize: '100%',
          paddingBottom: '4rem',
        },
      } as HTMLAttributes<HTMLDivElement>,
      h(
        Menu.Fold,
        { open: true },
        h(Menu.Summary, {}, 'Actions'),
        h(Menu, { mod: 'below' }, h(Item, { type: 'button' }, 'Copy link')),
      ),
    ),
  ],
  [
    'Menu-below Menu-end, Summary-icon',
    h(
      'div',
      {
        style: {
          display: 'flex',
          justifyContent: 'flex-end',
          paddingBottom: '6rem',
        },
      } as HTMLAttributes<HTMLDivElement>,
      h(
        Menu.Fold,
        { open: true },
        h(Menu.Summary, {
          mod: 'icon',
          'aria-label': 'Actions',
          'data-tip': 'Actions',
        }, '⋯'),
        h(
          Menu,
          { mod: ['below', 'end'] },
          h(Item, { type: 'button' }, 'Edit data'),
          h(Item, { type: 'button' }, 'Visits'),
        ),
      ),
    ),
  ],
  [
    'Menu button: press ⋯ to open its menu and again to close it',
    h(
      'div',
      {
        style: { display: 'flex', paddingBottom: '9rem' },
      } as HTMLAttributes<HTMLDivElement>,
      h(
        Menu.Fold,
        {},
        h(Menu.Summary, {
          mod: 'icon',
          'aria-label': 'Actions',
          'data-tip': 'Actions',
        }, '⋯'),
        h(
          Menu,
          { mod: 'below' },
          h(Item, { type: 'button' }, 'Open'),
          h(Item, { type: 'button' }, 'Copy link'),
          h(Item, { type: 'button' }, 'Rename'),
          h(Rule, {}),
          h(Item, { type: 'button', mod: 'danger' }, 'Move to trash'),
        ),
      ),
    ),
  ],
  [
    'Menu Popover',
    h(
      Menu.Fold,
      {},
      h(Menu.Summary, {}, 'Change space'),
      h(
        Menu.Popover,
        {},
        h(
          Item,
          { type: 'button' },
          'Centreville Schools and Community Programs',
        ),
        h(Item, { type: 'button' }, 'Pemwick Township'),
      ),
    ),
  ],
  [
    'Menu Context, More: right-click the row, touch and hold it, or press ⋯',
    h(
      'div',
      {
        // @yaks/ux/context-menu's `menuOf`, which this kit cannot import.
        'data-context-menu': 'guide-context-menu',
        tabIndex: 0,
        style: {
          display: 'flex',
          alignItems: 'center',
          justifyContent: 'space-between',
          gap: '.5rem',
          maxInlineSize: '22rem',
          padding: '.35rem .35rem .35rem .75rem',
          border: '1px solid var(--border)',
          borderRadius: 'var(--radius)',
        },
      } as HTMLAttributes<HTMLDivElement>,
      h('span', {}, 'Recipe box'),
      h(Menu.More, {
        type: 'button',
        popovertarget: 'guide-context-menu',
        'aria-haspopup': 'menu',
        'aria-expanded': 'false',
        'aria-label': 'More for Recipe box',
        'data-tip': 'More',
      }, '⋯'),
      h(
        Menu.Context,
        { id: 'guide-context-menu', 'aria-label': 'Recipe box' },
        h(Item, { type: 'button', role: 'menuitem' }, 'Open'),
        h(Item, { type: 'button', role: 'menuitem' }, 'Copy link'),
        h(Item, { type: 'button', role: 'menuitem' }, 'Ask Robin'),
        h(Item, { type: 'button', role: 'menuitem' }, 'Rename'),
        h(Rule, { role: 'separator' }),
        h(
          Item,
          { type: 'button', role: 'menuitem', mod: 'danger' },
          'Move to trash',
        ),
      ),
    ),
  ],
  [
    'Context menu with a scrollable list',
    h(
      'div',
      null,
      h(
        Menu.More,
        {
          type: 'button',
          popovertarget: 'guide-long-menu',
          'aria-label': 'Open long menu',
          'aria-haspopup': 'menu',
          'data-tip': 'Open long menu',
        },
        '⋯',
      ),
      h(
        Menu.Context,
        {
          id: 'guide-long-menu',
          'aria-label': 'Project actions',
          style: { '--menu-height': '10rem' },
        },
        [
          'Open',
          'Copy link',
          'Rename',
          'Duplicate',
          'Download',
          'Pin',
          'Share',
          'Move',
          'Archive',
        ].map(
          (label) =>
            h(Item, { key: label, type: 'button', role: 'menuitem' }, label),
        ),
      ),
    ),
  ],
  [
    'Menu-float',
    h(
      Menu,
      { mod: 'float', style: { position: 'relative' } },
      h(Item, { type: 'button' }, 'Copy'),
    ),
  ],
  [
    'Menu, Trigger, Item, Item-hover, Rule, Item-danger',
    h(
      Menu,
      {},
      h(Trigger, { type: 'button' }, 'a moment ago'),
      h(Item, { type: 'button' }, 'open here'),
      h(Item, { type: 'button', mod: 'hover' }, 'copy link'),
      h(Rule, {}),
      h(Item, { type: 'button', mod: 'danger' }, 'delete'),
    ),
  ],
]
