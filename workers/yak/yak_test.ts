// The kernel's contract, held through the whole kernel (probe.ts `kernel`): the
// apex and its soft 404, a space and app born in the directory and served,
// the session cookie forged and signed, the file door, the graph API, and a
// route that threw becoming an error entity behind a soft page.
import { BROWSER_UA } from './report-testing.ts'
import { MODES } from '@yaks/member'
import { test } from '@yaks/testing'
import {
  assert,
  assertEquals,
  assertMatch,
  assertObjectMatch,
  assertRejects,
  assertStringIncludes,
} from '@std/assert'
import { parseHTML } from 'linkedom'
import { loadVocab } from '@yaks/vocab'
import { page } from './site/mod.ts'
import { SUBJECT } from './invite.ts'
import {
  accepted,
  CHALLENGE,
  client,
  connector,
  kernel,
  letter,
  meta,
  owned,
  seed,
  signedIn,
  signIn,
  unique,
} from './probe.ts'

// What the apex says about itself, read from the page the apex serves rather
// than pinned a second time here (T-34319). A copy of the copy goes red the
// next time the words are rewritten — 27979054 rewrote the h1 and this test
// stayed behind, unseen, because it is slow-tier. The h1 is the sentence a
// search result is built out of (site_test.ts holds it to that), so it is the
// one line worth proving reached the wire.
let flat = (html: string) => html.replace(/\s+/g, ' ')
let hello = flat(
  /<h1[^>]*>([\s\S]*?)<\/h1>/.exec(
    page('index.html'),
  )![1],
).trim()

let jeff69 = unique('jeff69')
let club70 = unique('club70')
let mayaEmail = `${unique('maya')}@example.com`
let samEmail = `${unique('sam')}@example.com`
let leeEmail = `${unique('lee')}@example.com`

test('the kernel routes, vouches, serves, and surfaces', async () => {
  let k = await kernel()
  try {
    // The apex: the home page, its assets, and a soft 404 in its voice.
    let home = await k.at('yaks.app', '/')
    assertEquals(home.status, 200)
    assertMatch(home.headers.get('x-yak-version') ?? '', /^[a-f\d-]{36}$/i)
    assertStringIncludes(flat(await home.text()), hello)
    let css = await k.at('yaks.app', '/style.css')
    assertMatch(css.headers.get('content-type') ?? '', /text\/css/)
    await css.body?.cancel()
    let lost = await k.at('yaks.app', '/no/such/page')
    assertEquals(lost.status, 404)
    assertMatch(await lost.text(), /Page not found/)
    // A dev host is the apex too; the reserved doors answer, softly.
    assertEquals((await k.at('127.0.0.1', '/')).status, 200)
    let login = await k.at('yaks.app', '/login')
    assertEquals(login.status, 200)
    // Copy may change; the page must still offer the email sign-in form.
    let { document } = parseHTML(await login.text())
    assert(
      document.querySelector(
        'form[method="post"][action="/login"] input[name="address"][type="email"][required]',
      ),
    )
    // The connector answers POST (the calls) and get (the session's stream,
    // T-32686), both to someone it knows; mcp_test.ts drives them.
    let mcp = await k.at('yaks.app', '/mcp')
    assertEquals(mcp.status, 401)
    assertEquals((await mcp.json()).error.code, 'unauthorized')
    let put = await k.at('yaks.app', '/mcp', { method: 'PUT' })
    assertEquals(put.status, 405)
    assertEquals((await put.json()).error.code, 'method_not_allowed')

    // A space nobody made, and a space made through the meta store.
    let nowhere = await k.at('nowhere.yaks.app', '/')
    assertEquals(nowhere.status, 404)
    assertMatch(await nowhere.text(), /No apps at this address/)
    let { person, cookie, eids, name: called } = await seed(k, [{
      slug: jeff69,
      apps: [],
    }])
    let agent = connector(k, cookie)
    let recipes = await agent.answer('app_new', {
      space: jeff69,
      slug: 'recipes',
      title: 'recipes',
      access: 'public',
      starter: false,
    })
    await agent.tool('app_new', {
      space: jeff69,
      slug: 'garden',
      title: 'garden',
      access: 'public',
    })
    // No app claims the bare hostname by being first (T-33040), so it lists
    // what is here, once released: a page, not a 404. home_test.ts holds
    // that page.
    await agent.tool('app_deploy', {
      space: jeff69,
      app: 'recipes',
    })
    let bare = await k.at(`${jeff69}.yaks.app`, '/', { redirect: 'manual' })
    assertEquals(bare.status, 200)
    assertStringIncludes(await bare.text(), 'href="/recipes/"')
    let slash = await k.at(`${jeff69}.yaks.app`, '/recipes', {
      redirect: 'manual',
    })
    assertEquals(slash.status, 302)
    assertEquals(slash.headers.get('location'), '/recipes/')
    let empty = await k.at(`${jeff69}.yaks.app`, '/recipes/')
    assertEquals(empty.status, 404)
    assertMatch(await empty.text(), /No apps at this address/)
    assertEquals((await k.at(`${jeff69}.yaks.app`, '/nope/')).status, 404)

    // The file door: nobody and a forgery are refused, the owner is not; the
    // planted file then serves at its path with its type.
    // A forgery is one character of the mac changed — the first one. The
    // last character of a base64url mac carries only padding bits, so
    // flipping it decodes to the same 32 bytes and verifies, which made this
    // check pass or fail with the secret of the run.
    let forged = cookie.replace(/\.(.)/, (_, c) => `.${c == 'A' ? 'B' : 'A'}`)
    let owner = client(k, `${jeff69}.yaks.app`, 'recipes', cookie)
    let nobody = client(k, `${jeff69}.yaks.app`, 'recipes')
    let forger = client(k, `${jeff69}.yaks.app`, 'recipes', forged)
    let page = '<!doctype html><h1>Our recipe box</h1>'
    assertEquals((await nobody.put('/index.html', page)).status, 401)
    assertEquals((await forger.put('/index.html', page)).status, 401)
    assertEquals((await owner.put('/index.html', page)).status, 200)
    assertEquals(
      (await owner.put('/style.css', 'h1 { color: peru }')).status,
      200,
    )
    await connector(k, cookie).tool('app_deploy', {
      space: jeff69,
      app: 'recipes',
    })
    let served = await k.at(`${jeff69}.yaks.app`, '/recipes/')
    assertEquals(served.status, 200)
    assertMatch(served.headers.get('content-type') ?? '', /text\/html/)
    // The page as written, plus the reporter and the app's own address the
    // kernel injects (apps.ts `reported`, `based`).
    let html = await served.text()
    assertStringIncludes(html, '<h1>Our recipe box</h1>')
    assertStringIncludes(html, '<base href="/recipes/">')
    let style = await k.at(`${jeff69}.yaks.app`, '/recipes/style.css')
    assertMatch(style.headers.get('content-type') ?? '', /text\/css/)
    assertEquals(await style.text(), 'h1 { color: peru }')
    // A place inside the app, named by a path with no file behind it: the
    // page itself answers, reporter and all, and routes on the pathname
    // (T-32769). A missing file — it has an extension — is still nothing.
    let deep = await k.at(`${jeff69}.yaks.app`, '/recipes/recipes/42')
    assertEquals(deep.status, 200)
    assertMatch(deep.headers.get('content-type') ?? '', /text\/html/)
    let inside = await deep.text()
    assertStringIncludes(inside, '<h1>Our recipe box</h1>')
    assertStringIncludes(inside, 'data-yak-at="/recipes/"')
    // And the base, which is what keeps a relative `./api/client.js` on this
    // page pointing at the app rather than at its depth (T-32907).
    assertStringIncludes(inside, '<base href="/recipes/">')
    assertEquals(
      (await k.at(`${jeff69}.yaks.app`, '/recipes/missing.css')).status,
      404,
    )
    // An app's platform manifest is not one of its pages (C-32869 item 3):
    // the server code and the manifest answer the same nothing an
    // unknown path does, however the address spells them — while a member
    // still reads them back through `app_files`.
    let files = connector(k, cookie)
    let inRecipes = (args: Record<string, unknown>) =>
      files.tool('app_files', { space: jeff69, app: 'recipes', ...args })
    await inRecipes({
      files: [
        { path: 'worker.js', content: 'export default { fetch: () => 0 }' },
        { path: 'vocab.json', content: '{}' },
      ],
    })
    for (
      let path of ['worker.js', 'vocab.json', '%77orker.js']
    ) {
      assertEquals(
        (await k.at(`${jeff69}.yaks.app`, `/recipes/${path}`)).status,
        404,
        path,
      )
    }
    assertStringIncludes(
      await inRecipes({ op: 'read', path: 'worker.js' }),
      'export default',
    )
    // Another app in the space has its own files and its own store.
    assertEquals((await k.at(`${jeff69}.yaks.app`, '/garden/')).status, 404)

    // The graph API: the route reaches the app's stored handle, the session
    // is vouched for, and a batch round-trips. A viewer may read and not write.
    let who = await (await k.at(`${jeff69}.yaks.app`, '/recipes/api/graph', {
      headers: { cookie },
    })).json()
    let [app] = await meta(k).query(
      `.entity.eid=${recipes.value!.eid}&?app`,
    )
    let store = (app.app as { store: string }).store
    assert(store, 'the app has a store handle')
    assertEquals(who.db, `do:${store}`)
    assertEquals(who.person, person)
    assertEquals(who.role, 'owner')
    let anon = await (await k.at(`${jeff69}.yaks.app`, '/recipes/api/graph'))
      .json()
    assertEquals([anon.person, anon.role], [null, null])
    // And the door a page asks before it asks a person for anything
    // (T-32679): who they are, what this app lets them do, and where signing
    // in happens if it lets them do nothing. It answers everyone.
    let asMe = (cookie?: string) =>
      k.at(`${jeff69}.yaks.app`, '/recipes/api/who', {
        headers: cookie ? { cookie } : {},
      }).then((r) => r.json())
    let me = await asMe(cookie)
    assertObjectMatch(me, {
      person,
      name: called,
      role: 'owner',
      reads: true,
      writes: true,
      signIn: null,
    })
    assert(typeof me.via == 'string' && me.via)
    assertEquals((await asMe(cookie)).via, me.via)
    let guest = await asMe()
    assertEquals([guest.person, guest.name, guest.role], [null, null, null])
    assertEquals([guest.reads, guest.writes], [true, false])
    assertMatch(guest.signIn, /^https:\/\/yaks\.app\/login\?return=/)
    let cake = crypto.randomUUID()
    // A refusal answers a sentence beside its code: the page catches it and
    // shows it, and the person's agent reads it after that (C-32574 item 2,
    // where a club member's vote showed them the bare code).
    let refusal = await nobody.post([])
    assertEquals(refusal.status, 401)
    let said = (await refusal.json()).error
    assertEquals(said.code, 'not_a_writer')
    assertEquals(said.message, 'sign in to change this app')
    // ...and where signing in happens, holding this page as its return
    // address, so the person comes back to it (T-32593).
    assertMatch(said.signIn, /^https:\/\/yaks\.app\/login\?return=/)
    await owner.applied([
      { entity: { eid: cake }, doc: { title: "Grandma's lemon cake" } },
    ])
    let [hit] = await owner.get(`id=${cake}&?doc&?created`)
    assertEquals((hit.created as { via: string }).via, me.via)
    assertEquals((hit.doc as { title: string }).title, "Grandma's lemon cake")
    assertEquals(await nobody.get(`id=${cake}&?doc&?created`), [hit])
    // A body is stored as a content-addressed blob entity, so the store's own
    // rows live in the spine a filter selects from. A listing must answer docs
    // and nothing else: the tester's first list rendered `undefined` for each
    // blob it got back (C-32498 item 4). An empty needle is the case that found
    // it — `.doc.title~=` asks whether the property is there, not whether every
    // string contains ''.
    let pie = crypto.randomUUID()
    await owner.applied([
      { entity: { eid: pie }, doc: { title: 'Rhubarb pie', body: 'rhubarb' } },
    ])
    let listing = await owner.get('.doc.title~=')
    assertEquals(
      listing.map((r) => (r.doc as { title: string }).title).sort(),
      [
        "Grandma's lemon cake",
        'Rhubarb pie',
      ],
    )
    assert(
      (await owner.get('.created.at')).every((r) => !r.blob),
      'a filter answers the graph, never the store rows behind it',
    )
    // A body is content-addressed but it is not a row: the text is kept once
    // beside the graph (@yaks/blob), not as a second entity wearing `blob`, so
    // there is nothing here to leave out of a listing in the first place.
    assertEquals(await owner.get('.blob'), [])
    assertEquals(
      await client(k, `${jeff69}.yaks.app`, 'garden').get(`id=${cake}`),
      [],
    )
    let maya = crypto.randomUUID()
    await owner.applied([
      { entity: { eid: maya }, person: {} },
    ])
    // The directory is written through the graph tier, by the owner of `yak`
    // — the only door into the meta store there is.
    await meta(k).apply([
      { entity: { eid: maya }, person: {} },
      { member: { space: eids[jeff69], person: maya, role: 'viewer' } },
    ])
    let viewer = client(
      k,
      `${jeff69}.yaks.app`,
      'recipes',
      await signedIn(k, maya),
    )
    let seen = await viewer.post([])
    assertEquals(seen.status, 403)
    assertStringIncludes(
      (await seen.json()).error.message,
      'read this app but not change it',
    )
    assertEquals((await viewer.put('/x.txt', 'no')).status, 403)
    assertEquals((await viewer.get(`id=${cake}`)).length, 1)

    // The space's index is public, while the directory store's rows are
    // reached through the authenticated graph tier rather than app APIs.
    let yak = await k.at('yak.yaks.app', '/')
    assertEquals(yak.status, 200)
    let front = await yak.text()
    assertStringIncludes(front, 'yak')
    assert(!front.includes('/platform/'))
    for (
      let path of [
        '/platform/',
        '/platform/api/query?.signin',
        '/platform/api/apply',
        '/platform/api/ws',
        '/platform/api/graph',
      ]
    ) {
      for (let as of [undefined, cookie, await signedIn(k, maya)]) {
        let shut = await k.at('yak.yaks.app', path, {
          headers: as ? { cookie: as } : {},
        })
        assertEquals(
          shut.status,
          404,
          `${path} as ${as ? 'someone' : 'nobody'}`,
        )
        // A page's address answers the page; an API's, a refusal in JSON.
        assertMatch(
          await shut.text(),
          path.includes('/api/')
            ? /no app at that address/
            : /No apps at this address/,
        )
      }
    }

    // Bad escapes name no file and never create a platform exception.
    for (let path of ['%c0', '%', '%GG', '%E0%A4%A']) {
      let missing = await k.at(`${jeff69}.yaks.app`, `/recipes/${path}`)
      assertEquals(missing.status, 404)
      assertMatch(await missing.text(), /No apps at this address/)
    }
    assertEquals(await owner.get('.exception'), [])

    // The app's own page failure crosses the tracker queue with its catch
    // context; it writes no exception or error into the app's graph.
    let beforeReport = k.reported.length
    let filed = await k.at(`${jeff69}.yaks.app`, '/recipes/api/report', {
      method: 'POST',
      headers: { 'user-agent': BROWSER_UA, 'content-type': 'application/json' },
      body: JSON.stringify({
        message: 'whisk is not a function',
        stack: 'TypeError: whisk is not a function\n' +
          `    at https://${jeff69}.yaks.app/recipes/index.html:42:9`,
        url: `https://${jeff69}.yaks.app/recipes/`,
      }),
    })
    assertEquals(filed.status, 204)
    let [broken] = k.reported.slice(beforeReport)
    assert(broken, 'a tracker occurrence')
    let ex = broken.exception as { value: string; stack: string }
    assertEquals(
      (broken.error as { tags: { request: string } }).tags.request,
      'page /recipes/',
    )
    assertEquals(ex.value, 'whisk is not a function')
    assertMatch(ex.stack, /index\.html:42/)
    assertEquals(await owner.get('.exception'), [])
    assertEquals(await owner.get('.error'), [])
    // A signed-in page's write says who saved it: the kernel vouches for the
    // person, the store learns them as a row of its own, and `created.by` is
    // theirs (T-32534). A break the kernel reported names nobody. The stamp
    // comes back because the filter named it — a listing that did not ask
    // carries the rows a person saved and no bookkeeping, at this door and at
    // the tools' alike (listing.ts, C-32574 item 5).
    let [mine] = await owner.get('.doc&.created')
    // A reference to a person answers `{eid, name}` (T-32733), so the byline
    // is on the row and the eid is still what a write takes.
    assertEquals((mine.created as { by: { eid: string } }).by.eid, person)
    assertEquals((await owner.get('.doc'))[0].created, undefined)
    assertEquals(
      ((await owner.get('.person'))[0].entity as { eid: string }).eid,
      person,
    )
    assertEquals(broken.created, undefined)

    // The kernel flag is the kernel's: a client sending it is still a client,
    // and its server-owned batch is refused.
    let forgedFlag = await k.at(`${jeff69}.yaks.app`, '/recipes/api/apply', {
      method: 'POST',
      headers: { cookie, 'x-yak-kernel': '1' },
      body: JSON.stringify([{
        entity: { eid: crypto.randomUUID() },
        exception: { value: 'forged' },
      }]),
    })
    assertEquals(forgedFlag.status, 400)
    assertStringIncludes(
      (await forgedFlag.json()).error.message,
      'exception.value is server-owned',
    )
    assertEquals(await owner.get('.exception'), [])
  } finally {
    await k.stop()
  }
})

// What an app lets a stranger with the link do (T-32504), and the guest list
// beside it: three apps, one per access word, each asked by the person who
// owns it, by nobody at all, and by someone invited into the space by email.
test('an app says who may read it and who may write it', async () => {
  let k = await kernel()
  try {
    // He signs in for real: the address is his.
    let { cookie, email, name, person } = await signIn(k)
    let agent = connector(k, cookie)
    await owned(k, person, club70, `Book ${club70}`)
    let born = (slug: string, access?: string) =>
      agent.tool('app_new', {
        space: club70,
        slug,
        title: slug,
        ...(access ? { access } : {}),
      })
    // Every tool that sets access says what it means where it is felt: what
    // happens when the person sends someone the link.
    assertStringIncludes(
      await born('list', 'public'),
      'only its members can change it',
    )
    assertStringIncludes(
      await born('vote', 'open'),
      'anyone with the link can use it',
    )
    assertStringIncludes(
      await born('diary'),
      'only its members can see it',
    )
    await assertRejects(
      () => born('junk', 'sideways'),
      Error,
      `access: wants one of ${
        MODES.map((m) => `"${m}"`).join(', ')
      }, not "sideways"`,
    )

    let owner = (app: string) => client(k, `${club70}.yaks.app`, app, cookie)
    let anyone = (app: string) => client(k, `${club70}.yaks.app`, app)
    let line = (title: string) => [{
      entity: { eid: crypto.randomUUID() },
      doc: { title },
    }]
    for (let app of ['list', 'vote', 'diary']) {
      await owner(app).applied(line(`the ${app}`))
    }

    // Public: anyone with the link reads, and a stranger's write
    // is refused — 401, because nobody signed in.
    assertEquals((await anyone('list').get('.doc')).length, 1)
    let refused = await anyone('list').post(line('not mine to add'))
    assertEquals(refused.status, 401)
    assertEquals((await refused.json()).error.code, 'not_a_writer')

    // open: the vote page. Anyone with the link writes, without signing in.
    await anyone('vote').applied(line('my vote'))
    assertEquals((await anyone('vote').get('.doc')).length, 2)
    // Which the page can know on load (T-32679): `/api/who` says a stranger
    // writes here, and that their write will carry no `created.by` — so a
    // page wanting a byline asks them their name itself (C-32675 item 5).
    let voter = await (await k.at(`${club70}.yaks.app`, '/vote/api/who')).json()
    assertEquals([voter.person, voter.writes], [null, true])
    // Signing in is still offered — an open app may want named guests — it is
    // simply not the way through here.
    assertMatch(voter.signIn, /^https:\/\/yaks\.app\/login\?return=/)
    // `/api/me` is the name pages shipped before `who` ask it by, and it
    // answers them the same, but for the address they sign in back to and
    // the browser each stranger's request came in as.
    let shipped = await (await k.at(`${club70}.yaks.app`, '/vote/api/me'))
      .json()
    let standing = (
      { signIn: _, via: __, ...rest }: Record<string, unknown>,
    ) => rest
    assertEquals(standing(shipped), standing(voter))

    // Private by default: members only, and the page is part of what they see
    // (C-32607 item 5). A stranger is sent to sign in, holding the page as
    // the address to come back to; its owner reads it.
    await agent.tool('app_files', {
      space: club70,
      app: 'diary',
      op: 'write',
      path: 'index.html',
      content: '<!doctype html><h1>the diary</h1>',
    })
    await agent.tool('app_deploy', { space: club70, app: 'diary' })
    let stranger = await k.at(`${club70}.yaks.app`, '/diary/', {
      redirect: 'manual',
    })
    assertEquals(stranger.status, 303)
    assertMatch(
      stranger.headers.get('location') ?? '',
      /^https:\/\/yaks\.app\/login\?return=.*%2Fdiary%2F$/,
    )
    assertEquals(
      (await k.at(`${club70}.yaks.app`, '/diary/', { headers: { cookie } }))
        .status,
      200,
    )
    // A pretty path inside it is the same page, so it is hidden the same way:
    // the fallback is served behind the access rule, never around it.
    let deeper = await k.at(`${club70}.yaks.app`, '/diary/entries/7', {
      redirect: 'manual',
    })
    assertEquals(deeper.status, 303)
    assertMatch(
      deeper.headers.get('location') ?? '',
      /^https:\/\/yaks\.app\/login\?return=/,
    )
    assertEquals(
      (await k.at(`${club70}.yaks.app`, '/diary/entries/7', {
        headers: { cookie },
      })).status,
      200,
    )
    // What a browser may keep of each of them (T-33176). A private app's
    // bytes must never sit in a shared cache — access is decided per viewer,
    // so a proxy holding one member's copy would hand it to a stranger — and
    // `private` is the word that says so. A public app's may. Neither is held
    // past a revalidation, because an app's files serve live: `no-cache` plus
    // an ETag makes the return visit a 304 with no bytes rather than a copy
    // nobody checked.
    await agent.tool('app_files', {
      space: club70,
      app: 'list',
      op: 'write',
      path: 'index.html',
      content: '<!doctype html><h1>the list</h1>',
    })
    await agent.tool('app_deploy', { space: club70, app: 'list' })
    let open_ = await k.at(`${club70}.yaks.app`, '/list/')
    assertEquals(open_.headers.get('cache-control'), 'public, no-cache')
    let tag = open_.headers.get('etag') ?? ''
    assertMatch(tag, /^W\/"[0-9a-f]{32}"$/)
    await open_.body?.cancel()
    let again = await k.at(`${club70}.yaks.app`, '/list/', {
      headers: { 'if-none-match': tag },
    })
    assertEquals(again.status, 304)
    assertEquals(await again.text(), '')
    let mine = await k.at(`${club70}.yaks.app`, '/diary/', {
      headers: { cookie },
    })
    assertEquals(mine.headers.get('cache-control'), 'private, no-cache')
    // The inner Files entrypoint may hold release bytes for a year, while the
    // gateway's private response must be revalidated for this viewer.
    assertEquals(mine.headers.get('x-yak-sha'), null)
    await mine.body?.cancel()
    // The same holds for a public app: the browser is told `no-cache`, never
    // the year the shared cache holds the bytes for.
    let seen = await k.at(`${club70}.yaks.app`, '/list/')
    assertEquals(seen.headers.get('x-yak-sha'), null)
    assertEquals(seen.headers.get('cache-control'), 'public, no-cache')
    await seen.body?.cancel()

    // Every door that reads the app is shut to a stranger, its store's name
    // and size and its connections' sentinels as much as its rows.
    for (let door of ['query?.doc', 'graph', 'env', 'fetch?url=https://a.b']) {
      let shut = await k.at(`${club70}.yaks.app`, `/diary/api/${door}`)
      assertEquals(shut.status, 401, door)
      assertEquals((await shut.json()).error.code, 'not_a_reader', door)
    }
    // A page loads the words its store speaks, the byline the store stamps as
    // much as its own, and asks them as the store does; a stranger is told
    // none of them.
    let spoken = await k.at(`${club70}.yaks.app`, '/diary/api/vocab.json', {
      headers: { cookie },
    })
    assertEquals(loadVocab(await spoken.json()).aim('created.by'), [
      { comp: 'created', prop: 'by' },
    ])
    let unspoken = await k.at(`${club70}.yaks.app`, '/diary/api/vocab.json')
    assertEquals(unspoken.status, 401)
    await unspoken.body?.cancel()
    assertEquals((await anyone('diary').post(line('no'))).status, 401)
    assertEquals((await owner('diary').get('.doc')).length, 1)

    // The guest list: an invitation is an address, and the person behind it is
    // minted here so their sign-in later finds this same row.
    let said = await agent.tool('member_add', {
      space: club70,
      email: ` ${mayaEmail.toUpperCase()} `,
      app: 'diary',
      name: 'Maya',
    })
    assertStringIncludes(
      said,
      `${mayaEmail} is invited as an editor of ${club70}`,
    )
    // The answer says the letter went, and never carries the accept link:
    // that is the invited address's alone (invite.ts, T-37880).
    assertStringIncludes(said, 'the invitation is on its way')
    assertEquals(said.includes('/invite?t='), false)
    // The letter carries it, from the platform's own sender, under fixed
    // words, saying who invited them and what signing in takes.
    let invite = await letter(k, mayaEmail, 'invited you')
    assertEquals(invite.subject, SUBJECT)
    // Both people in the body by name: the one who invited, and the one
    // invited — the address is the envelope, never what anyone is called
    // (T-32654).
    assertStringIncludes(invite.body, `${name} invited you`)
    assertStringIncludes(invite.body, 'Hi Maya,')
    assertStringIncludes(invite.body, '/invite?t=')
    assertStringIncludes(invite.body, mayaEmail)
    assertStringIncludes(invite.body, 'no account to make first')
    // And the name the invitation gave is hers until she says otherwise, so
    // an app she writes in names her (T-32654).
    let [named] = await meta(k).query(
      `.person&.email.address=${mayaEmail}&?doc`,
    )
    assertEquals((named.doc as { title: string }).title, 'Maya')
    // An invitation with nothing added is the letter above, unchanged; with a
    // note, the inviter's own words ride at the top of it, attributed and
    // quoted, so nobody reads them as the platform's (T-32963).
    let hello = 'Come add what you are bringing — potluck is Saturday at 6.'
    let withNote = await agent.tool('member_add', {
      space: club70,
      email: samEmail,
      app: 'list',
      name: 'Sam',
      note: hello,
    })
    assertStringIncludes(withNote, 'your note are on its way')
    let noted = await letter(k, samEmail, hello)
    assertStringIncludes(noted.body, `Hi Sam,\n\n${name} wrote:\n\n> ${hello}`)
    assert(
      noted.body.indexOf(hello) < noted.body.indexOf('invited you to'),
      'the note is under the platform lines',
    )
    assertStringIncludes(noted.body, '/invite?t=')
    // A note past a paragraph is refused in a sentence — and refused before
    // anything is written, so an invitation and its note stand or fall
    // together rather than half-arriving.
    await assertRejects(
      () =>
        agent.tool('member_add', {
          space: club70,
          email: leeEmail,
          note: 'x'.repeat(501),
        }),
      Error,
      'a note is at most 500',
    )
    assertEquals(
      (await meta(k).query(`.person&.email.address=${leeEmail}`))
        .length,
      0,
    )
    // An app the space does not have is a refusal, not a link to nothing.
    await assertRejects(
      () =>
        agent.tool('member_add', {
          space: club70,
          email: mayaEmail,
          app: 'nope',
        }),
      Error,
      `no app nope in ${club70}`,
    )
    let [row] = await meta(k).query(
      `.person&.email.address=${mayaEmail}`,
    )
    let maya = row.entity.eid
    let mayaIn = await signedIn(k, maya)
    // Hers once she accepts, and it lands her on the app she was invited to,
    // never the space root, which answers nothing here (C-32624 item 4).
    assertEquals(
      await accepted(k, mayaEmail, mayaIn),
      `https://${club70}.yaks.app/diary/`,
    )
    let editor = (app: string) => client(k, `${club70}.yaks.app`, app, mayaIn)
    // She was invited to one app (T-37615), so the app beside it is somebody
    // else's: a signed-in stranger at a public list, who reads it and does
    // not write it.
    assertEquals((await editor('list').post(line('her line'))).status, 403)
    assertEquals((await anyone('list').get('.doc')).length, 1)
    // The private app she was invited to is hers to read and to write — its
    // page included.
    await editor('diary').applied(line('her secret'))
    assertEquals((await editor('diary').get('.doc')).length, 2)
    assertEquals(
      (await k.at(`${club70}.yaks.app`, '/diary/', {
        headers: { cookie: mayaIn },
      }))
        .status,
      200,
    )
    // She writes that app's data and is on no roster at all, so who belongs
    // to the club is not hers to say — and the refusal says which it is.
    await assertRejects(
      () =>
        connector(k, mayaIn).tool('member_add', {
          space: club70,
          email: 'someone@example.com',
        }),
      Error,
      `not a member of ${club70}`,
    )

    // Taken back out, she is a signed-in stranger: 403, not 401.
    assertStringIncludes(
      await agent.tool('member_remove', {
        space: club70,
        email: mayaEmail,
        app: 'diary',
      }),
      `${mayaEmail} no longer holds ${club70}/diary`,
    )
    assertEquals((await editor('list').post(line('again'))).status, 403)
    let out = await k.at(`${club70}.yaks.app`, '/diary/api/query?.doc', {
      headers: { cookie: mayaIn },
    })
    assertEquals(out.status, 403)
    // Signed in and nobody here: the page is the nothing-here a wrong address
    // gets, never a redirect to a sign-in she has already done.
    let gone = await k.at(`${club70}.yaks.app`, '/diary/', {
      headers: { cookie: mayaIn },
      redirect: 'manual',
    })
    assertEquals(gone.status, 404)
    assertMatch(await gone.text(), /No apps at this address/)
    // Taking her out again is done, not a refusal that draws retries.
    for (let app of ['diary', undefined]) {
      assertStringIncludes(
        await agent.tool('member_remove', {
          space: club70,
          email: mayaEmail,
          app,
        }),
        'nothing to remove',
      )
    }

    // A space is never left with nobody to say who belongs. He is found by
    // the address he signed in with — the row his sign-in wrote.
    await assertRejects(
      () => agent.tool('member_remove', { space: club70, email }),
      Error,
      'Add or promote another owner on the People page first.',
    )
    await assertRejects(
      () => agent.tool('member_add', { space: club70, email, role: 'editor' }),
      Error,
      'Add or promote another owner on the People page first.',
    )

    // The word is not fixed at birth: a list the whole club may add to, and
    // then a list shut to everyone but them.
    assertStringIncludes(
      await agent.tool('app_set', {
        space: club70,
        app: 'list',
        access: 'open',
      }),
      'anyone with the link can use it',
    )
    await anyone('list').applied(line('everyone can now'))
    assertEquals((await anyone('list').get('.doc')).length, 2)
    await agent.tool('app_set', {
      space: club70,
      app: 'list',
      access: 'private',
    })
    assertEquals(
      (await k.at(`${club70}.yaks.app`, '/list/api/query?.doc')).status,
      401,
    )
  } finally {
    await k.stop()
  }
})

// The OpenAI apps directory verifies the domain by fetching one well-known URL
// and reading the token as the whole body: the bytes have to be exact, no
// trailing newline, and only at the apex — a space host never serves it.
test('the apex serves the OpenAI apps challenge token, exactly', async () => {
  let token = CHALLENGE
  let k = await kernel()
  try {
    let res = await k.at('yaks.app', '/.well-known/openai-apps-challenge')
    assertEquals(res.status, 200)
    assertEquals(res.headers.get('content-type'), 'text/plain; charset=utf-8')
    let body = await res.text()
    assertEquals(body, token)
    assert(!body.endsWith('\n'), 'the token carries a trailing newline')
    // A space host never gets it. The path is the platform's at every
    // hostname (@yaks/platform/routes `platform`), so no app can answer it — and the
    // token is the apex's own, so it does not travel there either.
    let onSpace = await k.at(
      'nobody.yaks.app',
      '/.well-known/openai-apps-challenge',
    )
    assertEquals(onSpace.status, 404)
    assert((await onSpace.text()) != token)
  } finally {
    await k.stop()
  }
})
