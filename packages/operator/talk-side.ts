// The side of the Operator's pages, from what their door read (./manage-reads.ts
// `beside`). What it holds is @yaks/dashboard/side-tree's, as on the settings
// pages (desk-pages.ts), and @yaks/dashboard/Sidebar draws it.
import { createElement as h } from 'react'
import type { El } from '@yaks/ui/parts'
import type { Counts } from '@yaks/dashboard/places'
import type { Picked } from '@yaks/dashboard/side-rows'
import type { Ways } from './operator-ways.ts'
import { Sidebar } from '@yaks/dashboard/Sidebar'
import { brand } from '@yaks/site/mascot'
import { sideTree } from '@yaks/dashboard/side-tree'
import type { Panes, Space } from '@yaks/platform/directory-types'
import type { Who } from '@yaks/platform/caller'
import { type Host, url } from '@yaks/platform/host'
import {
  homePath,
  logoPath,
  managePath,
  type MarkedApp,
} from '@yaks/platform/routes'

/** What the chat app's side holds beside every page of it, read by its door
 * (`Beside`): every space the person may open (its selector), the
 * apps of this one they may open, what they are called, whether they are
 * the platform's admin (tool.ts `admin`), and how to reach its Operator. */
export type Beside = {
  spaces?: (Picked & { eid: string })[]
  apps?: MarkedApp[]
  name?: string | null
  picture?: string
  admin?: boolean
  /** how the person keeps the panes: the side folded to its icons, the
   * aside put away (directory.ts `Panes`) */
  panes?: Panes
  /** every way to reach this Operator (operator-ways.ts `waysOf`) */
  ways?: Ways
  /** how many of the person's Updates wait on them in each space, where
   * they were read in time for the page (./manage-reads.ts `beside`): its badges
   * are drawn with them, as the page graph says them after */
  waiting?: Counts
  /** whether the platform takes sellers, and whether a support contract
   * covers a member's space, which Manage lists pages by */
  shops?: boolean
  support?: boolean
}

export let talkSide = (
  env: Host,
  space: Space,
  who: Who,
  beside: Beside,
  at: { current: string[]; plus: number; app?: string; here: string },
): El =>
  h(Sidebar, {
    brand: brand(url(env)),
    home: homePath(env, space.slug),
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
