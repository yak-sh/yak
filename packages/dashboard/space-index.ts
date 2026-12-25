/**
 * A space's front door (`<space>.yaks.app/`): the apps whoever is asking may
 * open, and for a stranger the way in and what yaks.app is.
 *
 * @module
 */
import { Button, Card, Chip, Chips } from '@yaks/ui/parts'
import { type Host, url } from '@yaks/platform/host'
import type { MarkedApp } from '@yaks/platform/routes'
import { createElement as h, type ReactNode } from 'react'
import { home } from './page-presentation.ts'

// A space's front door shows the apps whoever is asking may open; account
// controls never enter it. A member who may change the space is sent to its
// Dashboard at the apex instead (apps.ts `index`).
/** The page's facts: whose space it is, the apps its visitor may open, and
 * who is asking. */
export type SpaceIndex = {
  space: string
  title: string
  apps: Listed[]
  warm?: string[]
  unlisted?: boolean
  role: string | null
  person: boolean
  build?: string
  signIn: string
}

/** An app as a space's pages list it. */
export type Listed = MarkedApp & {
  gallery?: string
  home?: boolean
  access?: string | null
}

/** What the page holds under its title. */
export let spaceIndexView = (at: SpaceIndex, env: Host = {}): ReactNode[] => {
  let mine = at.apps.length
    ? h(
      Chips,
      { as: 'nav', 'aria-label': `Apps in ${at.title || at.space}` },
      at.apps.map((a) =>
        h(
          Chip,
          { href: `/${a.slug}/` },
          a.title || a.slug,
          a.gallery ? h(Chip.Tag, null, a.gallery) : null,
        )
      ),
    )
    : null
  let pitch = at.person ? home(env) : [
    h('p', null, h(Button, { mod: 'go', href: at.signIn }, 'Sign in')),
    h(
      Card,
      {
        title: 'What is yaks.app?',
        subtitle:
          'Ask an assistant like Claude or ChatGPT to build a yaks app you can share with anyone.',
      },
      h('p', null, h('a', { href: at.build ?? url(env, '/') }, 'Build an app')),
    ),
  ]
  return [mine, pitch].flat()
}
