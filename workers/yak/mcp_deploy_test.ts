// The connector through the whole kernel (probe.ts `kernel`), by subject.
import { test } from '@yaks/testing'
import {
  assert,
  assertEquals,
  assertMatch,
  assertRejects,
  assertStringIncludes,
} from '@std/assert'
import {
  connector,
  fresh,
  kernel,
  meta,
  reviewed,
  seed,
  signIn,
  starterGuide,
  txt,
  unique,
  vocabFile,
} from './probe.ts'
import { addressed, deployedOver, type Version } from '@yaks/platform/versions'
import type { Env } from './env.ts'
import { digest } from '@yaks/graph/sha256'

test('deploying a closed draft names its replacement and keeps it open for retry', async () => {
  let k = await kernel()
  try {
    let space = unique('replacement')
    let app = { space, app: 'notes' }
    let { cookie } = await seed(k, [{ slug: space, apps: [app.app] }])
    let agent = connector(k, cookie)
    let write = async (content: string) =>
      (await agent.answer('app_files', { ...app, path: 'index.html', content }))
        .value!.draft
    let stale = await write('<h1>First</h1>')
    await agent.tool('app_deploy', { ...app, draft: stale })
    let missing = await assertRejects(
      () => agent.tool('app_deploy', { ...app, draft: 'null' }),
      Error,
      'There are no open drafts for notes. The live version is v1.',
    )
    assertStringIncludes(
      missing.message,
      'write the change with app_files first',
    )
    let closed = await assertRejects(
      () => agent.tool('app_deploy', { ...app, draft: stale }),
      Error,
      `Draft ${stale} of notes was released as v1, the live version, so ` +
        'its change is already live.',
    )
    assertStringIncludes(closed.message, 'no open drafts')

    let draft = await write('<h1>Replacement</h1>')
    let replaced = await assertRejects(
      () => agent.tool('app_deploy', { ...app, draft: stale }),
      Error,
      'The current draft',
    )
    assertStringIncludes(replaced.message, String(draft))
    let live = await k.at(`${space}.yaks.app`, '/notes/')
    assertStringIncludes(await live.text(), '<h1>First</h1>')
    let deployed = await agent.answer('app_deploy', { ...app, draft })
    assertEquals(deployed.value?.version, 2)
    assertEquals(deployed.value?.draft, draft)
  } finally {
    await k.stop()
  }
})

test('a vocabulary refusal tells preview and deploy callers how to repair a reference', async () => {
  let k = await kernel()
  try {
    let space = unique('reference-death')
    let app = { space, app: 'loans' }
    let { cookie } = await seed(k, [{ slug: space, apps: [app.app] }])
    let agent = connector(k, cookie)
    let reference = { type: 'string', ref: 'entity' }
    let write = (item: object) =>
      agent.tool('app_files', {
        ...app,
        files: [
          { path: 'index.html', content: '<h1>Loans</h1>' },
          { path: 'vocab.json', content: vocabFile({ loan: { item } }) },
        ],
      })
    await write(reference)
    for (
      let [tool, args] of [
        ['app_preview', { ...app, screenshot: false }],
        ['app_deploy', app],
      ] as const
    ) {
      let refused = await assertRejects(
        () => agent.tool(tool, args),
        Error,
        'vocab.json: loan.item',
      )
      assertStringIncludes(
        refused.message,
        'set "death": "detach" alongside "ref"',
      )
    }
    await write({ ...reference, death: 'detach' })
    await agent.tool('app_deploy', app)
    let page = await k.at(`${space}.yaks.app`, '/loans/')
    assertStringIncludes(await page.text(), '<h1>Loans</h1>')
  } finally {
    await k.stop()
  }
})

test('a trashed app releases its component to another app in the space', async () => {
  let k = await kernel()
  try {
    let space = unique('handoff32')
    let { cookie } = await seed(k, [{ slug: space, apps: ['first'] }])
    let agent = connector(k, cookie)
    let files = (app: string) =>
      agent.tool('app_files', {
        space,
        app,
        files: [
          { path: 'index.html', content: '<h1>Positions</h1>' },
          {
            path: 'vocab.json',
            content: vocabFile({ position: { name: txt } }),
          },
        ],
      })

    await files('first')
    await agent.tool('app_deploy', { space, app: 'first' })
    await agent.tool('app_delete', { space, app: 'first' })
    await agent.tool('app_new', { space, slug: 'second', title: 'Second' })
    await files('second')
    await agent.tool('app_deploy', { space, app: 'second' })

    let host = `${space}.yaks.app`
    let page = await k.at(host, '/second/')
    assertEquals(page.status, 200)
    assertStringIncludes(await page.text(), '<h1>Positions</h1>')

    let wrote = await k.at(host, '/second/api/apply', {
      method: 'POST',
      headers: { cookie },
      body: JSON.stringify([{ position: { name: 'North' } }]),
    })
    assertEquals(wrote.status, 200, await wrote.text())
    let read = await k.at(host, '/second/api/query?.position.name=North', {
      headers: { cookie },
    })
    assertEquals(read.status, 200)
    let rows = await read.json()
    assertEquals(rows[0].position.name, 'North')
  } finally {
    await k.stop()
  }
})

// The whole of T-32907 (C-32905 items 1 and 3): an app's own files never name
// the app. Its pages say `./api/client.js` and `./style.css`, the kernel gives
// every page it serves a `<base href>` at the app's own address, and the copy
// someone installs works at whatever address it took — including from a pretty
// path, where a relative URL would otherwise resolve against the page's depth.
// Before this, an install under another name served bare HTML: no stylesheet,
// no script, and nothing said so.
test('an app names no app, and the copy works at its own address', async () => {
  let k = await kernel()
  try {
    let published = unique('chore-chart').padEnd(63, 'x')
    let jeff = await signIn(k)
    let his = connector(k, jeff.cookie)
    let write = (path: string, content: string) =>
      his.tool('app_files', { app: 'chores', op: 'write', path, content })
    await his.tool('app_new', { slug: 'chores', title: 'Chores' })
    await write(
      'index.html',
      '<!doctype html><html><head>' +
        '<link rel="stylesheet" href="./style.css">' +
        '<script type="module" src="./api/client.js"></script>' +
        '</head><body><h1>Chores</h1></body></html>',
    )
    await write('style.css', 'h1 { color: rebeccapurple }')
    // A page that answers for its own addresses keeps its own base, and is
    // given no second one — the first in tree order is the document's.
    await write(
      'own.html',
      '<!doctype html><html><head><base href="/elsewhere/">' +
        '</head><body>mine</body></html>',
    )
    await his.tool('app_deploy', { app: 'chores' })
    // Published under a name that is not its slug, which is what renamed the
    // copy out from under its own code.
    await his.tool('app_publish', { app: 'chores', name: published })
    await reviewed(k, published)
    // The offer says what it will be called.
    assertStringIncludes(await his.tool('app_published'), 'installs as chores')

    let ann = await signIn(k, `${unique('ann')}@yaks.app`)
    let hers = connector(k, ann.cookie)
    let space = ann.email.split('@')[0]
    let host = `${space}.yaks.app`
    assertStringIncludes(
      await hers.tool('app_install', { name: published, as: 'sisters' }),
      `as ${space}/sisters`,
    )

    // Her page, at the app's root and at a pretty path under it: what a
    // browser would resolve every relative address to, fetched.
    for (let at of ['/sisters/', '/sisters/week/2']) {
      let r = await k.at(host, at)
      assertEquals(r.status, 200)
      let html = await r.text()
      assertStringIncludes(html, '<h1>Chores</h1>')
      // The reporter still rides along, at her address.
      assertStringIncludes(html, 'data-yak-at="/sisters/"')
      let base = /<base href="([^"]+)">/.exec(html)?.[1]
      assertEquals(base, '/sisters/', at)
      for (
        let [href, type] of [
          ['./api/client.js', /javascript/],
          ['./style.css', /css/],
        ] as [string, RegExp][]
      ) {
        let to = new URL(href, new URL(base!, `https://${host}${at}`))
        let got = await k.at(host, to.pathname)
        assertEquals(got.status, 200, `${at} -> ${to.pathname}`)
        assertMatch(got.headers.get('content-type') ?? '', type)
      }
    }

    // The page that brought its own base keeps it, alone.
    let kept = await k.at(host, '/sisters/own')
    assertEquals(kept.status, 200)
    let own = await kept.text()
    assertEquals(own.split('<base href=').length - 1, 1)
    assertStringIncludes(own, '<base href="/elsewhere/">')

    // With no address asked for, a copy lands at the app's own slug — the one
    // its code was written at — and falls back to the published name when
    // that address is already spoken for here.
    assertStringIncludes(
      await hers.tool('app_install', { name: published }),
      `as ${space}/chores`,
    )
    assertStringIncludes(
      await hers.tool('app_install', { name: published }),
      `as ${space}/${published}`,
    )
    await hers.tool('app_set', { app: published, slug: 'renamed' })
    assertStringIncludes(
      await hers.tool('app_install', { name: published }),
      `as ${space}/${published}`,
    )
    await assertRejects(
      () => hers.tool('app_install', { name: published, as: published }),
      Error,
      `app ${published} exists`,
    )
    let numbered = `${published.slice(0, 61)}-2`
    assertStringIncludes(
      await hers.tool('app_install', { name: published }),
      `as ${space}/${numbered}`,
    )
    let copy = await k.at(host, `/${numbered}/`)
    assertEquals(copy.status, 200)
    assertStringIncludes(await copy.text(), '<h1>Chores</h1>')

    // Each says where it stands among published apps, and each space its
    // plan and, to its owner, whether it sells (T-3006).
    let mine = await his.tool('app_list')
    assertMatch(
      mine,
      new RegExp(`Chores: .*published as ${published} \\(version 1\\)`),
    )
    assertMatch(mine, /is on the free plan\. It takes no payments yet/)
    assertMatch(
      await hers.tool('app_list', { space }),
      /\/sisters\/ — .*installed from a published app at its version 1/,
    )

    // Her five copies are one install, credited to his space (T-131912).
    assertStringIncludes(
      await his.tool('app_stats', { app: 'chores' }),
      'Installed by 1 other space',
    )
  } finally {
    await k.stop()
  }
})

// Putting an app back (T-32886, V-32361: error-correction over initial
// correctness). The person's own repair when their assistant breaks a working
// page is "put it back", so every deploy is a version and one word restores
// one without changing the kept deploys.
test('a deploy is a version, and one word puts it back', async () => {
  let k = await kernel()
  try {
    let space = unique('undo31')
    let { cookie } = await seed(k, [{ slug: space, apps: ['recipes'] }])
    let agent = connector(k, cookie)
    let app = { space, app: 'recipes' }
    let served = async (path: string) => {
      let r = await k.at(`${space}.yaks.app`, `/recipes/${path}`)
      return { status: r.status, text: await r.text() }
    }

    // v1: a page that works.
    await agent.tool('app_files', {
      ...app,
      files: [{ path: 'index.html', content: '<h1>lemon cake</h1>' }],
    })
    let pending = await agent.answer('app_files', { ...app, op: 'list' })
    assertEquals((pending.value as { unreleased: boolean }).unreleased, true)
    assertStringIncludes(pending.text, 'Nothing is released yet')
    let firstMessage = 'Publish the recipe page so visitors can find it.'
    assertMatch(
      await agent.tool('app_deploy', { ...app, message: firstMessage }),
      /v1/,
    )

    // v2: the change that broke it, with a file that did not exist before.
    await agent.tool('app_files', {
      ...app,
      files: [
        { path: 'index.html', content: '<h1>OOPS</h1>' },
        { path: 'broken.js', content: 'throw new Error("no")' },
      ],
    })
    let secondMessage =
      'Add a script to exercise rollback.\n\nIt throws on purpose.'
    assertMatch(
      await agent.tool('app_deploy', { ...app, message: secondMessage }),
      /v2/,
    )
    assertStringIncludes((await served('')).text, 'OOPS')

    // What it has to pick from: newest first, with what each deploy changed.
    let list = await agent.tool('app_versions', app)
    assertStringIncludes(list, `${space}/recipes: 2 versions`)
    // When it went out, off the row's own created stamp.
    assertMatch(list, /- v2 \(live\) 20\d\d-\d\d-\d\dT/)
    assertStringIncludes(list, 'added broken.js, changed index.html')

    // One word moves the pointer and names the kept version now live.
    let back = await agent.tool('app_rollback', app)
    assertStringIncludes(back, `put ${space}/recipes back to v1, live now`)
    assertStringIncludes(back, `https://${space}.yaks.app/recipes/`)
    assertStringIncludes(back, 'changed index.html, removed broken.js')

    // The page is v1's own bytes again — the kernel adds its reporter to
    // every page it serves (apps.ts), so the bytes are read back as the file
    // and seen in what it serves — and the file v2 added is gone.
    assertEquals(
      await agent.tool('app_files', { ...app, op: 'read', path: 'index.html' }),
      '<h1>lemon cake</h1>',
    )
    assertStringIncludes((await served('')).text, '<h1>lemon cake</h1>')
    assertEquals((await served('broken.js')).status, 404)

    // History is not rewritten: two versions, and v2 is still there to go
    // forward to by name.
    let after = await agent.tool('app_versions', app)
    assertStringIncludes(after, `${space}/recipes: 2 versions`)
    assertStringIncludes(after, 'v1 (live)')
    assertMatch(
      await agent.tool('app_rollback', { ...app, version: 2 }),
      new RegExp(`put ${space}/recipes back to v2, live now`),
    )
    assertStringIncludes((await served('')).text, 'OOPS')
    assertEquals((await served('broken.js')).status, 200)

    // A version it never had is a refusal that says which it keeps, and the
    // bytes a version pins are the platform's business, never a file the
    // person wrote.
    assertStringIncludes(
      (await assertRejects(
        () => agent.tool('app_rollback', { ...app, version: 9 }),
        Error,
      )).message,
      `no v9 of ${space}/recipes — it keeps v2, v1`,
    )
    let listing = await agent.answer('app_files', { ...app, op: 'list' })
    let files = await Promise.all(
      Object.entries({
        'broken.js': 'throw new Error("no")',
        'index.html': '<h1>OOPS</h1>',
        ...starterGuide('recipes'),
      }).sort(([a], [b]) => a.localeCompare(b)).map(async ([path, text]) => ({
        path,
        sha: await digest(text),
      })),
    )
    let { releases, ...listed } = listing.value!
    assertEquals(listed, {
      files,
      unreleased: false,
      version: 2,
      draft: null,
      drafts: [],
    })
    // Rolling back and forward keeps the release notes with their versions.
    let notes = (releases as Version[]).map(({ version, at, message }) => {
      assertMatch(at!, /^20\d\d-\d\d-\d\dT/)
      assertStringIncludes(listing.text, `v${version} ${at}:\n${message}`)
      return { version, message }
    })
    assertEquals(notes, [
      { version: 2, message: secondMessage },
      { version: 1, message: firstMessage },
    ])
    for (let { path, sha } of files) {
      assertStringIncludes(listing.text, `${path} — sha256 ${sha}`)
    }
    assertMatch(listing.text, /\blive v2\b/)

    // A size down from a deploy: every write keeps what it replaced
    // (written.ts, T-34508). The page has been written three times by now, so
    // the path can already answer its own past.
    let past = await agent.answer('app_files', {
      ...app,
      op: 'history',
      path: 'index.html',
    })
    assertStringIncludes(past.text, `index.html in ${space}/recipes:`)
    assertMatch(past.text, /now — 13 B, sha256 [0-9a-f]{64}/)
    assertMatch(past.text, /- until 20\d\d-\d\d-\d\dT[\d:.]+Z — 19 B, sha256 /)
    // The same facts as data: what is there now and each sha a write took away.
    let held = past.value as { now: string; replaced: { sha: string }[] }
    assertEquals(held.now, await digest('<h1>OOPS</h1>'))
    assert(held.replaced.length > 0)
    assertEquals(
      (await agent.answer('app_files', {
        ...app,
        op: 'read',
        path: 'index.html',
      }))
        .value,
      {
        version: 2,
        sha: await digest('<h1>OOPS</h1>'),
        size: 13,
        mediaType: 'text/html; charset=utf-8',
        content: '<h1>OOPS</h1>',
      },
    )
    // Undo the last write, with nothing to remember: the newest entry.
    assertStringIncludes(
      await agent.tool('app_files', {
        ...app,
        op: 'restore',
        path: 'index.html',
      }),
      'put index.html back to what it was until',
    )
    // A restore is itself a write, so the history grew rather than being
    // rewritten, and the bytes it replaced are the newest thing on it.
    assertEquals(
      (await agent.tool('app_files', {
        ...app,
        op: 'read',
        path: 'index.html',
      }))
        .trim(),
      '<h1>lemon cake</h1>',
    )
    assert(
      (await agent.tool('app_files', {
        ...app,
        op: 'history',
        path: 'index.html',
      })).split('\n').length >
        past.text.split('\n').length,
    )
    // A file deleted is kept the same way, and comes back by the same word.
    await agent.tool('app_files', {
      ...app,
      op: 'delete',
      path: 'broken.js',
    })
    await agent.tool('app_files', { ...app, op: 'restore', path: 'broken.js' })
    assertEquals(
      await agent.tool('app_files', { ...app, op: 'read', path: 'broken.js' }),
      'throw new Error("no")',
    )
    // A path nothing has ever replaced says so rather than answering nothing.
    assertStringIncludes(
      (await assertRejects(
        () =>
          agent.tool('app_files', {
            ...app,
            op: 'restore',
            path: 'nothing.css',
          }),
        Error,
      )).message,
      'nothing has replaced it',
    )

    // And the other half of the same word (recover.ts, T-34507): the store's
    // way back. With no moment named it says the window and does nothing —
    // which is all this can be held to here, because no runtime this runs on
    // moves SQLite backwards (testing.ts `Pitr`).
    let window = await agent.tool('store_restore', app)
    assertStringIncludes(window, `${space}/recipes's store can be put back`)
    assertMatch(window, /since 20\d\d-\d\d-\d\dT.*the last 30 days/)
    assertStringIncludes(window, "store_restore(app: 'recipes', at:")
    // A moment outside the thirty days is refused before the store is asked
    // anything, and the refusal names the window rather than saying no.
    assertStringIncludes(
      (await assertRejects(
        () =>
          agent.tool('store_restore', { ...app, at: '2020-01-01T00:00:00Z' }),
        Error,
      )).message,
      'outside the 30-day window',
    )
    // The space's Operator is put back the same way, apart from any app
    // (build_test.ts holds its door's half).
    assertStringIncludes(
      await agent.tool('store_restore', { space, operator: true }),
      `${space}'s Operator can be put back`,
    )
  } finally {
    await k.stop()
  }
})

test('a failed rollback leaves the served files and deploy unchanged', async () => {
  let bucket!: Env['BLOBS']
  let k = await fresh({}, (env) => bucket = env.BLOBS)
  try {
    let space = unique('partialrollback')
    let { cookie } = await seed(k, [{
      slug: space,
      apps: ['page'],
    }])
    let agent = connector(k, cookie)
    let app = { space, app: 'page' }
    let put = (text: string) =>
      agent.tool('app_files', {
        ...app,
        files: [
          { path: 'index.html', content: text },
          { path: 'style.css', content: `body{color:${text}}` },
        ],
      })
    await put('first')
    await agent.tool('app_deploy', app)
    await put('second')
    await agent.tool('app_deploy', app)

    let sha = await digest('body{color:first}')
    await bucket.delete(addressed(sha))
    await assertRejects(
      () => agent.tool('app_rollback', app),
      Error,
      `no blob for ${sha}`,
    )
    assertStringIncludes(await agent.tool('app_versions', app), 'v2 (live)')
    assertEquals(
      await agent.tool('app_files', { ...app, op: 'read', path: 'index.html' }),
      'second',
    )
    let page = await k.at(`${space}.yaks.app`, '/page/')
    assertStringIncludes(await page.text(), 'second')
  } finally {
    await k.stop()
  }
})

test('borrowed declarations switch with their consumer release', async () => {
  let k = await kernel()
  try {
    let space = unique('borrowed-release')
    let { cookie } = await seed(k, [{
      slug: space,
      apps: ['home', 'borrower'],
    }])
    let agent = connector(k, cookie)
    let put = (app: string, content: string) =>
      agent.tool('app_files', {
        space,
        app,
        files: [{ path: 'vocab.json', content }],
      })
    let deploy = (app: string) => agent.tool('app_deploy', { space, app })
    let add = () =>
      agent.tool('graph_apply', {
        space,
        app: 'home',
        entities: [{ entity: { eid: '$book' }, book: { isbn: '978' } }],
      })

    await put('home', vocabFile({ book: { title: txt } }))
    await deploy('home')
    await put('borrower', vocabFile({ book: { title: txt } }))
    await deploy('borrower')

    await put(
      'borrower',
      vocabFile(
        { book: { title: txt, isbn: txt } },
        { shelf: { description: 'Shelf', query: '.book', view: 'gone.html' } },
      ),
    )
    await assertRejects(() => deploy('borrower'), Error, 'gone.html')
    await assertRejects(() => add(), Error, 'unknown property: book.isbn')

    await put('borrower', vocabFile({ book: { title: txt, isbn: txt } }))
    await deploy('borrower')
    await agent.tool('app_rollback', { space, app: 'borrower' })
    await assertRejects(() => add(), Error, 'unknown property: book.isbn')

    await put('borrower', vocabFile({ book: { title: txt, isbn: txt } }))
    await deploy('borrower')
    await deploy('home')
    await add()
    await agent.tool('app_rollback', { space, app: 'borrower' })
    let books = JSON.parse(
      await agent.tool('graph_query', {
        space,
        app: 'home',
        filter: '.book.isbn=978',
      }),
    )
    assertEquals(books[0].book.isbn, '978')
  } finally {
    await k.stop()
  }
})

test('a rolled back app keeps serving through app and space renames', async () => {
  let k = await kernel()
  try {
    let space = unique('backrename')
    let { cookie } = await seed(k, [{ slug: space, apps: ['page'] }])
    let agent = connector(k, cookie)
    let app = { space, app: 'page' }
    for (let content of ['first', 'second']) {
      await agent.tool('app_files', {
        ...app,
        files: [{ path: 'index.html', content }],
      })
      await agent.tool('app_deploy', app)
    }
    await agent.tool('app_rollback', app)
    await agent.tool('app_set', { ...app, slug: 'renamed' })
    await agent.tool('space_set', {
      space,
      slug: `${space}-new`,
    })
    let moved = { space: `${space}-new`, app: 'renamed' }
    assertEquals(
      await agent.tool('app_files', {
        ...moved,
        op: 'read',
        path: 'index.html',
      }),
      'first',
    )
    let page = await k.at(`${space}-new.yaks.app`, '/renamed/')
    assertStringIncludes(await page.text(), 'first')
  } finally {
    await k.stop()
  }
})

// After a rollback the answers agree (T-32910, C-32905 items 5 and 6): the
// list says which version is live and which one this version put back, and it
// says it right after the write. The directory's read cache is 30 seconds
// wide and private to an isolate, so a deploy made anywhere else is invisible
// to an ordinary read — which is why the tool tier reads fresh (directory.ts).
test(
  'after a rollback, the list says what is live and what came back',
  async () => {
    let k = await kernel()
    try {
      let space = unique('back32')
      let { cookie, eids } = await seed(k, [{
        slug: space,
        apps: ['recipes'],
      }])
      let agent = connector(k, cookie)
      let app = { space, app: 'recipes' }
      let file = (content: string) =>
        agent.tool('app_files', {
          ...app,
          files: [{ path: 'index.html', content }],
        })

      await file('<h1>lemon cake</h1>')
      await agent.tool('app_deploy', app)
      await file('<h1>OOPS</h1>')
      await agent.tool('app_deploy', app)
      assertStringIncludes(
        await agent.tool('app_rollback', app),
        'back to v1, live now',
      )

      // The list names the live kept version and its pointer move.
      let list = await agent.tool('app_versions', app)
      assertMatch(
        list,
        /- v1 \(live\) 20\d\d-\d\d-\d\dT/,
      )
      assertStringIncludes(list, 'moved v2 → v1')
      // The deploy rows still say only what they changed.
      assert(!/- v2 .*restored/.test(list), 'v2 restored nothing')
      assert(!/- v1 .*restored/.test(list), 'v1 restored nothing')

      // Serving the app warms the read cache; a version bump through the graph
      // tier is NOT the door that empties it, so the kernel is now holding a
      // version the app has moved past — exactly as it is in the seconds after
      // somebody else's deploy.
      await (await k.at(`${space}.yaks.app`, '/recipes/')).body?.cancel()
      await meta(k).apply([
        { entity: { eid: eids[`${space}/recipes`] }, app: { version: 4 } },
        {
          entity: { eid: '$deploy' },
          deploy: {
            app: eids[`${space}/recipes`],
            version: 4,
            files: '{"index.html":"beef"}',
            worker: '',
          },
        },
      ])
      let after = await agent.tool('app_versions', app)
      assertStringIncludes(after, 'v4 (live)')
      assert(!after.includes('v3 (live)'), 'the answer is not a cache old')
    } finally {
      await k.stop()
    }
  },
)

// A deploy after a rollback goes out over the version the rollback restored,
// and putting it back returns there, never to the version the person left.
test('a rollback after a rollback returns to what was live', () => {
  let v = (version: number): Version => ({
    eid: `v${version}`,
    version,
    at: '',
    files: {},
    worker: '',
    source: null,
  })
  let all = [v(3), v(2), v(1)]
  // Deploy v1, deploy v2, roll back to v1, then deploy v3 over v1.
  let moves = [
    [null, 'v1'],
    ['v1', 'v2'],
    ['v2', 'v1'],
    ['v1', 'v3'],
  ].map(([from, to], i) => ({
    switched: { from, to: to!, source: null, at: `2026-10-01T00:00:0${i}Z` },
  }))
  assertEquals(deployedOver(all, moves, v(3))?.version, 1)
  // Rolled back to v1, v1 itself was first deployed over nothing.
  assertEquals(deployedOver(all, moves, v(1)), undefined)
})

// With no token there is nothing to read, and the agent is told so in one
// sentence rather than handed a failure: the secret is the owner's to set and
// there is nothing an agent can do about it (README.md).
test('app_stats with no analytics token says so, once', async () => {
  let k = await kernel()
  try {
    let space = unique('quiet33')
    let { cookie } = await seed(k, [{ slug: space, apps: ['weather'] }])
    let said = await connector(k, cookie).tool('app_stats', {
      space,
      app: 'weather',
    })
    assertStringIncludes(said, 'not switched on')
  } finally {
    await k.stop()
  }
})

// Left without an app, it counts every app of the space at once, as the
// Visits page does, busiest first.
test('app_stats with no app counts every app of the space', async () => {
  let k = await fresh({ CF_ACCOUNT: 'acc0unt', CF_ANALYTICS_TOKEN: 'a token' })
  let space = unique('visits35')
  let { cookie, eids } = await seed(k, [{
    slug: space,
    apps: ['quiet', 'busy'],
  }])
  let [quiet, busy] = [eids[`${space}/quiet`], eids[`${space}/busy`]]
  let real = globalThis.fetch
  globalThis.fetch =
    ((to: string | Request, init?: RequestInit) =>
      String(to instanceof Request ? to.url : to).includes('analytics_engine')
        ? Promise.resolve(Response.json({
          data: / AS day,/.test(String(init?.body))
            ? [
              {
                app: quiet,
                day: new Date().toISOString().slice(0, 10),
                kind: 'person',
                views: 2,
              },
              {
                app: busy,
                day: new Date().toISOString().slice(0, 10),
                kind: 'person',
                views: 9,
              },
            ]
            : [],
        }))
        : real(to, init)) as typeof fetch
  try {
    let said = await connector(k, cookie).tool('app_stats', { space })
    assertMatch(said, /- busy — 9 \(.*\)\n- quiet — 2 \(/)
  } finally {
    globalThis.fetch = real
  }
})

test('deploy keeps every break open until explicitly fixed', async () => {
  let k = await kernel()
  try {
    let space = unique('mend34')
    let { cookie } = await seed(k, [{ slug: space, apps: ['weather'] }])
    let agent = connector(k, cookie)
    let app = { space, app: 'weather' }
    let report = (message: string) =>
      k.at(`${space}.yaks.app`, '/weather/api/report', {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({
          message,
          url: `https://${space}.yaks.app/weather/`,
        }),
      })

    await agent.tool('app_files', {
      ...app,
      files: [
        { path: 'index.html', content: '<h1>W</h1><script src="app.js">' },
        { path: 'app.js', content: '// W' },
      ],
    })
    assertMatch(await agent.tool('app_deploy', app), /v1/)

    // The page dies in someone's browser, on v1.
    await (await report('failed to load script /weather/app.js')).body?.cancel()
    let open = await agent.tool('app_errors', app)
    assertStringIncludes(open, 'weather v1: page /weather/ — failed to load')
    assertStringIncludes(
      await agent.tool('app_list', { space }),
      '1 open error',
    )

    // Another dies before anyone is told.
    await (await report('failed to load script /weather/w.css')).body?.cancel()

    // Deploying a change cannot establish that either cause was fixed.
    let words = (description?: string) =>
      JSON.stringify({
        $defs: {
          reading: { description, properties: { at: { type: 'string' } } },
        },
      })
    await agent.tool('app_files', {
      ...app,
      files: [
        { path: 'app.js', content: 'document.title = "W"' },
        { path: 'vocab.json', content: words() },
      ],
    })
    let out = await agent.tool('app_deploy', app)
    assertMatch(out, /v2/)
    assert(!out.includes('closed'), out)
    let stillOpen = await agent.tool('app_errors', app)
    assertStringIncludes(stillOpen, 'failed to load script /weather/app.js')
    assertStringIncludes(stillOpen, 'failed to load script /weather/w.css')
    // Beside what broke, what the vocabulary leaves unsaid, until it is said.
    assertStringIncludes(stillOpen, 'warning: no description yet: reading')
    assertStringIncludes(stillOpen, 'warning: Add an app icon as icon.svg')
    assertStringIncludes(
      await agent.tool('app_list', { space }),
      '2 open errors',
    )

    // New failures remain alongside the earlier versions' reports.
    await (await report('boom is not a function')).body?.cancel()
    assertStringIncludes(
      await agent.tool('app_errors', app),
      'weather v2: page /weather/ — boom is not a function',
    )

    await agent.tool('app_files', {
      ...app,
      files: [{
        path: 'vocab.json',
        content: words('A temperature taken, on the forecast page'),
      }, {
        path: 'icon.svg',
        content: '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 1 1">' +
          '<rect width="1" height="1" fill="blue"/></svg>',
      }],
    })
    await agent.tool('app_deploy', app)
    let said = await agent.tool('app_errors', app)
    assert(!said.includes('warning:'), said)
    assertStringIncludes(said, 'weather v1: page /weather/ — failed to load')
    assertStringIncludes(said, 'weather v2: page /weather/ — boom')
  } finally {
    await k.stop()
  }
})

// Bug 2badcf95: a module importing a file nobody deployed broke /admin/ for
// every visitor until one of them reported it. The deploy reads what its pages
// load and refuses the release that lacks one, naming the file and the
// reference, and what was live keeps serving.
test('a deploy whose page loads a file it lacks is refused, and the live release serves on', async () => {
  let k = await kernel()
  try {
    let space = unique('unfound')
    let { cookie } = await seed(k, [{ slug: space, apps: ['math'] }])
    let agent = connector(k, cookie)
    let app = { space, app: 'math' }
    let write = (files: { path: string; content: string }[]) =>
      agent.tool('app_files', { ...app, files })
    await write([{ path: 'index.html', content: '<h1>Math</h1>' }])
    assertMatch(await agent.tool('app_deploy', app), /v1/)

    let { value } = await agent.answer('app_files', {
      ...app,
      files: [
        {
          path: 'admin/index.html',
          content: '<script type="module" src="admin.js"></script>',
        },
        { path: 'admin/admin.js', content: "import './queue.js'" },
      ],
    })
    let draft = String(value?.draft)
    let deploy = () => agent.tool('app_deploy', { ...app, draft })
    let refusal = () =>
      assertRejects(
        deploy,
        Error,
        'admin/admin.js imports ./queue.js, and there is no admin/queue.js',
      )
    assertStringIncludes(
      (await refusal()).message,
      'Absent in live v1. Absent from every other open draft.',
    )
    let queue = { path: 'admin/queue.js', content: 'export let q = []' }
    let sibling = await agent.answer('app_files', {
      ...app,
      draft: 'new',
      files: [queue],
    })
    assertStringIncludes(
      (await refusal()).message,
      `Absent in live v1. Present in open draft ${sibling.value?.draft}.`,
    )
    let served = async () => {
      let res = await k.at(`${space}.yaks.app`, '/math/admin/admin.js')
      await res.body?.cancel()
      return res.status
    }
    assertEquals(await served(), 404)

    await agent.tool('app_files', { ...app, draft, files: [queue] })
    assertMatch(await deploy(), /v2/)
    assertEquals(await served(), 200)

    let deleted = await agent.answer('app_files', {
      ...app,
      draft: 'new',
      op: 'delete',
      path: queue.path,
    })
    let missing = await assertRejects(
      () => agent.tool('app_deploy', { ...app, draft: deleted.value?.draft }),
      Error,
      'Present in live v2.',
    )
    assertStringIncludes(missing.message, queue.path)
    assertEquals(await served(), 200)
  } finally {
    await k.stop()
  }
})
