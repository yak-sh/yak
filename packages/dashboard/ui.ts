/** The dashboard's kit and its specimens, the browser-safe ./ui plugin facet.
 * @module */
import { createElement as h } from 'react'
// @ts-types="@yaks/ui/lucide"
import Bell from 'lucide/dist/esm/icons/bell.mjs'
// @ts-types="@yaks/ui/lucide"
import Bot from 'lucide/dist/esm/icons/bot.mjs'
// @ts-types="@yaks/ui/lucide"
import LogOut from 'lucide/dist/esm/icons/log-out.mjs'
import type { Kit } from '@yaks/ui'
import { beside, Icon } from '@yaks/ui/parts'
import { Sidebar } from './Sidebar.ts'

let here = beside(import.meta.url)

let shown = (id: string, collapsed: boolean) =>
  h(
    'div',
    { className: 'Sidebar_Stage' },
    h(Sidebar, {
      id,
      brand: { mark: h(Icon, { of: Bot }), name: 'Workspace' },
      home: `#${id}`,
      label: 'Example menu',
      fold: { collapsed, back: `#${id}`, action: `#${id}` },
      sections: [{
        id: `${id}-places`,
        label: 'Places',
        heading: true,
        items: [
          { href: `#${id}`, label: 'Updates', icon: Bell, current: true },
          {
            href: `#${id}-team`,
            label: 'A team whose name is longer than the side is wide',
            icon: Bot,
            across: { slug: 'team', count: 3 },
          },
          { href: `#${id}-lists`, label: 'Lists', icon: Bot, count: 12 },
        ],
      }, {
        id: `${id}-empty`,
        label: 'Apps',
        heading: true,
        items: [],
        empty: 'No apps yet.',
      }],
      footer: [{
        id: `${id}-account`,
        label: 'Account',
        items: [{ href: `#${id}-out`, label: 'Sign out', icon: LogOut }],
      }],
    }),
  )

export let kits: Record<string, Kit> = {
  dashboard: {
    Sidebar: {
      Component: Sidebar,
      css: here('./Sidebar.css'),
      description:
        'The side of a signed-in app: its brand, places and fold to a rail. A layer under the page on a phone.',
      sheet: () => ({ Sidebar_Paper: { col: true, gap: true } }),
      specimens: () => [
        ['Sidebar', shown('guide-sidebar', false)],
        ['Sidebar-rail', shown('guide-sidebar-rail', true)],
      ],
    },
  },
}
