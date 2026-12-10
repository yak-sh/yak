// The Operator's side: its spaces, Updates, apps and settings, at the
// page's left as on the settings pages, and folded to its icons by the same
// press (talk-beside.ts holds what is beside the conversation). Sidebar owns
// their drawing.
import { createElement as h } from 'react'
import { Sidebar } from './sidebar.ts'
import { icons } from '@yaks/platform/icons'
import {
  aboutPath,
  countOf,
  sideParts,
  type SideView,
} from '@yaks/platform/side-parts'
import type { Env } from './env.ts'
import type { Space } from '@yaks/platform/directory-types'
import type { Who } from './session.ts'
import type { Beside } from './operator-page.ts'
import { spaceHost, url } from '@yaks/platform/host'
import {
  ADMIN,
  chatPath,
  dashboardPath,
  logoPath,
  managePath,
  talkPath,
} from '@yaks/platform/routes'

export { aboutPath }

export let talkSide = (
  env: Env,
  space: Space,
  who: Who,
  beside: Beside,
  at: { current: string[]; plus: number; app?: string; here: string },
) => {
  let owner = who.role == 'owner'
  // `updates` is the space's Updates, `all` every space's, and `dashboard`
  // its Dashboard.
  let views = ['updates', 'all', 'dashboard', 'tasks']
  let reading = at.current.some((c) => views.includes(c))
  let open = at.current.find((c) => c && !views.includes(c)) ?? 'new'
  let view: SideView = {
    person: who.person ?? '',
    here: {
      slug: space.slug,
      title: space.title,
      owner,
      own: false,
      operator: space.operator,
      logo: logoPath(space),
    },
    talk: {
      space: space.eid,
      open,
      app: at.app,
      all: at.current.includes('all'),
      at: `https://${spaceHost(env, space.slug)}`,
      here: at.here,
    },
    ...beside.waiting ? { counts: Object.fromEntries(beside.waiting) } : {},
  }
  let parts = sideParts(view, beside.spaces ?? [], beside.apps ?? [])
  return h(Sidebar, {
    base: url(env),
    home: dashboardPath(space.slug),
    label: 'Menu',
    view: who.person ? view : undefined,
    fold: { collapsed: !!beside.panes?.collapsed, back: at.here },
    personal: parts.personal,
    space: {
      picker: parts.picker,
      sections: [
        {
          id: 'side-operator',
          label: space.operator,
          items: [
            {
              href: dashboardPath(space.slug),
              current: at.current.includes('dashboard'),
              icon: icons['layout-grid'],
              label: 'Dashboard',
              names: 'Dashboard',
            },
            {
              href: chatPath(space.slug),
              current: !reading && !at.app,
              icon: icons['message-circle'],
              label: space.operator,
            },
            {
              href: talkPath('tasks', space.slug),
              current: at.current.includes('tasks'),
              icon: icons['list-checks'],
              label: 'Tasks',
              names: 'Tasks',
            },
            {
              href: talkPath('updates', space.slug),
              current: at.current.includes('updates'),
              icon: icons.bell,
              label: 'Updates',
              names: 'Updates',
              across: {
                slug: space.slug,
                count: countOf(beside.waiting, space.slug),
                plus: at.plus,
              },
            },
          ],
        },
        parts.apps!,
        {
          id: 'side-settings',
          label: 'Settings',
          // Manage is the space's settings; a member who does not own it
          // has its Operator's alone.
          items: [{
            href: managePath(owner ? 'apps' : 'operator', space.slug),
            icon: icons['sliders-horizontal'],
            label: 'Manage',
            names: owner ? 'Apps' : 'Operator',
            // The Operator's settings, kept ready as Manage's side keeps
            // them (desk-sidebar.ts).
            ready: !owner || undefined,
          }],
        },
      ],
    },
    footer: beside.admin
      ? [{
        id: 'side-admin',
        label: 'Platform',
        items: [{ href: ADMIN, icon: icons.shield, label: 'Admin' }],
      }]
      : undefined,
  })
}
