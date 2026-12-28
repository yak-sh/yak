/**
 * A space's Dashboard at the space's own address (`<space>.yaks.app/`), for a
 * member who may change a space with no home app. Saved to a home screen it
 * opens its apps in its own window, since they answer at the same address.
 *
 * The server draws it whole. The live Dashboard's page graph reaches every
 * space a person has, so its door stays at the apex: here any app of the space
 * could use it as whoever is visiting.
 *
 * @module
 */
import { type Host, url } from '@yaks/platform/host'
import {
  chatPath,
  dashboardPath,
  managePath,
  talkPath,
} from '@yaks/platform/routes'
import { Chip, Chips } from '@yaks/ui/parts'
import { createElement as h, type ReactNode } from 'react'
import { appGrid, opened } from './dashboard-view.ts'
import { run } from './page-presentation.ts'
import type { ListedApp } from './space-apps.ts'
import { FROM_HOME } from './way-home.ts'

/** What it draws: the space, and the apps this member may open. */
export type SpaceHome = {
  space: { slug: string; title: string; operator: string }
  apps: ListedApp[]
  /** The picture a phone keeps for it. */
  icon: string
}

/** What the page holds under its title. */
export let spaceHomeView = (
  { space, apps }: SpaceHome,
  env: Host = {},
): ReactNode[] => {
  let { slug, title, operator } = space
  let link = (path: string, says: string) =>
    h(Chip, { key: path, href: url(env, path) }, says)
  return [
    h('h1', { key: 'title' }, title || slug),
    apps.length
      ? h(
        'section',
        { key: 'apps', 'aria-label': 'Apps' },
        appGrid('', apps.toSorted(opened)),
      )
      : h(
        'p',
        { key: 'none' },
        `No apps in ${title || slug} yet. Ask ${operator} to make one.`,
      ),
    h(
      Chips,
      { key: 'links', as: 'nav', 'aria-label': 'Work on this space' },
      link(chatPath(slug), `Chat with ${operator}`),
      link(talkPath('updates', slug), 'Updates'),
      link(managePath('settings', slug), 'Settings'),
      link(dashboardPath(slug), 'Full Dashboard'),
    ),
    h(
      'div',
      { key: 'mark', hidden: true },
      run(`try { sessionStorage.setItem('${FROM_HOME}', '1') } catch {}`),
    ),
  ]
}
