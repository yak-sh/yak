// The frame a signed-in page of yaks.app stands in, the Operator's chat and
// the settings pages alike: the kit's `Shell`, holding the side (sidebar.ts)
// beside the page's column and whatever panes the page sets beside that, each
// the window's height. The column is the page's bar over its body, which
// scrolls. The bar names the page and holds its tools, and its Menu opens the
// side where the window has no room for it; a page that names itself in a
// head of its own (`headed`) shows the bar only there.
//
// A page with something to keep at its right (the conversation's helpers and
// lists) hands it in as its `aside`, and the frame holds it the same way on
// every page: a pane beside the column, so the page centers in the width left
// beside it. The title bar's toggle puts it away and the page centers in
// the whole width. Whether it is put away is the person's, kept on
// their row (`desk_aside{shut}`) as the side's fold is, so it holds on every
// page and device. Narrower than a laptop the pane is one press away: the
// bar's button opens it over the page, and Close goes back.
//
// What differs between pages is handed in: the side's title and Back
// are its own (sidebar.ts `Sidebar`), and the panes beside are the page's.
//
// A signed-in person's page holds yaks.app's side-car at the window's corner
// (@yaks/platform/sidecar-view): their friends one press away, and on a page
// of a space what an owner must still set up there, whose slot names the
// space (@yaks/platform/blockers-view), both drawn from the tab's page graph.
import {
  Children,
  cloneElement,
  createElement as h,
  isValidElement,
  type ReactNode as Kids,
} from 'react'
import {
  Button,
  el,
  Form,
  Head,
  Icon,
  Layer,
  Loading,
  Shell,
  Skip,
  Stack,
  Toolbar,
  withContents,
} from '@yaks/ui/parts'
import { ACCOUNT, ADMIN, MANAGE, managePath } from '@yaks/platform/routes'
import { FRAME, TITLE } from '@yaks/ui/navigate'
import { OWN, SCROLL } from '@yaks/web/picture'
import { SearchButton } from '@yaks/platform/site-header'
import { icons } from '@yaks/platform/icons'
import type { DockView } from '@yaks/platform/friends-dock-view'
import { sidecarView } from '@yaks/platform/sidecar-view'
import type { SidecarFold } from '@yaks/ux/sidecar-fold'
import { blockersSlot, type BlockersView } from '@yaks/platform/blockers-view'
import { acrossBadge } from './sidebar.ts'
import type { Across } from '@yaks/platform/side-parts'

/** The bar's page-specific controls, cleared with the title in a kept shell. */
export let pageParts = (kids: Kids, defaults: Record<string, unknown> = {}) =>
  Children.toArray(kids).map((kid) =>
    isValidElement(kid)
      ? cloneElement(kid, { ...defaults, ...kid.props as object, [OWN]: '' })
      : kid
  )

/** Where the aside is, which the bar's button opens where it has no room. */
export let ASIDE = 'aside'

let AsideBody = withContents(el('div', 'Frame_AsideBody'))

/** What a page keeps at its right: its name in a sentence, what the bar's
 * button wears (its icon unless the page says more), the button's optional
 * description, what the panel holds, whether the person keeps it
 * put away and how wide they dragged it (px, else the page's own width), the
 * page a press on its toggle comes back to, and whether it stands hidden,
 * for a view of the page shown later (talk-views.ts). */
export type Aside = {
  label: string
  mark?: Kids
  description?: string
  content: Kids
  shut?: boolean
  width?: number
  back: string
  hidden?: boolean
}

/** A Manage page's frame (@yaks/ui/navigate `FRAME`): the paths whose pages
 * it stands for, the line over their title, the title (else what the pressed
 * link names its page), and what shows under it until the page comes. */
export type DeskFrame = {
  paths: string[]
  eyebrow?: Kids
  title?: string
  content?: Kids
}

/** The template a press on a link to one of `at.paths` draws at once, a
 * Manage page's head over its content, in `body` where the page it stands on
 * has no `Desk_Body` of its own to draw into (the Operator's). */
export let deskTemplate = (
  at: DeskFrame,
  opts: { class?: string; body?: boolean } = {},
) => {
  let kids = [
    h(Head.Page, {
      key: 'head',
      className: 'Desk_Head',
      eyebrow: at.eyebrow,
      title: h('span', { [TITLE]: '' }, at.title),
    }),
    h(
      Shell.Content,
      {
        key: 'content',
        as: Stack,
        className: ['Desk_Content', opts.class].filter(Boolean).join(' '),
      },
      at.content,
    ),
  ]
  return h(
    'template',
    { key: at.paths[0], [FRAME]: at.paths.join(' ') },
    opts.body ? h(Stack, { className: 'Desk_Body' }, kids) : kids,
  )
}

/** What a press on a link to one of the person's own pages draws at once,
 * from any signed-in page, while its page comes. A page held for a newer
 * deploy loads the next one whole, and a press from Billing to Friends showed
 * nothing for 217 ms until that document painted. */
export let accountFrame: DeskFrame = {
  paths: [`${MANAGE}/${ACCOUNT}`],
  eyebrow: 'Your account',
  content: h(Loading, { state: 'account' }),
}

/** What a press on a link to the platform's admin pages draws at once, from
 * an admin page or from the Operator's side, while the page reads the
 * directory: from the Operator a press on Admin showed nothing for 560 ms
 * until that document came. */
export let adminFrame: DeskFrame = {
  paths: [ADMIN],
  eyebrow: 'Admin',
  content: h(Loading, { state: 'admin' }),
}

/** The layout (pages.ts `shell`) of a page drawn in the frame. */
export let FRAMED = 'Framed'

/** What opens the side where it is folded away: a phone's Menu, its icon
 * shown and its word heard, so the bar's title has the room, wearing the
 * person's Updates waiting across their spaces where the side counts them,
 * since the side's own badges are out of sight behind it. The count is worn
 * on the button's corner, taking no room of the bar's: it comes after the
 * page (operator-page.ts streams it without), and the title beside it stays
 * where it was first drawn. */
let menu = (updates?: Across) =>
  h(
    Button,
    {
      className: 'Frame_Menu',
      href: '#menu',
      'data-pane': '',
      'data-tip': 'Menu',
    },
    h(Icon, { of: icons.menu }),
    h('span', { className: 'Frame_MenuWord' }, 'Menu'),
    updates ? acrossBadge(updates, undefined, 'corner') : null,
  )

// The title bar's toggle keeps the desktop choice on the person's row.
let toggle = (at: Aside) => {
  let show = `Show the ${at.label}`
  let hide = `Hide the ${at.label}`
  let said = at.shut ? show : hide
  return h(
    Shell.AsideFold,
    {
      as: Form,
      className: 'Frame_AsideFold',
      method: 'post',
      action: managePath('profile'),
      'data-side': '',
      'data-show': show,
      'data-hide': hide,
    },
    h(Form.Hidden, {
      name: 'aside',
      value: at.shut ? 'open' : 'shut',
    }),
    h(Form.Hidden, { name: 'back', value: at.back }),
    h(
      Button,
      {
        type: 'submit',
        className: 'Frame_AsideFolder',
        'data-tip': said,
        'aria-label': said,
        'aria-controls': ASIDE,
        'aria-expanded': String(!at.shut),
      },
      h(Icon, { of: icons['panel-right-close'], className: 'Frame_AsideShut' }),
      h(
        'span',
        { className: 'Frame_AsideUnshut' },
        at.mark ?? h(Icon, { of: icons['panel-right-open'] }),
      ),
    ),
  )
}

// The aside's edge, which the person drags, or moves with the arrow keys, to
// resize it (@yaks/ux/resize), the width kept on their row as its fold is.
let grip = (at: Aside) =>
  h(Shell.Grip, {
    className: 'Frame_Grip',
    role: 'separator',
    tabindex: 0,
    'aria-orientation': 'vertical',
    'aria-label': `Resize the ${at.label}`,
    'aria-controls': ASIDE,
    'aria-valuenow': at.width,
    'data-tip': 'Drag to resize, double-click to reset',
    'data-resize': 'left',
    'data-resize-action': managePath('profile'),
    'data-resize-name': 'aside_width',
  })

// On narrow windows the same slot opens and closes an overlay.
let asideTools = (at: Aside) =>
  h(
    'div',
    { className: 'Frame_AsideTools', hidden: at.hidden || undefined },
    h(
      Shell.AsideOpen,
      {
        as: Button,
        href: `#${ASIDE}`,
        className: 'Frame_AsideOpen',
        'data-pane': '',
        'data-aside-open': '',
        'data-tip': at.description ?? `Open the ${at.label}`,
        'aria-label': `Open the ${at.label}`,
        'aria-description': at.description,
        'aria-controls': ASIDE,
        'aria-expanded': 'false',
      },
      at.mark ?? h(Icon, { of: icons['panel-right'] }),
    ),
    h(
      Shell.AsideClose,
      {
        as: Button,
        href: '#',
        className: 'Frame_AsideClose',
        'data-pane': '',
        'aria-controls': ASIDE,
        'aria-expanded': 'true',
      },
      h(Icon, { of: icons.x }),
      'Close',
    ),
    toggle(at),
  )

export let frame = (at: {
  side: Kids
  // before the title: the way back out of a page zoomed in from another
  back?: Kids
  title: Kids
  // whose it is, under the title, where the page says
  sub?: Kids
  // the Updates the side counts, which Menu wears where the side is behind it
  updates?: Across
  // Search controls the body or, on a page with several views, its own view.
  search?: Kids
  // Page actions and tabs follow search, before the aside toggle.
  tools?: Kids
  // the page names itself in its own head, so the bar shows only on a phone
  headed?: boolean
  // the page lies on a sheet, a card, rather than the floor
  sheet?: boolean
  content: Kids
  contentScroll?: 'end'
  // what the page keeps at its right, beside the column
  aside?: Aside
  // panes beside the column, after the aside
  beside?: Kids
  // the page's own names for the frame
  class?: string
  // where the skip link goes, and what it says
  skip?: [string, string]
  // whose friends the page holds over it, for a signed-in person's page
  friends?: DockView
  sidecar?: SidecarFold
  // the space whose blockers the page holds a slot for, and whose tab it is
  blockers?: BlockersView
}) => {
  let [to, said] = at.skip ?? ['#content', 'Skip to content']
  return [
    h(Skip, { href: to }, said),
    h(
      Shell,
      {
        mod: [at.sheet && 'sheet', at.aside?.shut && 'shut'],
        className: ['Frame', at.headed && !at.aside && 'Frame-headed', at.class]
          .filter(Boolean).join(' '),
      },
      at.side,
      h(
        Shell.Main,
        { as: Layer.Cover, className: 'Frame_Column' },
        // On a phone the column slides aside to show the side under it, and
        // a press on what still shows of it closes the side.
        h(Layer.Shut, {
          href: '#',
          'data-pane': '',
          tabindex: -1,
          'aria-hidden': 'true',
        }),
        h(
          Toolbar,
          { className: 'Frame_Bar' },
          menu(at.updates),
          at.back,
          h(
            Toolbar.Text,
            { className: 'Frame_Heading' },
            h(
              Toolbar.Title,
              {
                as: at.headed ? 'span' : undefined,
                [TITLE]: '',
                [OWN]: '',
              },
              at.title,
            ),
            at.sub
              ? h(Toolbar.Sub, { className: 'Frame_Sub', [OWN]: '' }, at.sub)
              : null,
          ),
          pageParts(at.search, { controls: 'content' }),
          h(SearchButton, { besideFilter: !!at.search }),
          at.tools,
          at.aside ? asideTools(at.aside) : null,
        ),
        h(
          Shell.Body,
          {
            className: 'Frame_Body',
            id: 'content',
            tabindex: '-1',
            [SCROLL]: at.contentScroll ?? '0',
            [OWN]: '',
          },
          at.content,
        ),
      ),
      at.aside ? grip(at.aside) : null,
      at.aside
        ? h(
          Shell.Aside,
          {
            id: ASIDE,
            className: 'Frame_Aside',
            'aria-label': at.aside.label,
            'data-swipe': '',
            hidden: at.aside.hidden || undefined,
            style: at.aside.width
              ? { '--shell-aside': `${at.aside.width}px` }
              : undefined,
          },
          h(
            AsideBody,
            { [OWN]: '' },
            at.aside.content,
          ),
        )
        : null,
      at.beside,
    ),
    at.blockers ? blockersSlot(at.blockers) : null,
    at.friends ? sidecarView(at.friends, at.sidecar) : null,
  ]
}
