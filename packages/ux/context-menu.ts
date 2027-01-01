/**
 * What can be done with an item, and the menu that offers it. An item's
 * actions are declared once, beside what draws that kind of item (an app's
 * beside its tile, @yaks/dashboard/app-tile `appActions`), as data: a label
 * and what a press does. The item's menu (`ActionMenu`) and its own buttons
 * (`actionProps`) are drawn from the same declaration, so they cannot drift.
 *
 * An item opens its menu (`menuOf`) by a right-click, a long press on a touch
 * screen anywhere but its words and links (those stay the phone's to select
 * and share), the menu key or Shift+F10 while it holds the focus, and its ⋯
 * (`Menu.More`). The menu is @yaks/ui's `Menu.Context`, a popover: Escape and
 * a press elsewhere close it, the arrow keys walk its items, and the focus
 * goes back to the item. The page's script binds it all once
 * (./context-menu-browser.ts `contextMenus`). A menu need not be on the page
 * until it is wanted (`WANTED`).
 *
 * A press does one of:
 * - `href`: opens a page, in a new tab with `tab`;
 * - `opens`: opens the dialog (a popover) of that id on the page;
 * - `submits`: sends the form of that id on the page, as its own button
 *   would, with the name and value of `sends` where the button carries one;
 * - `copy`: puts the words on the clipboard;
 * - `link`: puts a link on the clipboard, a path made whole against the page;
 * - `share`: hands a link to the device's share sheet, or copies it where
 *   there is none;
 * - `data`: marks the press with data attributes the page's own script
 *   answers, as it answers the item's own button (the friends dock's
 *   `data-dock-friend`).
 *
 * ```ts
 * import { actionProps, moved, opensMenu } from '@yaks/ux/context-menu'
 * import { equal } from '@yaks/testing'
 *
 * equal(opensMenu({ key: 'ContextMenu', shiftKey: false }), true)
 * equal(opensMenu({ key: 'F10', shiftKey: true }), true)
 * equal(opensMenu({ key: 'F10', shiftKey: false }), false)
 * // Three items: down from the last wraps to the first; End to the last.
 * equal(moved('ArrowDown', 2, 3), 0)
 * equal(moved('ArrowUp', 0, 3), 2)
 * equal(moved('End', 0, 3), 2)
 * equal(moved('Enter', 1, 3), undefined)
 * // A press the page's own script answers wears its marks.
 * equal(actionProps({ label: 'Message', data: { 'dock-friend': 'bo' } }), {
 *   as: 'button',
 *   type: 'button',
 *   'data-dock-friend': 'bo',
 * })
 * ```
 *
 * @module
 */
import { createElement as h, Fragment, type ReactNode, useContext } from 'react'
import { Rendered } from '@yaks/react/rendered'
import { type MenuEntity, menuEntity } from '@yaks/render/component'
export type { MenuEntity } from '@yaks/render/component'
import { Icon } from '@yaks/ui/Icon'
import { IconButton } from '@yaks/ui/parts'
import { Menu } from '@yaks/ui/Menu'
import type { IconNode } from 'lucide'
// @ts-types="@yaks/ui/lucide"
import Ellipsis from 'lucide/dist/esm/icons/ellipsis.mjs'

import { ITEM } from './context-menu-keys.ts'
export {
  HOLD,
  ITEM,
  moved,
  opensMenu,
  SLOP,
  WANTED,
} from './context-menu-keys.ts'

/** One thing a person can do with an item. */
export type Action = {
  label: string
  href?: string
  /** Whether to open a new tab. Omit to use the page's link behavior. */
  tab?: boolean
  opens?: string
  submits?: string
  /** The name and value a press sends with the form it `submits`. */
  sends?: [string, string]
  copy?: string
  link?: string
  share?: string
  /** Data attributes, without their `data-`, the page's script answers. */
  data?: Record<string, string>
  /** It leads to the Operator with this item, so its menu adds no Ask. */
  asks?: boolean
  /** It loses something: drawn last, after a rule, in the danger ink. */
  danger?: boolean
  icon?: IconNode
}

/** An item's actions by name, in the order its menu offers them; a name
 * whose action the page cannot offer is left undefined. */
export type Actions = Record<string, Action | undefined>

/** The props an item wears to open the menu `id`. */
export let menuOf = (id: string): Record<string, string> => ({ [ITEM]: id })

/** The props of a button or link that does `a`: an `href` for a link, the
 * rest for a `button`. A menu's items and an item's own buttons both wear
 * them. */
export let actionProps = (a: Action): Record<string, unknown> =>
  a.href
    ? {
      as: 'a',
      href: a.href,
      ...a.tab === true ? { target: '_blank', rel: 'noopener' } : {},
      ...a.tab === false ? { target: '_self' } : {},
    }
    : a.submits
    ? {
      as: 'button',
      type: 'submit',
      form: a.submits,
      ...a.sends ? { name: a.sends[0], value: a.sends[1] } : {},
    }
    : {
      as: 'button',
      type: 'button',
      ...a.opens ? { popovertarget: a.opens } : {},
      ...a.copy != null ? { 'data-copy': a.copy } : {},
      ...a.link != null ? { 'data-link': a.link } : {},
      ...a.share != null ? { 'data-share': a.share } : {},
      ...Object.fromEntries(
        Object.entries(a.data ?? {}).map(([k, v]) => [`data-${k}`, v]),
      ),
    }

// What can be offered: those the page left undefined drop out, the ones that
// lose something go last.
let offered = (actions: Actions) => {
  let all = Object.values(actions).filter((a): a is Action => !!a)
  return [all.filter((a) => !a.danger), all.filter((a) => a.danger)]
}

type Offer = {
  id: string
  label: string
  actions: Actions
  /** Defaults to the entity being rendered. Supply the subject directly
   * for a list of rows drawn together by one renderer, or null where the
   * item has its own way to ask the Operator, so its menu adds no Ask. */
  entity?: MenuEntity | null
  /** A page spanning several spaces can name each item's own Operator. */
  operator?: string
}

let usePopup = ({ id, label, actions, entity, operator }: Offer) => {
  let eid = useContext(Rendered)
  if (entity === undefined && eid) entity = { eid, title: label }
  let [safe, danger] = offered(actions)
  if (safe.some((a) => a.asks)) entity = undefined
  if (!safe.length && !danger.length && !entity) return null
  let item = (a: Action) =>
    h(
      Menu.Item,
      {
        key: a.label,
        role: 'menuitem',
        mod: a.danger ? 'danger' : undefined,
        ...actionProps(a),
      },
      a.icon ? h(Icon, { of: a.icon }) : null,
      a.label,
    )
  return h(
    Menu.Context,
    {
      id,
      'aria-label': label,
      ...entity && menuEntity(entity),
      'data-menu-operator': operator,
      'data-ask-only': !safe.length && !danger.length ? '' : undefined,
    },
    safe.map(item),
    safe.length && danger.length ? h(Menu.Rule, { role: 'separator' }) : null,
    danger.map(item),
  )
}

/** The item's menu, `id`, offering `actions` on right-click or long press. */
export let ActionMenu = (props: Offer): ReactNode => usePopup(props)

type Trigger = { id: string; label: string; as?: typeof Menu.More }

/** The item's ⋯, opening its menu `id`. Use MoreMenu when drawing both. */
export let MoreButton = ({ id, label, as }: Trigger): ReactNode => {
  let trigger = {
    type: 'button',
    popoverTarget: id,
    'aria-haspopup': 'menu',
    'aria-expanded': 'false',
    'aria-label': label,
  }
  return as
    ? h(IconButton, { ...trigger, as, of: Ellipsis, label: 'More' })
    : h(
      Menu.More,
      { ...trigger, 'data-tip': 'More' },
      h(Icon, { of: Ellipsis }),
    )
}

/** An item's menu and its ⋯ together. A title bar can supply its own
 * button with `as`. Neither appears without an item to offer. */
export let MoreMenu = (
  { as, triggerLabel, ...props }: Offer & {
    as?: typeof Menu.More
    triggerLabel?: string
  },
): ReactNode => {
  let menu = usePopup(props)
  return menu && h(
    Fragment,
    null,
    h(MoreButton, { as, id: props.id, label: triggerLabel ?? props.label }),
    menu,
  )
}
