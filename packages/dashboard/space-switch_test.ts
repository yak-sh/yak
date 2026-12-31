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
let target = { slug: 'ridge', owner: true, apps: [copy] }
let member = { ...target, owner: false }
let reserved = { ...target, slug: 'yak' }
let cases: [
  string,
  Parameters<typeof switchPage>[0],
  Parameters<typeof switchPage>[1],
  string,
][] = [
  ['Operator', { href: '/ada/operator' }, target, '/ridge/operator'],
  ['reserved space chat', { href: '/ada/operator' }, reserved, '/manage/yak'],
  ['conversation', { href: `/ada/operator/${id}` }, target, '/ridge/operator'],
  [
    'app matched by slug',
    { href: '/ada/operator?app=recipes', app: original },
    { ...target, apps: [copy, unrelated] },
    '/ridge/operator?app=recipes',
  ],
  [
    'copy of the original, with a different slug',
    { href: `/ada/operator/${id}?app=recipes`, app: original },
    target,
    '/ridge/operator?app=kitchen',
  ],
  [
    'two copies of the same original',
    { href: '/ada/operator?app=kitchen', app: copy },
    { ...target, apps: [renamed] },
    '/ridge/operator?app=cookbook',
  ],
  [
    'from a copy back to its original',
    { href: '/manage/yak?app=kitchen', app: copy },
    { ...target, apps: [original] },
    '/ridge/operator?app=recipes',
  ],
  [
    'app absent',
    { href: '/ada/operator?app=recipes', app: original },
    { ...target, apps: [] },
    '/ridge/operator',
  ],
  ['Dashboard', { href: '/ada' }, target, '/ridge'],
  ['Updates', { href: '/ada/updates' }, target, '/ridge/updates'],
  ['All Updates', { href: '/updates?in=ada' }, target, '/updates?in=ridge'],
  [
    'Match round',
    { href: `/ada/matches?round=${id}` },
    target,
    '/ridge/matches',
  ],
  ['App version', { href: '/ada/versions/recipes/4' }, target, '/ridge'],
  [
    'Connections detail',
    { href: `/manage/ada/connections#${id}` },
    target,
    '/manage/ridge/connections',
  ],
  [
    'Member Manage',
    { href: '/manage/ada/people' },
    member,
    '/manage/ridge/operator',
  ],
  ['New app', { href: '/manage/ada/new' }, target, '/manage/ridge/apps'],
  [
    'Account',
    { href: '/manage/account/profile?space=ada' },
    target,
    '/manage/account/profile?space=ridge',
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
    `/manage/ridge/${view}`,
  ])
}
for (let [name, current, space, path] of cases) {
  test(`switch spaces from ${name}`, () =>
    equal(switchPage(current, space), path))
}
