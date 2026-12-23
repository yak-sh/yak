// The side of the Operator's pages, from what their door read (manage.ts
// `beside`). What it holds is @yaks/platform/side-tree's, as on the settings
// pages (desk-pages.ts), and @yaks/dashboard/Sidebar draws it.
import { createElement as h } from 'react'
import { Sidebar } from '@yaks/dashboard/Sidebar'
import { brand } from '@yaks/platform/mascot'
import { aboutPath } from '@yaks/platform/side-parts'
import { sideTree } from '@yaks/platform/side-tree'
import type { Env } from './env.ts'
import type { Space } from '@yaks/platform/directory-types'
import type { Who } from './session.ts'
import type { Beside } from './operator-page.ts'
import { url } from '@yaks/platform/host'
import { dashboardPath, logoPath, managePath } from '@yaks/platform/routes'

export { aboutPath }

export let talkSide = (
  env: Env,
  space: Space,
  who: Who,
  beside: Beside,
  at: { current: string[]; plus: number; app?: string; here: string },
) =>
  h(Sidebar, {
    brand: brand(url(env)),
    home: dashboardPath(space.slug),
    label: 'Menu',
    fold: {
      collapsed: !!beside.panes?.collapsed,
      back: at.here,
      action: managePath('profile'),
    },
    ...sideTree(env, { ...beside, person: who.person ?? undefined }, {
      here: {
        slug: space.slug,
        title: space.title,
        owner: who.role == 'owner',
        own: false,
        operator: space.operator,
        logo: logoPath(space),
      },
      space: space.eid,
      at: at.here,
      current: at.current,
      app: at.app,
      plus: at.plus,
    }),
  })
