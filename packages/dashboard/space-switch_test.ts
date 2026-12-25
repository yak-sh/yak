import { mint } from '@yaks/graph'
import { equal, test } from '@yaks/testing'
import { switchPage } from './space-switch.ts'

let id = mint()
let original = { slug: 'recipes', eid: mint() }
let copy = { slug: 'kitchen', eid: mint(), installed: { of: original.eid } }
let renamed = {
  slug: 'cookbook',
  eid: mint(),
  installed: { of: original.eid },
}
let unrelated = { slug: 'recipes', eid: mint() }
let target = { slug: 'grove', owner: true, apps: [copy] }
let member = { ...target, owner: false }
let reserved = { ...target, slug: 'yak' }
let cases: [
  string,
  Parameters<typeof switchPage>[0],
  Parameters<typeof switchPage>[1],
  string,
][] = [
  ['Operator', { href: '/ada/operator' }, target, '/grove/operator'],
  ['reserved space chat', { href: '/ada/operator' }, reserved, '/manage/yak'],
  ['conversation', { href: `/ada/operator/${id}` }, target, '/grove/operator'],
  [
    'app matched by slug',
    { href: '/ada/operator?app=recipes', app: original },
    { ...target, apps: [copy, unrelated] },
    '/grove/operator?app=recipes',
  ],
  [
    'copy of the original, with a different slug',
    { href: `/ada/operator/${id}?app=recipes`, app: original },
    target,
    '/grove/operator?app=kitchen',
  ],
  [
    'two copies of the same original',
    { href: '/ada/operator?app=kitchen', app: copy },
    { ...target, apps: [renamed] },
    '/grove/operator?app=cookbook',
  ],
  [
    'from a copy back to its original',
    { href: '/manage/yak?app=kitchen', app: copy },
    { ...target, apps: [original] },
    '/grove/operator?app=recipes',
  ],
  [
    'app absent',
    { href: '/ada/operator?app=recipes', app: original },
    { ...target, apps: [] },
    '/grove/operator',
  ],
  ['Dashboard', { href: '/ada' }, target, '/grove'],
  ['Updates', { href: '/ada/updates' }, target, '/grove/updates'],
  ['All Updates', { href: '/updates?in=ada' }, target, '/updates?in=grove'],
  [
    'Match round',
    { href: `/ada/matches?round=${id}` },
    target,
    '/grove/matches',
  ],
  ['App version', { href: '/ada/versions/recipes/4' }, target, '/grove'],
  [
    'Connections detail',
    { href: `/manage/ada/connections#${id}` },
    target,
    '/manage/grove/connections',
  ],
  [
    'Member Manage',
    { href: '/manage/ada/people' },
    member,
    '/manage/grove/operator',
  ],
  ['New app', { href: '/manage/ada/new' }, target, '/manage/grove/apps'],
  [
    'Account',
    { href: '/manage/account/profile?space=ada' },
    target,
    '/manage/account/profile?space=grove',
  ],
]

for (
  let view of [
    'apps',
    'operator',
    'people',
    'connections',
    'visits',
    'selling',
    'billing',
    'domains',
    'settings',
    'trash',
  ]
) {
  cases.push([
    view,
    { href: `/manage/ada/${view}` },
    target,
    `/manage/grove/${view}`,
  ])
}
for (let [name, current, space, path] of cases) {
  test(`switch spaces from ${name}`, () =>
    equal(switchPage(current, space), path))
}
