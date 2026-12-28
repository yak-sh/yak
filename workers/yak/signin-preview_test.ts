import { test } from '@yaks/testing'
import { assertEquals } from '@std/assert'
import type { Directory } from './directory.ts'
import type { App, Space } from '@yaks/platform/directory-types'
import { app, space } from '../../packages/directory/testing.ts'
import { linked } from '@yaks/identity/signin-preview'
import { shotOf } from '@yaks/gallery/app-picture'
import { installAt } from '@yaks/platform/routes'

// A directory holding the space `grove`, its front page `home` and its app
// `ledger`, and the picture each app's card shows.
let grove = (
  over: {
    home?: Partial<App>
    ledger?: Partial<App>
    publicName?: boolean
  } = {},
) => {
  let at = space({
    slug: 'grove',
    title: 'Grove Church',
    publicName: over.publicName,
  })
  let home = app({ slug: 'home', home: true, title: 'Welcome', ...over.home })
  let ledger = app({ slug: 'ledger', title: 'Secret ledger', ...over.ledger })
  let dir = {
    space: (slug: string) => Promise.resolve(slug == 'grove' ? at : null),
    routing: (_: Space, slug?: string | null) =>
      Promise.resolve({ app: slug == 'ledger' ? ledger : null, home }),
    live: () => Promise.resolve([home, ledger]),
  } as unknown as Directory
  return (path: string) =>
    linked(
      {},
      path,
      dir,
      (_, a) => Promise.resolve(`/pictures/${a.slug}`),
      shotOf,
    )
}

test('a space whose landing page hides its name is not named by a link to it', async () => {
  let hidden = { access: 'private' } as const
  let preview = grove({ home: hidden, ledger: hidden })
  for (
    let path of [
      '/grove',
      '/grove?blocker=need-taxes',
      'https://grove.yaks.app/',
      'https://grove.yaks.app/ledger/',
    ]
  ) {
    let of = await preview(path)
    assertEquals(/Grove/.test(`${of?.title} ${of?.description}`), false, path)
  }
})

test('a private page names its space and the kind of page, never what is in it', async () => {
  let preview = grove({
    publicName: true,
    home: { access: 'private' },
    ledger: { access: 'private' },
  })
  for (
    let [path, title] of [
      ['/grove?blocker=need-taxes', 'A to-do for Grove Church'],
      ['/grove?blockers', 'To-dos for Grove Church'],
      ['/grove', 'Grove Church'],
      [
        '/grove/operator/15ae7fb4-dc03-48f8-b3b6-31a62133ccf9',
        'A conversation in Grove Church',
      ],
      [
        '/grove/operator?attachment=need-taxes&file=0',
        'A file from a conversation in Grove Church',
      ],
      ['/manage/grove/connections', 'Connections for Grove Church'],
      ['/manage/connections?space=grove', 'Connections for Grove Church'],
      ['https://grove.yaks.app/ledger/', 'An app in Grove Church'],
      ['/grove/app/ledger/', 'An app in Grove Church'],
      ['https://grove.yaks.app/', 'An app in Grove Church'],
      ['/manage/unknown/connections', 'Connections'],
      ['https://unknown.yaks.app/ledger/', 'An app on yaks.app'],
    ]
  ) {
    let of = await preview(path)
    assertEquals(of?.title.replace(/ · yaks\.app$/, ''), title, path)
    assertEquals(of?.image, undefined, path)
    for (let word of ['Secret', 'taxes', '15ae7fb4', 'Welcome', 'unknown']) {
      assertEquals(`${of?.title} ${of?.description}`.includes(word), false)
    }
  }
})

test('an app strangers may open is named, and pictured or the space is by its front page', async () => {
  let open = grove({ ledger: { access: 'public' } })
  let of = await open('https://grove.yaks.app/ledger/settings')
  assertEquals(of?.title, 'Secret ledger in Grove Church · yaks.app')
  assertEquals(of?.image, '/pictures/ledger')
  let todo = await open('/grove?blocker=need-taxes')
  assertEquals(todo?.title, 'A to-do for Grove Church · yaks.app')
  assertEquals(todo?.image, '/pictures/home')
  let shut = grove({ home: { access: 'private' } })
  assertEquals((await shut('/grove?blockers'))?.image, undefined)
})

let noPicture = () => Promise.resolve('')

test('install links use only a current public offer and its allowed picture', async () => {
  for (let access of ['public', 'private'] as const) {
    let offered = { app: app({ access }), space: space() }
    let dir = {
      offered: (name: string) =>
        Promise.resolve(name == 'recipes' ? offered : null),
    } as Directory
    let preview = await linked(
      {},
      '/install?name=recipes',
      dir,
      noPicture,
      shotOf,
    )
    assertEquals(preview?.title, 'Recipe box · yaks.app')
    assertEquals(preview?.description, offered.app.published?.about)
    assertEquals(
      preview?.image,
      access == 'public' ? shotOf(offered.space, offered.app) : undefined,
    )
    assertEquals(
      (await linked({}, '/install?name=unknown', dir, noPicture, shotOf))
        ?.title,
      'Make your own copy · yaks.app',
    )
  }
})

test('an install link names the app a copy is of, free unless it is sold', async () => {
  let copyOf = async (over: Parameters<typeof app>[0], back = false) => {
    let offered = { app: app(over), space: space() }
    let dir = {
      offered: (name: string) =>
        Promise.resolve(name == 'recipes' ? offered : null),
    } as Directory
    return (await linked(
      {},
      installAt('recipes', back),
      dir,
      noPicture,
      shotOf,
    ))
      ?.copy
  }
  let shown = shotOf(space(), app())
  assertEquals(await copyOf({}), {
    title: 'Recipe box',
    image: shown,
    free: true,
  })
  // Pressed for on a listing, the copy is made as they come back (install.ts).
  assertEquals((await copyOf({}, true))?.pressed, true)
  assertEquals(await copyOf({ access: 'private' }), {
    title: 'Recipe box',
    image: undefined,
    free: true,
  })
  assertEquals(
    (await copyOf({
      published: { ...app().published!, price: { cents: 500, interval: null } },
    }))?.free,
    false,
  )
  assertEquals(
    await copyOf({ trashed: { at: '2026-09-02', by: 'ada' } }),
    undefined,
  )
})
