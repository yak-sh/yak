// An app installed from somebody else's release runs like the space's own apps
// (C-37980), and the sandbox (@yaks/platform/installs, D-37901) is its owner's
// option, on a local kernel. Unsandboxed, a copy is served clean, hears the
// cookie and borrows the space's words. Sandboxed, its page is walled, its API
// hears its page token and never the cookie, one app's token opens no other, it
// keeps its words to itself, and it keeps a page's storage.
import { test } from '@yaks/testing'
import { talkPath } from '@yaks/platform/routes'
import { parseHTML } from 'linkedom'
import {
  assert,
  assertEquals,
  assertMatch,
  assertRejects,
  assertStringIncludes,
} from '@std/assert'
import { connector, kernel, owned, signIn, txt, vocabFile } from './probe.ts'
import { token as hash } from '@yaks/graph'

test('an installed copy runs like its space, or sandboxed', async () => {
  let k = await kernel()
  try {
    let me = await signIn(k)
    let agent = connector(k, me.cookie)
    let tag = crypto.randomUUID().slice(0, 8)
    let pub = `pub-${tag}`
    let home = `home-${tag}`
    let offer = `notes-${tag}`
    let wrote = async (space: string, app: string) => {
      await owned(k, me.person, space)
      await agent.tool('app_new', {
        blank: true,
        space,
        slug: app,
        title: app,
      })
      await agent.tool('app_files', {
        space,
        app,
        files: [
          { path: 'index.html', content: '<h1>notes</h1>' },
          {
            path: 'vocab.json',
            content: vocabFile({ recipe: { title: txt } }),
          },
        ],
      })
      await agent.tool('app_deploy', { space, app })
    }
    await wrote(pub, 'notes')
    await agent.tool('app_publish', { space: pub, app: 'notes', name: offer })
    // The space's own app, declaring the same word first: it is the word's
    // home, which an unsandboxed copy borrows and a sandboxed one does not.
    await wrote(home, 'pantry')
    await agent.tool('app_install', { space: home, name: offer })
    await agent.tool('app_install', { space: home, name: offer, as: 'other' })
    // A published name sent as the space is refused with the caller's spaces,
    // so the next call names one of them.
    assertMatch(
      (await assertRejects(
        () => agent.tool('app_install', { space: offer, name: offer }),
        Error,
      )).message,
      new RegExp(`^no space ${offer}\\. Your spaces are ${home}, .*${pub}`),
    )
    let host = `${home}.yaks.app`
    let cookie = { cookie: me.cookie }
    let at = (path: string, init: RequestInit = {}) => k.at(host, path, init)
    let json = async (r: Response) => {
      assertEquals(r.status, 200, `${r.url}: ${await r.clone().text()}`)
      return await r.json()
    }
    let recipes = async (path: string, init: RequestInit = {}) =>
      (await json(await at(`${path}api/query?.recipe`, init))).length
    // The copy's own command, which runs as the app does (apps.ts `acting`).
    let add = (app: string) =>
      agent.tool('command', {
        app: `${home}/${app}`,
        name: 'add_recipe',
        args: { title: 'Soup' },
      })
    let post = (path: string, body: unknown, headers = {}) =>
      at(path, {
        method: 'POST',
        headers: { ...headers, 'content-type': 'application/json' },
        body: JSON.stringify(body),
      })

    // By default: no wall, a clean base, the cookie at its API, and the word
    // its space's own app homes is the one its command writes.
    let free = await at('/notes/', { headers: cookie })
    assertEquals(
      free.headers.get('content-security-policy')?.includes('sandbox'),
      false,
    )
    assertStringIncludes(await free.text(), '<base href="/notes/">')
    assertEquals(
      (await json(await at('/notes/api/who', { headers: cookie }))).person,
      me.person,
    )
    await add('notes')
    assertEquals(await recipes('/pantry/', { headers: cookie }), 1)

    // Sandboxed by its owner, and released so its words are its own.
    assertStringIncludes(
      await agent.tool('app_set', {
        space: home,
        app: 'other',
        sandboxed: true,
      }),
      'sandboxed',
    )
    await agent.tool('app_files', {
      space: home,
      app: 'other',
      files: [{
        path: 'vocab.json',
        content: vocabFile({
          recipe: { title: txt },
          private_note: { body: txt },
        }),
      }],
    })
    await agent.tool('app_deploy', { space: home, app: 'other' })

    // The connector may read the copy, but a write must name it before its
    // own words or an entity's history can put anything into its store.
    let eid = crypto.randomUUID()
    let write = (entities: unknown[], app?: string) =>
      agent.tool('graph_apply', {
        ...(app ? { app: `${home}/${app}` } : {}),
        entities,
      })
    let row = () =>
      agent.tool('graph_query', {
        app: `${home}/other`,
        q: `.entity.eid=${eid}&*`,
      }).then(JSON.parse)
    let note = {
      entity: { eid },
      private_note: { body: 'kept in the copy' },
      doc: { title: 'private' },
    }
    await assertRejects(() => write([note]), Error)
    await assertRejects(() => write([note], 'pantry'), Error)
    assertEquals(await row(), [])
    await write([note], 'other')
    await assertRejects(
      () =>
        write([{
          entity: { eid },
          $was: { private_note: { body: hash(note.private_note.body) } },
          doc: { title: 'guarded in another app' },
        }], 'pantry'),
      Error,
    )
    await assertRejects(
      () => write([{ entity: { eid }, doc: { title: 'changed by history' } }]),
      Error,
    )
    assertEquals((await row())[0].doc.title, 'private')

    // Deleting a shared eid outside the copy must leave its part standing.
    await write(
      [{ entity: { eid }, doc: { title: 'in the pantry' } }],
      'pantry',
    )
    await write([{ entity: { eid }, $delete: true }], 'pantry')
    assertEquals((await row())[0].private_note.body, 'kept in the copy')
    await write(
      [{ entity: { eid }, doc: { title: 'in the pantry' } }],
      'pantry',
    )
    await write([{ entity: { eid }, $delete: true }])
    assertEquals((await row())[0].private_note.body, 'kept in the copy')
    await write([{ entity: { eid }, $delete: true }], 'other')
    assertEquals(await row(), [])

    // A caller reaching only the sandbox has no implicit destination. Once
    // they build a sibling, its words win even though the copy came first.
    let guest = connector(k, (await signIn(k)).cookie)
    await guest.tool('app_install', { name: offer })
    await guest.tool('app_set', { app: 'notes', sandboxed: true })
    await guest.tool('app_deploy', { app: 'notes' })
    let soup = {
      entity: { eid: crypto.randomUUID() },
      recipe: { title: 'Soup' },
    }
    let change = (bundles: unknown[]) => guest.tool('graph_apply', { bundles })
    await assertRejects(() => change([soup]), Error)
    await assertRejects(
      () =>
        change([{
          entity: { eid: crypto.randomUUID() },
          doc: { title: 'Soup' },
        }]),
      Error,
    )
    // The current bundle interface can explicitly aim at the copy too.
    await change([{ ...soup, $app: 'notes' }])
    await guest.tool('app_new', {
      blank: true,
      slug: 'pantry',
      title: 'Pantry',
    })
    await guest.tool('app_files', {
      app: 'pantry',
      files: [{
        path: 'vocab.json',
        content: vocabFile({ recipe: { title: txt } }),
      }],
    })
    await guest.tool('app_deploy', { app: 'pantry' })
    await change([{
      ...soup,
      recipe: { title: 'Stew' },
      doc: { title: 'Stew' },
    }])
    for (let [app, title] of [['notes', 'Soup'], ['pantry', 'Stew']]) {
      let [saved] = JSON.parse(
        await guest.tool('graph_query', {
          app,
          q: `.entity.eid=${soup.entity.eid}&.recipe`,
        }),
      )
      assertEquals(saved.recipe.title, title)
    }

    // The page: walled, never same-origin, no referrer, and its token in the
    // base every relative URL resolves against.
    let page = await at('/other/', { headers: cookie })
    let csp = page.headers.get('content-security-policy') ?? ''
    assertStringIncludes(
      csp,
      'sandbox allow-scripts allow-forms allow-popups',
    )
    assert(!csp.includes('allow-same-origin'))
    assertEquals(page.headers.get('referrer-policy'), 'no-referrer')
    assertStringIncludes(page.headers.get('cache-control') ?? '', 'no-store')
    let html = await page.text()
    let base = /<base href="(\/other\/~([^"/]+)\/)">/.exec(html)
    assert(base, html)
    let [, mine, token] = base
    assertStringIncludes(
      html,
      `<script src="${mine}api/storage.js"></script>`,
    )
    assertStringIncludes(
      html,
      `<script data-yak-at="${mine}" data-yak-version="2" data-yak-open=`,
    )

    // The API hears the token, from its path or as a bearer, and never the
    // cookie. The page's origin is opaque, so it says `null`.
    let opaque = { origin: 'null' }
    assertEquals(
      (await json(await at('/other/api/who', { headers: cookie }))).person,
      null,
    )
    let viaPath = await at(`${mine}api/who`, { headers: opaque })
    assertEquals(viaPath.headers.get('access-control-allow-origin'), '*')
    let said = await json(viaPath)
    assertEquals([said.person, said.role], [me.person, 'owner'])
    let bearer = { authorization: `Bearer ${token}` }
    assertEquals(
      (await json(await at('/other/api/who', { headers: bearer }))).person,
      me.person,
    )
    // A cookie riding along on the token's path is taken off, not added.
    let both = await at(`${mine}api/who`, {
      headers: { ...cookie, ...opaque },
    })
    assertEquals((await json(both)).person, me.person)

    // The browser's question before a JSON write, answered for any origin.
    let pre = await at(`${mine}api/apply`, {
      method: 'OPTIONS',
      headers: {
        ...opaque,
        'access-control-request-headers': 'content-type',
      },
    })
    assertEquals(pre.status, 204)
    assertEquals(pre.headers.get('access-control-allow-origin'), '*')
    assertEquals(
      pre.headers.get('access-control-allow-headers'),
      'content-type',
    )

    // Its words stay in its own store, from its page or its command: the
    // space's own app never sees them.
    await json(
      await post(`${mine}api/apply`, [{ recipe: { title: 'Stew' } }], opaque),
    )
    await add('other')
    assertEquals(await recipes(mine), 2)
    assertEquals(await recipes('/pantry/', { headers: cookie }), 1)

    // Writing the app's code is never its page's.
    let put = await at(`${mine}api/files/evil.html`, {
      method: 'PUT',
      headers: opaque,
      body: '<p>mine now</p>',
    })
    assert(put.status == 401 || put.status == 403, `${put.status}`)
    await put.body?.cancel()

    // A link the page follows loads the page afresh at the clean address.
    let nav = await at(`${mine}index.html`, {
      redirect: 'manual',
      headers: { 'sec-fetch-mode': 'navigate' },
    })
    assertEquals(nav.status, 302)
    assertEquals(nav.headers.get('location'), '/other/index.html')
    await nav.body?.cancel()

    // Its token opens no other app.
    let elsewhere = await at(`/notes/~${token}/api/who`, { headers: opaque })
    assertEquals(elsewhere.status, 404)
    await elsewhere.body?.cancel()

    // localStorage, kept per person in the copy's own store, and handed to
    // the next page load.
    let shim = await at(`${mine}api/storage.js`, { headers: opaque })
    assertEquals(shim.status, 200)
    assertEquals(shim.headers.get('access-control-allow-origin'), '*')
    assertStringIncludes(await shim.text(), 'yak-storage')
    await json(
      await post(`${mine}api/storage`, {
        set: { theme: 'dark', '<x>': '</script>' },
      }, opaque),
    )
    assertEquals(await json(await at(`${mine}api/storage`)), {
      theme: 'dark',
      '<x>': '</script>',
    })
    let again = await (await at('/other/', { headers: cookie })).text()
    assertStringIncludes(again, '"theme":"dark"')
    assert(!again.includes('"</script>"'), 'a saved value closed the block')

    // Let out again, it runs like the space's own.
    await agent.tool('app_set', {
      space: home,
      app: 'other',
      sandboxed: false,
    })
    let out = await at('/other/', { headers: cookie })
    assertEquals(
      out.headers.get('content-security-policy')?.includes('sandbox'),
      false,
    )
    assertStringIncludes(await out.text(), '<base href="/other/">')
  } finally {
    await k.stop()
  }
})

// A copy of a stranger's release is born sandboxed (T-1857); one whose release
// passed yaks.app's code review runs like the space's own, and its updates
// take only reviewed releases while it does.
test("a stranger's unreviewed release installs sandboxed, a reviewed one does not", async () => {
  let k = await kernel()
  try {
    let maker = await signIn(k)
    let publisher = connector(k, maker.cookie)
    let mine = maker.email.split('@')[0]
    let offer = `notes-${crypto.randomUUID().slice(0, 8)}`
    let release = async (title: string) => {
      await publisher.tool('app_files', {
        space: mine,
        app: 'notes',
        files: [{
          path: 'index.html',
          content:
            `<meta property="og:image" content="card.png"><h1>${title}</h1>`,
        }],
      })
      await publisher.tool('app_deploy', { space: mine, app: 'notes' })
      await publisher.tool('app_publish', {
        space: mine,
        app: 'notes',
        name: offer,
        gallery: true,
      })
    }
    await publisher.tool('app_new', {
      blank: true,
      space: mine,
      slug: 'notes',
      title: 'Notes',
    })
    await release('v1')

    let them = await signIn(k)
    let installer = connector(k, them.cookie)
    let space = them.email.split('@')[0]
    let walled = async (app: string) =>
      ((await k.at(`${space}.yaks.app`, `/${app}/`, {
        headers: { cookie: them.cookie },
      })).headers.get('content-security-policy') ?? '').includes('sandbox')
    assertStringIncludes(
      await installer.tool('app_install', { name: offer, as: 'raw' }),
      'It runs sandboxed',
    )
    assertEquals(await walled('raw'), true)

    await connector(k, k.owner.cookie).tool('gallery_code_review', {
      app: `${mine}/notes`,
      verdict: 'approve',
      findings: 'Shows a heading.',
    })
    let said = await installer.tool('app_install', { name: offer, as: 'kept' })
    assert(!said.includes('sandboxed'), said)
    assertEquals(await walled('kept'), false)

    // v2 has no review: the copy out of the sandbox waits, the walled one moves.
    await release('v2')
    assertStringIncludes(
      await installer.tool('app_update', { app: 'kept' }),
      `v2 of ${offer} waits`,
    )
    // Its owner hears of it in their Updates, once however often it is asked.
    await installer.tool('app_update', { app: 'kept' })
    let { document } = parseHTML(
      await (await k.at(
        'yaks.app',
        talkPath('updates', space),
        { headers: { cookie: them.cookie } },
      )).text(),
    )
    let cards = [...document.querySelectorAll('[data-key]')]
      .filter((c) => c.textContent?.includes('v2 waits for review'))
    assertEquals(cards.length, 1)
    assertStringIncludes(
      await installer.tool('app_update', { app: 'raw' }),
      'from v1 to v2',
    )
    assertEquals(await walled('kept'), false)
  } finally {
    await k.stop()
  }
})
