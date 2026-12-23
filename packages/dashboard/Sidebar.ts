/**
 * The sidebar of a signed-in app: its brand, the sections of lines a host
 * offers it (places.ts) and the control folding it to a rail. A pure view:
 * what is the host's arrives as data.
 *
 * @module
 */
import { createElement as h, type ReactNode } from 'react'
import type { IconNode } from 'lucide'
// @ts-types="@yaks/ui/lucide"
import PanelLeftClose from 'lucide/dist/esm/icons/panel-left-close.mjs'
// @ts-types="@yaks/ui/lucide"
import PanelLeftOpen from 'lucide/dist/esm/icons/panel-left-open.mjs'
// @ts-types="@yaks/ui/lucide"
import X from 'lucide/dist/esm/icons/x.mjs'
import { Button, Form, Icon, IconButton, layer, SideNav } from '@yaks/ui/parts'
import { FIRST_PAINT, HOLD } from '@yaks/ui/navigate'
import { fitScript } from '@yaks/ux/fit-list'
import { sidebarScript } from '@yaks/ux/sidebar'
import { CLASSES } from '@yaks/ui/interaction'
import { type Section, section } from './places.ts'

/** What a sidebar draws. */
export type Sidebar = {
  /** The app's mark and name, at the head of the side. */
  brand: { mark: ReactNode; name: string }
  /** Where the brand leads. */
  home: string
  /** The menu's id, `menu` unless a page draws more than one. */
  id?: string
  label: string
  /** What a host hears on the side: the presses and drags on its lines. */
  on?: Record<string, unknown>
  personal?: Section
  /** A side drawn again in the browser as the person's spaces and apps
   * change (the host's browser code), and what it needs to. */
  view?: { person: string }
  space?: { picker: ReactNode; sections: Section[] }
  sections?: Section[]
  footer?: Section[]
  /** The control folding the side to a rail: its form posts to `action`
   * which way to draw it (`sidebar`) and the page to answer with (`back`). */
  fold?: { collapsed: boolean; back: string; action: string }
}

let worded = (words: string) => h('span', { className: 'Sidebar_Label' }, words)
let glyph = (of: IconNode) => h(Icon, { of })

let fold = (at: NonNullable<Sidebar['fold']>, id: string) => {
  let said = at.collapsed ? 'Expand the sidebar' : 'Collapse the sidebar'
  return h(
    Form,
    {
      className: 'Sidebar_Fold',
      method: 'post',
      action: at.action,
      'data-side': '',
      'data-show': 'Expand the sidebar',
      'data-hide': 'Collapse the sidebar',
    },
    h(Form.Hidden, {
      name: 'sidebar',
      value: at.collapsed ? 'open' : 'collapsed',
    }),
    h(Form.Hidden, { name: 'back', value: at.back }),
    h(IconButton, {
      type: 'submit',
      className: 'Sidebar_Folder',
      of: PanelLeftClose,
      closed: PanelLeftOpen,
      label: said,
      'aria-label': said,
      'aria-controls': id,
      'aria-expanded': String(!at.collapsed),
    }),
  )
}

// At a phone's width the side is a layer under the page, at the left, which
// the page slides aside to uncover.
let Slides = layer('aside', 'left', 'under')

/** The sidebar as `at` describes it. */
export let Sidebar = (at: Sidebar): ReactNode => {
  let id = at.id ?? 'menu'
  let draw = (s: Section) => section(s, !!at.fold?.collapsed)
  // A list fitted to the side's height needs its script; one with none has
  // nothing to run, and a terminal would print it.
  let fits = at.fold ||
    [at.personal, ...at.space?.sections ?? [], ...at.sections ?? []]
      .some((s) => s?.fit)
  return h(
    SideNav.Edge,
    {
      as: Slides,
      className: at.fold?.collapsed ? 'Sidebar Sidebar-rail' : 'Sidebar',
      id,
      'data-swipe': '',
      'data-sidebar': at.fold ? at.view?.person ?? '' : undefined,
      [CLASSES]: 'Sidebar-rail SideNav-rail SideNav_Link-on Shell-shut',
      'aria-label': at.label,
      'data-side-view': at.view ? JSON.stringify(at.view) : undefined,
      ...at.on,
    },
    h(
      'div',
      { className: 'Sidebar_Scroll', 'data-fit-scroll': '' },
      h(
        'div',
        { className: 'Sidebar_Paper' },
        h(
          'div',
          { className: 'Sidebar_Top' },
          h(
            'a',
            {
              className: 'Sidebar_Brand',
              'data-tip': at.brand.name,
              href: at.home,
              [HOLD]: '',
            },
            at.brand.mark,
            worded(at.brand.name),
          ),
          at.fold ? fold(at.fold, id) : null,
          h(
            Button,
            { className: 'Sidebar_Close', href: '#', 'data-pane': '' },
            glyph(X),
            'Close',
          ),
        ),
        at.personal ? draw(at.personal) : null,
        at.space
          ? h(
            'div',
            { className: 'Sidebar_Space' },
            h('div', { className: 'Sidebar_Whose' }, at.space.picker),
            at.space.sections.map(draw),
          )
          : null,
        at.sections?.map(draw),
        at.footer?.length
          ? h(
            'div',
            { className: 'Sidebar_Foot' },
            h(SideNav.Rule, { className: 'Sidebar_Rule' }),
            at.footer.map(draw),
          )
          : null,
        // The apps list fitted as it is drawn, so the first paint shows
        // the side as it stays (@yaks/ux/fit-list).
        at.fold &&
          h('script', {
            [FIRST_PAINT]: '',
            dangerouslySetInnerHTML: { __html: sidebarScript() },
          }),
        fits &&
          h('script', { dangerouslySetInnerHTML: { __html: fitScript() } }),
      ),
    ),
  )
}
