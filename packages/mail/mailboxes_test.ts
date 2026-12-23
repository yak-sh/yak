import { equal, test } from '@yaks/testing'
import { addressed, heldBy, mailedTo, type Place } from './mailboxes.ts'

let at = { domain: 'yaks.app', slug: /^[a-z0-9][a-z0-9-]{0,62}$/ }

test('an address spells a place before the directory is asked', () => {
  equal(addressed('Ada.Cookbook@yaks.app', at), {
    space: 'ada',
    app: 'cookbook',
  })
  equal(addressed('Clerk@Ada.Yaks.App', at), { space: 'ada', local: 'clerk' })
  equal(addressed('clerk@mail.ada.example', at), {
    host: 'mail.ada.example',
    local: 'clerk',
  })
  for (
    let nobody of [
      'a.b.c@yaks.app',
      'ada.@yaks.app',
      'Ada_Lovelace@yaks.app',
      'x@a.b.yaks.app',
      'nope',
    ]
  ) equal(addressed(nobody, at), null, nobody)
})

// A directory of one space, ada (once lovelace), with a front page, a
// cookbook (once recipes), an app in the trash, a domain aimed at the space
// and one aimed at the cookbook.
let ada: Place = { eid: 'ada' }
let apps: Record<string, Place> = {
  home: { eid: 'home' },
  cookbook: { eid: 'cookbook' },
  gone: { eid: 'gone', trashed: '2026-11-01' },
}
let former: Record<string, string> = { recipes: 'cookbook' }
let aimed: Record<string, Place | null> = {
  'ada.example': null,
  'cook.example': apps.cookbook,
}
let dir = {
  answering: (slug: string) =>
    Promise.resolve(['ada', 'lovelace'].includes(slug) ? ada : null),
  answeringApp: (_: Place, slug: string) =>
    Promise.resolve(apps[former[slug] ?? slug] ?? null),
  serves: (host: string) =>
    Promise.resolve(
      host in aimed
        ? { space: ada, app: aimed[host], host: { mail: { name: host } } }
        : null,
    ),
  home: () => Promise.resolve(apps.home),
}

test('an address lands where its hostname does on the web', async () => {
  // The app's eid, `ada` for the space's own mailbox, null for nobody's.
  let cases: [string, string | null][] = [
    ['ada.cookbook@yaks.app', 'cookbook'],
    ['cookbook@ada.yaks.app', 'cookbook'],
    ['cookbook@ada.example', 'cookbook'],
    ['cookbook@mail.ada.example', 'cookbook'],
    ['Ada@Yaks.App', 'ada'],
    ['clerk@ada.yaks.app', 'ada'],
    ['clerk@ada.example', 'ada'],
    ['clerk@mail.ada.example', 'ada'],
    ['john.doe@ada.example', 'ada'],
    // Every address at a hostname aimed at one app is that app.
    ['clerk@cook.example', 'cookbook'],
    ['anything@mail.cook.example', 'cookbook'],
    // A former slug answers, at the apex and on the subdomain.
    ['lovelace.recipes@yaks.app', 'cookbook'],
    ['recipes@lovelace.yaks.app', 'cookbook'],
    ['clerk@lovelace.yaks.app', 'ada'],
    // An app the apex names that the space has not got, or in the trash.
    ['ada.nothere@yaks.app', null],
    ['ada.gone@yaks.app', null],
    ['gone@ada.yaks.app', null],
    ['gone@ada.example', null],
    // Nobody's space, and a hostname nobody attached.
    ['clerk@bob.yaks.app', null],
    ['ana@example.com', null],
    ['ana@mail.example.com', null],
  ]
  for (let [address, held] of cases) {
    let box = await mailedTo(address, dir, at)
    equal(box ? (box.app?.eid ?? box.space.eid) : null, held, address)
  }
  equal((await mailedTo('clerk@ada.example', dir, at))?.custom, true)
  equal((await mailedTo('clerk@mail.ada.example', dir, at))?.custom, undefined)
})

test("the space's own mailbox is held by its home app", async () => {
  for (let to of ['ada@yaks.app', 'ada@ada.example']) {
    equal(await heldBy(to, 'home', dir, at), true, to)
    equal(await heldBy(to, 'cookbook', dir, at), false, to)
  }
  equal(await heldBy('cookbook@cook.example', 'cookbook', dir, at), true)
})
