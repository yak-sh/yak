/** The navigation shared by yaks.app's generated and request-rendered pages. @module */
import { createElement as h, type ReactElement, type ReactNode } from 'react'
import { WARM } from '@yaks/ui/ahead'
// @ts-types="@yaks/ui/lucide"
import ScanSearch from 'lucide/dist/esm/icons/scan-search.mjs'
// @ts-types="@yaks/ui/lucide"
import Search from 'lucide/dist/esm/icons/search.mjs'
import { AppShell, Button, IconButton } from '@yaks/ui/parts'
import { MANAGE } from './routes.ts'

let NAV = [
  ['/#how', 'how'],
  ['/gallery', 'gallery'],
  ['/pricing', 'pricing'],
  ['/docs', 'docs'],
]

let HOME_NAV = [
  ['/gallery', 'gallery'],
  ['#cost', 'pricing'],
  ['/docs', 'docs'],
]

// Each page the nav leads to is kept at the edge for a stranger, where few
// visit it, so a page that warms its links (`warmAhead`) asks for it before a
// press waits for it to be drawn. A section of this page is no page to warm.
let warmed = (href: string) => href.includes('#') ? {} : { [WARM]: href }

/** What a person signed in reads where Sign in and Sign up are: the button to
 * their Dashboard, the page `/manage` opens. */
export let SiteDashboard = (): ReactElement =>
  h(Button, { mod: 'go', className: 'Nav_Open', href: MANAGE }, 'Dashboard')

/** The title bar carries a page filter into site search, when present. */
export let SearchButton = (
  { besideFilter = false }: { besideFilter?: boolean },
): ReactNode =>
  h(IconButton, {
    of: besideFilter ? ScanSearch : Search,
    label: 'Search everywhere (/)',
    'data-jump': '',
    'aria-label': 'Search everywhere',
    'aria-haspopup': 'dialog',
    'aria-keyshortcuts': 'Meta+K Control+K /',
  })

export let SiteHeader = (
  { path, sections, mark, text, attr }: {
    path?: string
    sections?: string[]
    mark?: ReactNode
    text: (key: string) => { children: ReactNode }
    attr: (name: string, key: string) => Record<string, string>
  },
): ReactElement => {
  let home = path == '/'
  let links = sections
    ? HOME_NAV.filter(([href]) =>
      !href.startsWith('#') || sections.includes(href.slice(1))
    )
    : NAV
  return h(
    AppShell.Bar,
    { className: 'Top' },
    h(
      'a',
      {
        className: 'Top_Name',
        href: '/',
        'aria-current': home ? 'page' : undefined,
        ...attr('aria-label', 'frame.top.home'),
      },
      home ? null : mark,
      h('span', text('frame.top.name')),
    ),
    h(
      'nav',
      { className: 'Nav', ...attr('aria-label', 'frame.nav.label') },
      ...links.map(([href, key]) =>
        h('a', {
          key,
          className: 'Nav_Link',
          href,
          'aria-current': href == path ? 'page' : undefined,
          ...warmed(href),
          ...text(`frame.nav.${home && key == 'how' ? 'how-home' : key}`),
        })
      ),
      h(SearchButton, null),
      h('a', {
        className: 'Nav_Link Nav_SignIn',
        href: '/login',
        ...warmed('/login'),
        ...text('frame.nav.sign-in'),
      }),
      // The sign-in card is the sign-up one: "Sign in or sign up".
      h(Button, {
        mod: 'go',
        className: 'Nav_SignUp',
        href: '/login',
        ...warmed('/login'),
        ...text('frame.nav.sign-up'),
      }),
      h(SiteDashboard, null),
    ),
  )
}
