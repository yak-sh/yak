import { equal, ok, test } from '@yaks/testing'
import { listed, ranked } from '@yaks/ux/jump'
import { parseHTML } from 'linkedom'
import { renderToStaticMarkup } from 'react-dom/server'
import { pageDestinations } from './jump-pages.ts'
import { page as agents, viewAt } from './agents_fixture_test.ts'
import { page as connections } from './connections_fixture_test.ts'
import { friendsView } from './friends-view.ts'
import { page as operator } from './operator-settings_fixture_test.ts'
import {
  page as payment,
  paymentRows,
  paymentShown,
} from './payment_fixture_test.ts'
import { donationFunds } from './payment-view.ts'
import { page as people } from './people_fixture_test.ts'
import { profileView } from './profile-view.ts'
import { page as space, spaceView } from './space-pages_fixture_test.ts'

let ada = {
  slug: 'ada',
  title: 'Garden',
  owner: true,
  own: true,
  operator: 'Ash',
}
let team = { slug: 'gallery', title: 'Gallery', owner: false, own: false }
let at = { spaces: [ada, team], admin: false, signedIn: true, shops: true }

test('members find their Operator and tasks without receiving owner or admin pages', () => {
  let items = pageDestinations(at)
  let hrefs = items.map((i) => i.href)
  equal(items.find((i) => i.title == 'Ash')?.href, '/ada/operator')
  equal(
    items.find((i) => i.href == '/manage/ada/billing#plan')?.subtitle,
    'Garden',
  )
  ok(hrefs.includes('/manage/gallery/tasks'))
  ok(hrefs.includes('/manage/gallery/operator#alerts'))
  equal(hrefs.some((h) => h.startsWith('/manage/gallery/billing')), false)
  equal(hrefs.some((h) => h.startsWith('/admin/')), false)
  equal(hrefs.some((h) => h.endsWith('#your-first')), false)
})

test('account and space shortcuts name their location and remain searchable by slug', () => {
  let items = pageDestinations(at)
  let updates = items.filter((i) =>
    ['All updates', 'Updates'].includes(i.title)
  )
  equal(updates.map((i) => [i.group, i.subtitle]), [
    ['Page', 'Your account'],
    ['Page', 'Garden'],
    ['Page', 'Gallery'],
  ])
  equal(listed('ada', updates).map((i) => i.href), ['/ada/updates'])
  let pages = pageDestinations({ ...at, spaces })
  let find = (q: string) => ranked(q, listed(q, pages), { current: team.slug })
  let invitations = find('invite')
  equal(invitations.map((i) => [i.title, i.subtitle, i.href]), [
    ['Invite a friend', 'Your account', '/manage/account/invite'],
    ['Invite someone', 'Gallery', '/manage/gallery/people#invite-someone'],
  ])
  equal(find('invite garden')[0].href, '/manage/ada/people#invite-someone')
})

test('site search includes the admin directory and skips disabled sales', () => {
  let admin = pageDestinations({ ...at, admin: true, shops: false })
  ok(admin.some((i) => i.href == '/admin/sessions'))
  equal(admin.some((i) => i.href.startsWith('/manage/ada/selling')), false)
  equal(pageDestinations({ ...at, signedIn: false }), [])
})

let account = { name: 'Ada', email: 'ada@example.org', hidden: false }
let spaces = [ada, { ...team, owner: true }]
let pages: Record<string, string> = {
  '/manage/account/profile': renderToStaticMarkup(
    profileView({ person: 'ada', apex: 'yaks.app' }, account, spaces, [], []),
  ),
  '/manage/account/friends': renderToStaticMarkup(
    friendsView({ person: 'ada' }, account),
  ),
  '/manage/account/agents': agents(viewAt(), []).outerHTML,
  '/manage/ada/new': agents(viewAt('new'), []).outerHTML,
  '/manage/ada/people': people().root.outerHTML,
  '/manage/ada/connections': connections().outerHTML,
  '/manage/ada/settings': space().outerHTML,
  '/manage/ada/domains': space(spaceView('domains')).outerHTML,
  '/manage/ada/operator': operator().outerHTML,
  '/manage/ada/billing': payment(
    paymentShown(),
    paymentRows({
      allowances: {
        limits: {},
        budget: { spent: 0, held: 0, estimated: 0, limit: 1 },
        read: null,
      },
    }),
  ).outerHTML,
  '/manage/ada/selling': payment(
    paymentShown({ view: 'selling' }),
    paymentRows({
      selling: {
        state: 'none',
        house: false,
        linkable: false,
        provider: 'Paybox',
      },
    }),
  ).outerHTML + renderToStaticMarkup(donationFunds('Loading…')),
}
let rendered = new Map(
  Object.entries(pages).map(([path, html]) => [
    path,
    parseHTML(`<body>${html}</body>`).document,
  ]),
)

test('section results land on visible anchors, even with empty lists', () => {
  let found = new Set<string>()
  for (let { href } of pageDestinations({ ...at, spaces })) {
    let { hash, pathname } = new URL(href, 'https://yaks.app')
    if (!hash || !rendered.has(pathname)) continue
    found.add(pathname)
    let section = rendered.get(pathname)!.getElementById(hash.slice(1))
    ok(section && !section.closest('[hidden]'), href)
  }
  equal(found.size, rendered.size)
})
