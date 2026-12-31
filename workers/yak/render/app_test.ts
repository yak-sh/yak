// The library's row is a row of the kit's Rows, drawn by the registry's view.
// Exercise the served page and a mounted React host with the same data.

import { test } from '@yaks/testing'
import { assert, assertEquals } from '@std/assert'
import { createElement as h, type ReactNode } from 'react'
import { parseHTML } from 'linkedom'
import { entity } from '@yaks/react'
import { resolve } from '@yaks/render'
import { mount } from '../../../packages/react/test-dom.ts'
import { markup } from '@yaks/html'
import { desk } from '../desk-pages.ts'
import { app } from '@yaks/dashboard/app-tile'
import { registry, tile, vocab } from './mod.ts'
import { listedRows } from '@yaks/dashboard/space-apps'
import { appMark } from '@yaks/platform/routes'

type Listed = Parameters<typeof tile>[0]
let row = (node: ReactNode) => {
  let { document } = parseHTML(typeof node == 'string' ? node : markup(node))
  return document.querySelector('#apps > .Rows_Item') ??
    document.querySelector('.Rows_Item')!
}
let one = (a: Partial<Listed> = {}, around: Parameters<typeof tile>[1] = {}) =>
  row(tile({ eid: 'app-1', slug: 'recipes', title: 'Recipes', ...a }, around))
let signature = (root: Element): unknown => [
  root.localName,
  Object.fromEntries([...root.attributes].map((a) => [a.name, a.value])),
  root.textContent,
  [...root.children].map(signature),
]
let links = (root: Element) =>
  [...root.querySelectorAll('a')].map((a) => [
    a.textContent,
    a.getAttribute('href'),
  ])
let bundle = {
  entity: { eid: 'app-1' },
  app: { slug: 'recipes', access: 'private' },
  doc: { title: 'Recipes' },
  home: {},
}

test('app Tile resolves by component and draws the same row served and mounted', async () => {
  assertEquals(resolve(registry, bundle, 'List.Tile', vocab()), app)
  assertEquals(
    resolve(
      registry,
      { entity: bundle.entity, doc: bundle.doc },
      'Tile',
      vocab(),
    ),
    undefined,
  )
  let apps = [{
    eid: 'app-1',
    slug: 'recipes',
    title: 'Recipes',
    home: true,
    access: 'private',
    gallery: 'waiting for the gallery',
  }]
  let html = await desk({
    space: 'ada',
    apps,
    view: 'apps',
    spaceEid: 'space-ada',
    drawn: listedRows('person-ada', 'space-ada', apps),
  }).text()
  let served = row(html)
  assertEquals(served.querySelector('.Rows_Open')?.textContent, 'Recipes')
  assertEquals(links(served), [
    ['Recipes', 'https://ada.yaks.app/recipes/'],
    ['Edit', '/ada/operator?app=recipes#app'],
    ['Visits', '/manage/ada/visits#visits-recipes'],
  ])
  assertEquals(
    served.querySelector('.Rows_Mark img')?.getAttribute('src'),
    appMark('https://ada.yaks.app/recipes', {
      eid: 'app-1',
      slug: 'recipes',
      title: 'Recipes',
    }),
  )
  assertEquals(
    served.querySelector('.Rows_Main .Rows_Meta')?.textContent,
    'Members only · /recipes · Homepage · waiting for the gallery',
  )

  let Entity = entity({ registry, vocab: vocab(), store: () => bundle })
  let mounted = mount(h(Entity, {
    eid: 'app-1',
    view: 'List.Tile',
    gallery: 'waiting for the gallery',
    at: 'https://ada.yaks.app',
    editor: true,
    manage: '/ada/operator?app=recipes#app',
    trash: 'trash-app-app-1',
    rename: 'rename-app-app-1',
    visits: '/manage/ada/visits#visits-recipes',
  }))
  try {
    assertEquals(signature(mounted.root.firstElementChild!), signature(served))
  } finally {
    mounted.free()
  }
})

test('app Tile says in words who may use it and whether it is the homepage', () => {
  let words = {
    public: 'Anyone with the link',
    open: 'Anyone with the link can edit',
    friends: 'Members and friends',
    private: 'Members only',
  }
  for (let home of [false, true]) {
    for (
      let access of [null, 'public', 'open', 'friends', 'private'] as const
    ) {
      let root = one({ title: '', home, access }, {
        at: 'https://ada.yaks.app',
      })
      assertEquals(root.querySelector('.Rows_Open')?.textContent, 'recipes')
      assertEquals(
        root.querySelector('.Rows_Main .Rows_Meta')?.textContent,
        [access && words[access], '/recipes', home && 'Homepage']
          .filter(Boolean).join(' · '),
      )
      assertEquals(root.querySelector('[role=img]'), null)
    }
  }
})

test('app Tile says when it last changed, by whom where that was not the viewer, and its ⋯ only to whoever may edit', () => {
  let writers = new Map([['ada', 'Ada'], ['probe', 'probe for Ada']])
  let made = { at: '2026-01-01T00:00:00Z', by: 'probe' }
  let deployed = { at: '2026-02-01T00:00:00Z', by: 'ada' }
  let line = (stamps: object, me = 'ada') => {
    let root = one({}, { ...stamps, writers, me })
    let time = root.querySelector('.Rows_Main .Rows_Meta time')
    let text = root.querySelector('.Rows_Main .Rows_Meta')!.textContent!
    return [
      root.getAttribute('data-changed'),
      time?.getAttribute('datetime') ?? null,
      time ? text.replace(time.textContent!, 'WHEN') : text,
    ]
  }
  // Never deployed: when it was made, by the agent that made it.
  assertEquals(line({ made }), [
    made.at,
    made.at,
    '/recipes · changed WHEN by probe for Ada',
  ])
  // Last deployed by the viewer: theirs goes unsaid; to anyone else, named.
  assertEquals(line({ made, deployed }), [
    deployed.at,
    deployed.at,
    '/recipes · changed WHEN',
  ])
  assertEquals(
    line({ made, deployed }, 'bo')[2],
    '/recipes · changed WHEN by Ada',
  )
  assertEquals(line({}), ['', null, '/recipes'])
  assertEquals(one().querySelector('.Menu_More'), null)
  assert(one({}, { editor: true }).querySelector('.Menu_More'))
})

test('app Tile’s right-click menu, ⋯ and own link offer each action once', () => {
  let root = one({}, {
    at: 'https://ada.yaks.app',
    manage: '/ada/operator?app=recipes#app',
  })
  let menu = root.querySelector(`#${root.getAttribute('data-context-menu')}`)!
  assertEquals(
    [...menu.querySelectorAll('[role=menuitem]')].map((i) => [
      i.textContent,
      i.getAttribute('href') ?? i.getAttribute('data-link') ??
        i.getAttribute('data-share'),
    ]),
    [
      ['Edit', '/ada/operator?app=recipes#app'],
      ['Share', 'https://ada.yaks.app/recipes/'],
    ],
  )
  assertEquals(
    root.querySelector('.Rows_Open')?.getAttribute('href'),
    'https://ada.yaks.app/recipes/',
  )
  // Edit leads to the Operator, so the menu offers no second Ask.
  assertEquals(menu.hasAttribute('data-menu-entity'), false)
})

test('app Tile escapes every label and attribute once', () => {
  let text = '<script>"A&B\'s"</script>'
  let root = one(
    { slug: text, title: text, access: text, gallery: text },
    { rename: `rename-${text}`, editor: true },
  )
  assertEquals(
    root.querySelector('.Rows_Open')?.getAttribute('href'),
    `/${text}/`,
  )
  assertEquals(
    root.querySelector('[popovertarget^="rename-"]')?.getAttribute(
      'popovertarget',
    ),
    `rename-${text}`,
  )
  assertEquals(
    root.querySelector('img')?.getAttribute('src'),
    appMark(`/${text}`, { eid: 'app-1', slug: text, title: text }),
  )
  assertEquals(root.querySelector('.Rows_Open')?.textContent, text)
  assertEquals(
    root.querySelector('.Rows_Main .Rows_Meta')?.textContent,
    `/${text} · ${text}`,
  )
  assertEquals(root.querySelector('script'), null)
})
