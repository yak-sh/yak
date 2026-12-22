// The connector through the whole kernel (probe.ts `kernel`), by subject.
import {
  assert,
  assertEquals,
  assertRejects,
  assertStringIncludes,
} from '@std/assert'
import { test } from '@yaks/testing'
import {
  accepted,
  commandsOf,
  connector,
  fresh,
  kernel,
  letter,
  meta,
  owned,
  seed,
  signIn,
  txt,
  unique,
  vocabFile,
} from './probe.ts'
import type { Listed } from './tools.ts'
import { renamed } from './space_rename_fixture.ts'
import { stamp } from './directory.ts'

import { REACH, TAB_PERSON } from '@yaks/platform/page-graph'
import { settingsEid } from '@yaks/platform/space-pages'

test('the platform space can be renamed in Settings and keeps its admin seat and directory', async () => {
  let k = await fresh()
  let before = (await k.dir.platform())!
  let title = 'Platform settings'
  let edited = await k.at(k.host, `${REACH}/apply`, {
    method: 'POST',
    headers: {
      cookie: k.owner.cookie,
      [TAB_PERSON]: k.owner.person,
      'content-type': 'application/json',
    },
    body: JSON.stringify([{
      entity: { eid: settingsEid(before.eid) },
      spaceSettings: { space: before.eid, title },
    }]),
  })
  assertEquals(edited.status, 200, await edited.text())
  assertEquals((await k.dir.platform())?.title, title)

  let slug = 'moved-platform'
  let owner = connector(k, k.owner.cookie)
  await owner.tool('space_set', { space: before.slug, slug })
  let after = (await k.dir.platform())!
  assertEquals([after.eid, after.slug, after.tier], [before.eid, slug, 'plus'])
  assertEquals(await k.dir.role(after, k.owner.person), 'owner')
  assertEquals(
    (await k.dir.seat(after.eid, k.owner.person, true)).administrative,
    true,
  )

  let old = await k.at(`${before.slug}.yaks.app`, '/platform/?came=1')
  assertEquals(old.status, 301)
  assertEquals(
    old.headers.get('location'),
    `https://${slug}.yaks.app/platform/?came=1`,
  )
  assertEquals((await k.at(`${slug}.yaks.app`, '/platform/')).status, 404)
})

// Every app app_list answered as data, across its spaces.
let appsIn = (said: { value: unknown }) =>
  (said.value as { spaces: Listed[] }).spaces.flatMap((s) => s.apps)

// A notes app's words and its one command.
let NOTES = vocabFile({ note: { at: txt } }, {
  log_note: {
    description: 'Write a note',
    input: { at: txt },
    required: ['at'],
    apply: { note: { at: '$at' } },
  },
})

test('only a space owner or the platform admin inspects and retries held store writes', async () => {
  let k = await kernel()
  try {
    let slug = `review${crypto.randomUUID().slice(0, 8)}`
    let them = await seed(k, [{ slug, apps: ['notes'] }])
    let owner = connector(k, them.cookie)
    let guest = await k.account(`editor-${slug}@yaks.app`)
    await k.dir.stamp({
      entities: [{
        entity: { eid: crypto.randomUUID() },
        member: {
          space: them.eids[slug],
          person: guest.person,
          role: 'editor',
        },
      }],
    })
    let editor = connector(k, guest.cookie)
    for (
      let name of [
        'store_writes',
        'store_retry',
        'store_inspect',
      ]
    ) {
      let args = { space: slug, app: 'notes', seq: 1 }
      assertStringIncludes(
        (await assertRejects(() => editor.tool(name, args), Error)).message,
        `not an owner of ${slug}`,
      )
    }
    // A space owner/editor is not the platform admin. Trace control cannot
    // become a tenant-controlled recording/queue cost knob.
    for (let caller of [editor, owner]) {
      assertStringIncludes(
        (await assertRejects(() =>
          caller.tool('store_trace', {
            space: slug,
            app: 'notes',
            next: 1,
          }), Error)).message,
        'platform admin required',
      )
    }
    let target = { space: slug, app: 'notes' }
    await assertRejects(
      () => owner.tool('admin_store_inspect', target),
      Error,
      'platform admin required',
    )
    let platform = connector(k, k.owner.cookie)
    for (
      let [name, answer] of [
        ['app_errors', 'no open errors'],
        ['app_versions', 'has not been deployed'],
      ]
    ) {
      assertStringIncludes(await platform.tool(name, target), answer)
    }
    // With no seat, the platform admin acts as the space's owner (T-6877).
    await platform.tool('app_errors', { ...target, seen: ['all'] })
    for (let name of ['store_inspect', 'admin_store_inspect']) {
      assertEquals(
        await platform.narrow(
          name,
          target,
          '.result[0].output.value | has("physical")',
        ),
        true,
      )
    }
    await platform.tool('store_trace', { ...target, next: 1 })
    assertStringIncludes(
      await owner.tool('store_writes', { space: slug, app: 'notes' }),
      'no kept writes',
    )
    assertEquals(
      await owner.narrow(
        'store_inspect',
        { space: slug, app: 'notes' },
        '.result[0].output.value | has("physical")',
      ),
      true,
    )
  } finally {
    await k.stop()
  }
})

// A space's front page is a choice (T-32947), and one nobody makes by
// accident: no app claims the bare hostname by being made first (T-33040), so
// until app_set(home) says which, that address lists the apps a visitor may
// open. `home: false` puts it back to the list. Where the space's own address
// points is the owner's, like publishing and membership — an editor is
// refused.
test('the front page moves, and only the owner moves it', async () => {
  let k = await kernel()
  let frontSpace = unique('front45')
  try {
    let them = await seed(k, [{ slug: frontSpace, apps: ['first', 'second'] }])
    let agent = connector(k, them.cookie)
    // Released, so the list shows them to a stranger.
    for (let app of ['first', 'second']) {
      await agent.tool('app_deploy', { space: frontSpace, app })
    }
    let bare = () => k.at(`${frontSpace}.yaks.app`, '/', { redirect: 'manual' })
    // Which app the bare hostname IS, read off the store answering there —
    // the front page is served at that address, not redirected to. Nothing
    // is, yet: the list is.
    let front45 = async () => {
      let r = await k.at(`${frontSpace}.yaks.app`, '/api/graph')
      // The handle carries a key minted off the app's eid (directory.ts
      // `handle`), so what is asked here is which app answers, not the key.
      return r.status == 200
        ? String((await r.json()).db).replace(/\.[0-9a-f]+$/, '')
        : r.status
    }
    let was = await bare()
    assertEquals(was.status, 200)
    assertStringIncludes(await was.text(), 'href="/first/"')
    assertEquals(await front45(), 404)

    let said = await agent.tool('app_set', {
      space: frontSpace,
      app: 'second',
      home: true,
    })
    assertStringIncludes(said, 'the front page now')
    assertStringIncludes(said, `https://${frontSpace}.yaks.app/`)
    assertEquals(await front45(), `do:${frontSpace}/second`)

    // Said where the person reads what they have: the space's address opens
    // it, and that address is the app's own in the listing — as is its
    // mailbox, the bare space name for the same reason.
    let listing = await agent.answer('app_list', { space: frontSpace })
    assertStringIncludes(
      listing.text,
      `${frontSpace} — https://${frontSpace}.yaks.app/ opens second`,
    )
    assertStringIncludes(
      listing.text,
      `- second: https://${frontSpace}.yaks.app/ — public`,
    )
    let second = appsIn(listing).find((a) => a.slug == 'second')!
    assertEquals([second.home, second.mailbox], [
      true,
      `${frontSpace}@yaks.app`,
    ])
    // And the other one still stands at a path of its own: being the front
    // page is where an app is, so the listing says it by saying the address.
    assertStringIncludes(
      listing.text,
      `- first: https://${frontSpace}.yaks.app/first/ — public`,
    )

    // Cleared: both apps stand at their own addresses, and the space's own
    // address opens nothing.
    assertStringIncludes(
      await agent.tool('app_set', {
        space: frontSpace,
        app: 'second',
        home: false,
      }),
      'no longer the front page',
    )
    let none = await bare()
    assertEquals(none.status, 200)
    assertStringIncludes(await none.text(), 'href="/first/"')
    assertEquals(await front45(), 404)
    let cleared = await agent.answer('app_list', { space: frontSpace })
    assert(!cleared.text.includes(' opens '), cleared.text)
    assertEquals(appsIn(cleared).some((a) => a.home), false)

    let ann = await k.account(
      `ann-${crypto.randomUUID().slice(0, 8)}@yaks.app`,
    )
    await agent.tool('member_add', {
      space: frontSpace,
      email: ann.email,
      role: 'editor',
    })
    await accepted(k, ann.email, ann.cookie)
    assertStringIncludes(
      (await assertRejects(
        () =>
          connector(k, ann.cookie).tool('app_set', {
            space: frontSpace,
            app: 'first',
            home: true,
          }),
        Error,
      )).message,
      `not an owner of ${frontSpace}`,
    )
    let still = await bare()
    assertEquals(still.status, 200)
    await still.body?.cancel()
  } finally {
    await k.stop()
  }
})

// A space moves (T-34658). Jeff, on T-34656: "let's add space re-naming and we
// can use the former concept for now and keep them reserved". So: the space
// answers at its new subdomain, the old one redirects there with the path kept
// and stays reserved, and what the platform keeps for the space — the store
// each app is named by, the domain somebody else owns, the roster — never
// held the slug and so never moves.
test('a space moves at any time, and the name it leaves is free to take', async () => {
  let k = await kernel()
  try {
    await renamed(k)
  } finally {
    await k.stop()
  }
})

test('an address is forgotten, freed, and taken by another app', async () => {
  let k = await kernel()
  let ada47 = unique('ada47')
  try {
    let them = await seed(k, [{ slug: ada47, apps: ['recipes'] }])
    let agent = connector(k, them.cookie)
    let handle = async (app: string) =>
      String(
        (await (await k.at(`${ada47}.yaks.app`, `/${app}/api/graph`)).json())
          .db,
      )
    let was = await handle('recipes')
    await agent.tool('app_set', {
      space: ada47,
      app: 'recipes',
      slug: 'cookbook',
    })
    let asked = (path: string) =>
      k.at(`${ada47}.yaks.app`, path, { redirect: 'manual' })
    assertEquals(
      (await asked('/recipes/')).headers.get('location'),
      '/cookbook/',
    )

    // An address it never left, and the one it is at, are both refused: the
    // one act here that breaks a link is not a thing to guess at.
    await assertRejects(
      () =>
        agent.tool('app_set', {
          space: ada47,
          app: 'cookbook',
          forget: 'garden',
        }),
      Error,
      'does not answer at garden',
    )
    await assertRejects(
      () =>
        agent.tool('app_set', {
          space: ada47,
          app: 'cookbook',
          forget: 'cookbook',
        }),
      Error,
      'is where it IS',
    )

    // Forgotten: the redirect stops, and the answer says what that costs.
    assertStringIncludes(
      await agent.tool('app_set', {
        space: ada47,
        app: 'cookbook',
        forget: 'recipes',
      }),
      'stops redirecting and is free for anyone to take',
    )
    assertEquals((await asked('/recipes/')).status, 404)

    // And the address is free: a new app is born there, with its own handle
    // and its own store — the old app's rows are not in it.
    await agent.tool('app_new', {
      space: ada47,
      slug: 'recipes',
      title: 'Recipes again',
    })
    let now = await handle('recipes')
    assert(now != was, `${now} is the store the first app had`)
    assertEquals(await handle('cookbook'), was)
  } finally {
    await k.stop()
  }
})

// Jeff, on T-34227: "and if i screw up my home app, can i reset it back to the
// default in some way? maybe if you delete the home app, it just resets to the
// default?" — it does, and it falls out of the word being on the app rather
// than beside it: an app in the trash is nobody's front page, and an erased
// one takes `home` with it, so either way nothing is left saying which app the
// bare hostname opens. The word itself stays on the trashed row, because a
// restore has to put the space back exactly as it was (T-34430).
test('deleting the front page puts the space back to the default', async () => {
  let k = await kernel()
  let reset48 = unique('reset48')
  try {
    let them = await seed(k, [{ slug: reset48, apps: ['site', 'garden'] }])
    let agent = connector(k, them.cookie)
    // Released, so the list shows them to a stranger.
    for (let app of ['site', 'garden']) {
      await agent.tool('app_deploy', { space: reset48, app })
    }
    let bare = () => k.at(`${reset48}.yaks.app`, '/', { redirect: 'manual' })
    let front = async () => {
      let r = await k.at(`${reset48}.yaks.app`, '/api/graph')
      // The handle carries a key minted off the app's eid (directory.ts
      // `handle`), so what is asked here is which app answers, not the key.
      return r.status == 200
        ? String((await r.json()).db).replace(/\.[0-9a-f]+$/, '')
        : r.status
    }
    await agent.tool('app_set', {
      space: reset48,
      app: 'site',
      home: true,
      first: ['/garden/*'],
    })
    assertEquals(await front(), `do:${reset48}/site`)

    // Thrown away, and the space is a space with no front page again — the
    // ordinary state, and the state it was in before anybody said otherwise.
    await agent.tool('app_delete', { space: reset48, app: 'site' })
    let back = await bare()
    assertEquals(back.status, 200)
    assertStringIncludes(await back.text(), 'href="/garden/"')
    assertEquals(await front(), 404)
    // Nothing answering carries the word, so nothing carries its globs
    // either: `/garden/x` is the garden app's again. The row in the trash
    // still wears it — that is what a restore puts back — and no listing of
    // the space's apps says anything is the front page.
    let left = await agent.answer('app_list', { space: reset48 })
    assert(!left.text.includes(' opens '), left.text)
    assertEquals(appsIn(left).some((a) => a.home), false)
    assertEquals(
      (await meta(k).query(`.app.space=${them.eids[reset48]}&.home&!trashed`))
        .length,
      0,
    )
    // Its own address is nobody's now — not a redirect to a former slug, and
    // not the front page's fall-through, because there is no front page.
    assertEquals((await k.at(`${reset48}.yaks.app`, '/site/')).status, 404)
    // And `<space>@yaks.app` is a space with no front page again, which the
    // mail door already refuses by name and tells the sender where to write
    // instead (inbox.ts `opened`, inbox_test.ts).
    // And the space takes another one whenever it is ready to.
    await agent.tool('app_set', { space: reset48, app: 'garden', home: true })
    assertEquals(await front(), `do:${reset48}/garden`)
  } finally {
    await k.stop()
  }
})

// Jeff, on T-34430: "can deleted apps be brought back if done by mistake?" —
// "there should be a grace period. like a 30 day trash". The whole round trip
// through the door an agent actually uses: an app with files, data and a tool
// of its own goes in the trash, and everything that names it stops naming it
// while nothing it holds is touched; then it comes back, whole, and the same
// four answers are the answers again.
test('the platform admin trashes and restores an app without a seat', async () => {
  let k = await kernel()
  try {
    let them = await k.account()
    let owner = connector(k, them.cookie)
    let space = `trash${crypto.randomUUID().slice(0, 8)}`
    let at = { space, app: 'notes' }
    await owned(k, them.person, space)
    await owner.tool('app_new', {
      space,
      slug: at.app,
      title: 'Notes',
      access: 'public',
    })
    await owner.tool('app_files', {
      ...at,
      files: [{ path: 'index.html', content: '<!doctype html><p>Notes</p>' }],
    })
    await owner.tool('app_deploy', at)
    let admin = connector(k, k.owner.cookie)
    let outsider = await k.account()
    let stranger = connector(k, outsider.cookie)
    // The admin lists a space they hold no seat in; a stranger does not.
    let listed = await admin.answer('app_list', { space })
    assertEquals(
      (listed.value as { spaces: Listed[] }).spaces.map((s) =>
        s.apps.map((a) => a.slug)
      ),
      [[at.app]],
    )
    assertStringIncludes(listed.text, 'you are the platform admin')
    await assertRejects(
      () => stranger.tool('app_list', { space }),
      Error,
      'not a member',
    )
    let directory = meta(k)
    let [parent] = await directory.query(`.space.slug=${space}`)
    let [held] = await directory.query(
      `.app.space=${parent.entity.eid}&.app.slug=${at.app}`,
    )
    let row = async () =>
      (await directory.query(
        `.entity.eid=${held.entity.eid}&?trashed&?updated`,
      ))[0]
    let page = () => k.at(`${space}.yaks.app`, `/${at.app}/`)

    let access = await assertRejects(
      () => stranger.tool('app_list', { space }),
      Error,
      `${outsider.email} is not a member of ${space}.`,
    )
    assertStringIncludes(access.message, 'app_list()')
    assertStringIncludes(access.message, "the yak CLI's --as")

    // Neither reversible act grants anything to a non-admin non-member.
    await assertRejects(
      () => stranger.tool('app_delete', at),
      Error,
      'not a member',
    )
    await assertRejects(
      () => stranger.tool('app_restore', at),
      Error,
      'not a member',
    )
    assertEquals((await row()).trashed, undefined)

    // The admin's wider standing never permits space erasure.
    for (let forever of [false, true]) {
      await assertRejects(
        () => admin.tool('space_delete', { space, forever }),
        Error,
        'not an owner',
      )
    }

    assertStringIncludes(
      await admin.tool('app_delete', { ...at, forever: false }),
      'is in the trash',
    )
    assertEquals((await page()).status, 404)
    assertEquals(
      ((await row()).trashed as { by: { eid: string } }).by.eid,
      k.owner.person,
    )
    assertEquals(
      ((await row()).updated as { by: { eid: string } }).by.eid,
      k.owner.person,
    )
    await assertRejects(
      () => stranger.tool('app_restore', at),
      Error,
      'not a member',
    )
    assertStringIncludes(await admin.tool('app_restore', at), 'is back')
    assertEquals((await page()).status, 200)
    assertEquals((await row()).trashed, undefined)
    assertEquals(
      ((await row()).updated as { by: { eid: string } }).by.eid,
      k.owner.person,
    )

    // Nobody erases an app through the tool, its owner included: the
    // retired `forever` is not read, and the app goes to the trash.
    assertStringIncludes(
      await owner.tool('app_delete', { ...at, forever: true }),
      'is in the trash',
    )
    assertEquals((await page()).status, 404)
    assertStringIncludes(await owner.tool('app_restore', at), 'is back')
    assertEquals((await page()).status, 200)
  } finally {
    await k.stop()
  }
})

test('an app goes to the trash, and app_restore brings it back', async () => {
  let k = await kernel()
  let binlab49 = unique('binlab49')
  try {
    let them = await seed(k, [{ slug: binlab49, apps: ['garden'] }])
    let agent = connector(k, them.cookie)
    let at = { space: binlab49, app: 'notes' }
    // What the app can be asked to do — its commands leave every list the day
    // it goes in the trash and come back with it (T-34430, T-34541).
    let listed = async () => (await commandsOf(agent)).map((c) => c.name)
    let page = () => k.at(`${binlab49}.yaks.app`, '/notes/')

    await agent.tool('app_new', {
      ...at,
      slug: 'notes',
      title: 'Notes',
      access: 'public',
    })
    await agent.tool('app_files', {
      ...at,
      files: [
        { path: 'index.html', content: '<!doctype html><h1>notes</h1>' },
        { path: 'vocab.json', content: NOTES },
      ],
    })
    await agent.tool('app_deploy', at)
    await agent.tool('graph_apply', {
      ...at,
      entities: [{ entity: { eid: '$n' }, doc: { title: 'a kept thing' } }],
    })
    assertEquals((await page()).status, 200)
    assert((await listed()).includes('log_note'))

    // In. Everything that names the app stops naming it: the web, the tool
    // list, and the listing — where it is recoverable under Trash instead.
    assertStringIncludes(
      await agent.tool('app_delete', at),
      `${binlab49}/notes is in the trash`,
    )
    assertEquals((await page()).status, 404)
    assertEquals((await listed()).includes('log_note'), false)
    let saying = await agent.answer('app_list', { space: binlab49 })
    assertStringIncludes(
      saying.text,
      'In the trash: Notes (notes), kept until restored or purged',
    )
    assertStringIncludes(saying.text, 'app_restore brings one back')
    assertEquals(
      saying.text.includes(`https://${binlab49}.yaks.app/notes/`),
      false,
    )
    assertEquals(
      (saying.value as { spaces: Listed[] }).spaces[0].trash
        .map(({ slug, title }) => ({ slug, title })),
      [{ slug: 'notes', title: 'Notes' }],
    )
    let kept = (saying.value as { spaces: Listed[] }).spaces[0].trash[0].eid
    let write = { path: 'b.html', content: 'b' }
    let refused = await assertRejects(
      () => agent.tool('app_files', { ...at, ...write }),
      Error,
      `${binlab49}/notes is in the trash`,
    )
    let restoreCall = `app_restore(space: '${binlab49}', app: '${kept}')`
    assertStringIncludes(refused.message, restoreCall)
    let probe = await agent.answer('app_files', {
      ...at,
      op: 'list',
      allow_missing: true,
    })
    assertEquals(probe.value?.missing, true)

    // A replacement takes the address immediately; trashing that replacement
    // too, even with the retired `forever`, leaves the first app ready to
    // return to its original address.
    await agent.tool('app_new', {
      space: binlab49,
      slug: 'notes',
      title: 'Notes again',
      blank: true,
    })
    let old = await assertRejects(
      () => agent.tool('app_files', { ...at, app: kept, ...write }),
      Error,
      restoreCall,
    )
    assertStringIncludes(old.message, JSON.stringify(at))
    let live = await agent.tool('app_files', { ...at, op: 'list' })
    assertEquals(live.includes('is in the trash'), false)
    assertStringIncludes(
      await agent.tool('app_delete', { ...at, forever: true }),
      'is in the trash',
    )
    // Deleting it again is done, not a second delete; it says where the app
    // is.
    assertStringIncludes(
      await agent.tool('app_delete', { space: binlab49, app: kept }),
      'is already in the trash',
    )
    // Ordinary doors see the freed address as missing and write nothing:
    // a file, a release, a row. Only the trash doors resolve retained apps.
    for (
      let [name, args] of [
        ['app_files', { ...at, files: [{ path: 'b.html', content: 'b' }] }],
        ['app_deploy', at],
        ['graph_query', { ...at, q: '.doc' }],
      ] as const
    ) {
      assertStringIncludes(
        (await assertRejects(() => agent.tool(name, args), Error)).message,
        `no app notes in ${binlab49}`,
        name,
      )
    }

    // Old trash remains restorable, including the app's original saved row.
    await meta(k).apply([{
      entity: { eid: kept },
      trashed: { at: '2000-01-01T00:00:00.000Z' },
    }])
    assertStringIncludes(
      await agent.tool('app_restore', { space: binlab49, app: kept }),
      `${binlab49}/notes is back`,
    )
    assertEquals((await page()).status, 200)
    assert((await listed()).includes('log_note'))
    assertStringIncludes(
      await agent.tool('app_list', { space: binlab49 }),
      `https://${binlab49}.yaks.app/notes/`,
    )
    assertEquals(
      JSON.parse(await agent.tool('graph_query', { q: '.doc.title~=kept' }))
        .length,
      1,
    )
    // An app that is not in the trash has nothing to restore.
    assertStringIncludes(
      (await assertRejects(() => agent.tool('app_restore', at), Error)).message,
      'is not in the trash',
    )
    assertEquals(
      (await agent.tool('app_files', { ...at, op: 'list' })).includes('b.html'),
      false,
    )

    // Trashed again, the address is free for the next app, which wakes up
    // in an empty store of its own.
    await agent.tool('app_delete', at)
    assertEquals((await page()).status, 404)
    await agent.tool('app_new', {
      space: binlab49,
      slug: 'notes',
      title: 'Notes again',
    })
    assertEquals(
      JSON.parse(await agent.tool('graph_query', { q: '.doc.title~=kept' })),
      [],
    )
  } finally {
    await k.stop()
  }
})

// The same trash one row up (T-34431): a whole space. The agent still cannot
// delete one — the letter is the door and the owner is the only caller who
// reaches it — so this walks the whole way an owner actually goes, and then
// every answer that named the space stops naming it while nothing it holds is
// touched.
test(
  'a space goes to the trash, and space_restore brings it back',
  async () => {
    let k = await kernel()
    try {
      // Their one free space (@yaks/platform/plans `SPACES`), the one signing
      // in made, so there is room to bring it back.
      let them = await k.account()
      let binspace50 = them.email.split('@')[0]
      let agent = connector(k, them.cookie)
      let at = { space: binspace50, app: 'notes' }
      let listed = async () => (await commandsOf(agent)).map((c) => c.name)
      let page = (path = '/notes/') => k.at(`${binspace50}.yaks.app`, path)

      await agent.tool('app_new', {
        ...at,
        slug: 'notes',
        title: 'Notes',
        access: 'public',
      })
      await agent.tool('app_files', {
        ...at,
        files: [
          { path: 'index.html', content: '<!doctype html><h1>notes</h1>' },
          { path: 'vocab.json', content: NOTES },
        ],
      })
      await agent.tool('app_deploy', at)
      await agent.tool('graph_apply', {
        ...at,
        entities: [{ entity: { eid: '$n' }, doc: { title: 'a kept thing' } }],
      })
      let admin = connector(k, k.owner.cookie)
      let colleague = await k.account()
      let editor = connector(k, colleague.cookie)
      let space = (await k.dir.space(binspace50))!
      await k.dir.stamp({
        entities: [{
          entity: { eid: crypto.randomUUID() },
          member: {
            space: space.eid,
            person: colleague.person,
            role: 'editor',
          },
        }],
      })
      let files = (caller: typeof agent) =>
        caller.tool('app_files', { ...at, op: 'list' })
      let restore = (caller: typeof agent) =>
        caller.tool('space_restore', { space: binspace50 })
      assertStringIncludes(await files(admin), 'index.html')
      assertStringIncludes(await files(editor), 'index.html')
      assertEquals((await page()).status, 200)
      assert((await listed()).includes('log_note'))
      assertStringIncludes(await agent.tool('about'), `${binspace50}/notes`)

      // The agent deletes nothing, as ever: it mails the owner. What the letter
      // and the answer say is what the trash does — every line something that
      // stops, and the address held rather than released.
      let said = await agent.tool('space_delete', { space: binspace50 })
      assertStringIncludes(said, 'nothing is deleted')
      assertStringIncludes(said, 'stops answering')
      let mail = await letter(k, them.email, `/space/${binspace50}/delete?t=`)
      assertStringIncludes(mail.subject, 'Delete')
      assertStringIncludes(
        mail.body,
        'It puts the space in the trash. Nothing is erased',
      )
      let link = new RegExp(
        `https://yaks\\.app(/space/${binspace50}/delete\\?t=[^\\s]+)`,
      )
        .exec(mail.body)
      assert(link, `no confirmation link in: ${mail.body}`)

      // The owner opens it, and the page asks in the trash's words.
      let asking = await (await k.at('yaks.app', link[1], {
        headers: { cookie: them.cookie },
      })).text()
      assertStringIncludes(asking, 'What stops while the space is in the trash')
      assertStringIncludes(asking, `Put ${binspace50}.yaks.app in the trash`)
      let gone = await k.at('yaks.app', `/space/${binspace50}/delete`, {
        method: 'POST',
        headers: {
          cookie: them.cookie,
          'content-type': 'application/x-www-form-urlencoded',
        },
        body: new URLSearchParams({ t: link[1].split('t=')[1] }).toString(),
      })
      assertEquals(gone.status, 200)
      assertStringIncludes(
        await gone.text(),
        `${binspace50}.yaks.app is in the trash`,
      )

      // Every address of it answers what a wrong address answers: the front
      // page, an app of its own, a path no app claims.
      for (let path of ['/', '/notes/', '/whatever']) {
        let out = await page(path)
        assertEquals(out.status, 404, path)
        assertStringIncludes(await out.text(), 'No apps at this address')
      }
      // Except for its owner, who is told where it went and given it back.
      let mine = await k.at(`${binspace50}.yaks.app`, '/', {
        headers: { cookie: them.cookie },
      })
      assertEquals(mine.status, 404)
      let says = await mine.text()
      assertStringIncludes(says, `${binspace50} is in the trash`)
      assertStringIncludes(says, `name="restore-space" value="${binspace50}"`)
      // Its apps left every roster the moment the space did — the tool list,
      // and the passage `about` and `initialize` both put at the top of an
      // agent's context (standing.ts), which is one `reachable` behind both.
      assertEquals((await listed()).includes('log_note'), false)
      assertEquals(
        (await agent.tool('about')).includes(`${binspace50}/notes`),
        false,
      )
      // And the slug is held for it: a second space here is the one thing a
      // restore could not put back.
      assertStringIncludes(
        (await assertRejects(
          () => agent.tool('space_new', { slug: binspace50, title: 'again' }),
          Error,
        )).message,
        `${binspace50} is in the trash`,
      )
      // Asking again is done, not a second delete; it says where the space
      // is and how to bring it back.
      assertStringIncludes(
        await agent.tool('space_delete', { space: binspace50 }),
        `${binspace50} is already in the trash. ` +
          `space_restore(space: '${binspace50}') brings it back`,
      )
      // Every door that writes in it, or names an app of it, says where it
      // is and the way back, its apps' own app_restore included.
      let binned = `${binspace50} is in the trash — ` +
        `space_restore(space: '${binspace50}') brings it back`
      for (
        let [name, args] of [
          ['app_files', { ...at, files: [{ path: 'b.html', content: 'b' }] }],
          ['app_preview', { ...at, app: 'missing', screenshot: false }],
          ['app_deploy', at],
          ['app_restore', at],
          ['app_new', { space: binspace50, slug: 'more', title: 'More' }],
        ] as const
      ) {
        assertStringIncludes(
          (await assertRejects(() => agent.tool(name, args), Error)).message,
          binned,
          name,
        )
      }
      // app_new there says the retry once it is back, its only space being
      // this one; nothing names another.
      assertStringIncludes(
        (await assertRejects(
          () =>
            agent.tool('app_new', { space: binspace50, slug: 'x', title: 'X' }),
          Error,
        )).message,
        `${binned}\nRestore it, then retry the call.`,
      )
      // App read access and an editor seat each let the caller see the trash.
      // Only the retained owner seat grants space restoration.
      for (let caller of [admin, editor]) {
        let error = await assertRejects(() => files(caller), Error)
        assertStringIncludes(error.message, `${binspace50} is in the trash`)
        assertStringIncludes(
          error.message,
          `ask an owner to call space_restore(space: '${binspace50}')`,
        )
        assertStringIncludes(error.message, `Skip ${binspace50}/notes`)
        await assertRejects(() => restore(caller), Error, 'not an owner')
      }
      let preview = await assertRejects(
        () => editor.tool('app_preview', { ...at, screenshot: false }),
        Error,
      )
      assertStringIncludes(
        preview.message,
        `ask an owner to call space_restore(space: '${binspace50}')`,
      )
      assertEquals(await k.dir.role(space, colleague.person), 'editor')
      assertEquals(await k.dir.role(space, them.person), 'owner')

      // Out, and every one of those answers is the old answer again — the rows
      // in its apps' stores included, since nothing ever touched them.
      let [retained] = await meta(k).query(`.space.slug=${binspace50}`)
      await meta(k).apply([{
        entity: { eid: retained.entity.eid },
        trashed: { at: '2000-01-01T00:00:00.000Z' },
      }])
      assertStringIncludes(
        await restore(agent),
        `${binspace50} is back`,
      )
      assertEquals((await page()).status, 200)
      assertStringIncludes(await files(editor), 'index.html')
      assert((await listed()).includes('log_note'))
      assertStringIncludes(await agent.tool('about'), `${binspace50}/notes`)
      assertEquals(
        JSON.parse(
          await agent.tool('graph_query', { ...at, q: '.doc.title~=kept' }),
        )
          .length,
        1,
      )
      assertStringIncludes(
        (await assertRejects(
          () => agent.tool('space_restore', { space: binspace50 }),
          Error,
        )).message,
        'is not in the trash',
      )
    } finally {
      await k.stop()
    }
  },
)

// The front page is the space's router, and `first` is how it opts in
// (D-34197): the paths its worker sees before the app whose slug owns them,
// written as properties of the `home` component the front page wears (T-34227).
// Routing itself is T-34200/T-34201; what this proves is the vocabulary, the
// tool and the read back — that only a front page routes, and that the
// platform's own paths are refused, whole, before anything is written.
test('the front page says which paths it answers first', async () => {
  let k = await kernel()
  let route51 = unique('route51')
  try {
    let them = await seed(k, [{ slug: route51, apps: ['site', 'recipes'] }])
    let agent = connector(k, them.cookie)
    let graph = meta(k)
    let at = { space: route51, app: 'site' }
    // The rows in this space carrying the component.
    let stored = async () =>
      (await graph.query(`.app.space=${them.eids[route51]}&.home`))
        .map((r) => (r.home as { first?: string }).first)

    // The globs are properties of the word that says which app is home, so an
    // app that is not the front page has nowhere to put them.
    assertStringIncludes(
      (await assertRejects(
        () => agent.tool('app_set', { ...at, first: ['/recipes/*'] }),
        Error,
      )).message,
      `${route51}/site is not the front page`,
    )
    assertEquals(await stored(), [])

    let said = await agent.tool('app_set', {
      ...at,
      home: true,
      first: ['/recipes/*', '/*/print'],
    })
    // Said back off the row as it now stands, not off what arrived: the tool
    // re-reads the app after the write and the sentence is built from the App
    // row (directory.ts `appOf` → router.ts `firstOf`).
    assertStringIncludes(
      said,
      'it answers /recipes/*, /*/print before the apps that own them',
    )
    // And the property itself: one text property holding the JSON list, in
    // order.
    assertEquals(await stored(), ['["/recipes/*","/*/print"]'])
    // And app_list says them back, so a caller adding a route can pass the
    // whole list to app_set rather than replace what it cannot see.
    let listing = await agent.answer('app_list', { space: route51 })
    assertEquals(
      appsIn(listing).map((a) => [a.slug, a.first]),
      [['site', ['/recipes/*', '/*/print']], ['recipes', undefined]],
    )
    assertStringIncludes(listing.text, 'answers /recipes/*, /*/print first')

    // An empty list is an empty property now, not a component that goes away:
    // the word is what says this app is the front page, and it still is.
    assertStringIncludes(
      await agent.tool('app_set', { ...at, first: [] }),
      'it answers no path before the app that owns it',
    )
    assertEquals(await stored(), [undefined])

    // The platform's own paths are nobody's, and a refusal names the glob and
    // the rule. Nothing in the batch lands — not even the globs beside it.
    for (
      let [glob, why] of [
        ['/mcp', '/mcp names /mcp, which is reserved for the platform'],
        ['/*/api/query', '/*/api/query names /*/api/*'],
        ['/*', '/* names /login'],
        ['recipes', 'recipes does not start with / — a glob is a path'],
      ]
    ) {
      assertStringIncludes(
        (await assertRejects(
          () => agent.tool('app_set', { ...at, first: ['/recipes/*', glob] }),
          Error,
        )).message,
        why,
      )
      assertEquals(await stored(), [undefined], `${glob} was written anyway`)
    }

    // At most one per space, which the vocabulary cannot say and the
    // directory therefore does (T-34227): moving the front page is one batch
    // that takes the word off the app that had it, globs and all.
    await agent.tool('app_set', { ...at, first: ['/recipes/*'] })
    assertEquals(await stored(), ['["/recipes/*"]'])
    await agent.tool('app_set', {
      space: route51,
      app: 'recipes',
      home: true,
    })
    assertEquals(await stored(), [undefined])
    assertEquals(
      (await graph.query(`.app.space=${them.eids[route51]}&.home`))
        .map((r) => (r.app as { slug: string }).slug),
      ['recipes'],
    )
  } finally {
    await k.stop()
  }
})

// An address that would read as the platform speaking is nobody's (T-37886):
// not a space at `login.yaks.app`, not an app at `/admin/`, not a letter from
// `security@yaks.app`. Sign-in steps around one the way it steps around a
// taken one, by number.
test('deleting a reviewer space waits on its letter', async () => {
  let k = await kernel()
  try {
    let them = await k.account('grok-review@bot.yak.sh')
    let agent = connector(k, them.cookie)
    await agent.tool('app_new', {
      space: 'grok-review',
      slug: 'notes',
      title: 'Notes',
      access: 'public',
    })
    for (let forever of [false, true]) {
      assertEquals(
        (await agent.tool('space_delete', { space: 'grok-review', forever }))
          .includes('is in the trash'),
        false,
      )
      let kept = await k.at('grok-review.yaks.app', '/notes/api/query?q=.doc')
      assertEquals(kept.status, 200)
      await kept.body?.cancel()
    }
  } finally {
    await k.stop()
  }
})

test("a space's owner sets what its apps' visitors may spend", async () => {
  let k = await kernel()
  try {
    let them = await k.account(`welcome@${k.host}`)
    let agent = connector(k, them.cookie)
    // The share the reply names is the one read back from the directory.
    assertStringIncludes(
      await agent.tool('space_set', { space: 'welcome', visitors: 40 }),
      'visitors may spend 40% of its model',
    )
    assertStringIncludes(
      await agent.tool('space_set', { space: 'welcome', visitor_calls: 10 }),
      'visitors may spend 40% of its model and voice budget each month, ' +
        'and one visitor 10 model calls a day',
    )
    let no = await assertRejects(
      () => agent.tool('space_set', { space: 'welcome', visitors: 101 }),
      Error,
    )
    assertStringIncludes(no.message, 'visitors: 101 is greater than 100')
  } finally {
    await k.stop()
  }
})

test('an address that reads as the platform is refused', async () => {
  let k = await kernel()
  let app = unique('recipes')
  try {
    let them = await signIn(k, `security@${k.host}`)
    let agent = connector(k, them.cookie)
    let kept = async (tool: string, args: Record<string, unknown>) =>
      assertStringIncludes(
        (await assertRejects(() => agent.tool(tool, args), Error)).message,
        'is kept for yaks.app itself',
      )
    await kept('space_new', { slug: 'login', title: 'Login' })
    await kept('space_new', { slug: 'sha', title: 'Sha' })
    await kept('app_new', { slug: 'admin', title: 'Admin' })
    let made = await agent.tool('app_new', { slug: app, title: 'R' })
    assertStringIncludes(made, 'security2.yaks.app')
    await kept('space_set', { space: 'security2', slug: 'support' })
    await kept('app_set', { space: 'security2', app, slug: 'www' })
  } finally {
    await k.stop()
  }
})

test('trashing a bot-owned space with an app commits and returns without querying dormant app errors', async () => {
  let k = await kernel()
  try {
    let suffix = crypto.randomUUID().slice(0, 8)
    let slug = `botbin-${suffix}`
    // Their one free space (@yaks/platform/plans `SPACES`), the one signing in
    // made.
    let them = await k.account(`${slug}@bot.yak.sh`)
    let agent = connector(k, them.cookie)
    await agent.tool('app_new', {
      space: slug,
      slug: 'notes',
      title: 'Notes',
      access: 'public',
    })
    let before = await k.at(`${slug}.yaks.app`, '/notes/api/query?q=.doc')
    assertEquals(before.status, 200)
    await before.body?.cancel()
    assertStringIncludes(
      await agent.tool('space_delete', { space: slug }),
      `${slug}.yaks.app is in the trash`,
    )
    let dormant = await k.at(`${slug}.yaks.app`, '/notes/api/query?q=.doc')
    assertEquals(dormant.status, 404)
    await dormant.body?.cancel()
    assertStringIncludes(
      await agent.tool('space_restore', { space: slug }),
      `${slug} is back`,
    )
    let restored = await k.at(`${slug}.yaks.app`, '/notes/api/query?q=.doc')
    assertEquals(restored.status, 200)
    await restored.body?.cancel()
  } finally {
    await k.stop()
  }
})

test('app_list says where the admin’s own machine answers them, and nowhere else', async () => {
  let k = await fresh()
  let [{ space }] = (await k.dir.listing(k.owner.person)).seats
  await stamp(k.env, {
    entities: [{
      entity: { eid: space.eid },
      tunnel: {
        id: crypto.randomUUID(),
        service: crypto.randomUUID(),
        adopted: true,
      },
    }],
  })
  let machines = async (cookie: string) =>
    ((await connector(k, cookie).answer('app_list')).value as {
      spaces: Listed[]
    }).spaces.filter((s) => s.machine).map((s) => s.slug)
  assertEquals(await machines(k.owner.cookie), [space.slug])
  let { cookie } = await signIn(k)
  assertEquals(await machines(cookie), [])
})
