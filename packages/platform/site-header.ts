/** The navigation shared by yaks.app's generated and request-rendered pages. @module */
import { createElement as h, type ReactElement, type ReactNode } from 'react'
import { WARM } from '@yaks/ui/ahead'
import { AppShell } from '@yaks/ui/parts'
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

export let SiteOpen = (): ReactElement<{ className: string; href: string }> =>
  h('a', { className: 'Nav_Link Nav_Open', href: MANAGE }, 'Open yaks.app')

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
      h('a', {
        className: 'Nav_Link Nav_SignIn',
        href: '/login',
        ...warmed('/login'),
        ...text('frame.nav.sign-in'),
      }),
      h(SiteOpen, null),
    ),
  )
}
