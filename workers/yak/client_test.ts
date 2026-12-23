// The client source drives the kernel's app doors. Browser requests go
// through probe.ts's browser(), which supplies the hostname and cookie.
import {
  assert,
  assertEquals,
  assertMatch,
  assertRejects,
  assertStringIncludes,
} from '@std/assert'
import { client as keeper } from '@yaks/client'
import * as mod from '@yaks/platform/client'
import { loadVocab } from '@yaks/vocab'
import { test } from '@yaks/testing'
import { browser, client, connector, kernel, seed, unique } from './probe.ts'

// Keep each page's socket connecting so the first rows must arrive by
// HTTP. Closing the page also stops its reconnect timer when the test ends.
let open = (base: string) => {
  let page = mod.store(base, {
    connect: () => ({
      readyState: 0,
      send() {},
      addEventListener() {},
      close() {},
    }),
  })
  return Object.assign(page, { [Symbol.dispose]: page.close })
}

// A row as a page reads one: the kind that names it, the spine, and a
// component per name — what `query()` answers with, and what `subscribe()`
// keeps answering with.
type Row = {
  kind: string
  entity: { eid: string }
  doc: { title: string; body?: string }
  // A reference to somebody the store knows answers with their name beside
  // the eid (listing.ts `named`), so one query draws a list with its writers.
  created: { by: { eid: string; name: string } }
  filed: { assignee: { eid: string; name: string } }
}

test('the served client: a page saves, lists and watches', async () => {
  let k = await kernel()
  let jeff7 = unique('jeff7')
  let them = await seed(k, [{ slug: jeff7, apps: ['recipes'] }])
  let cookie = them.cookie
  let mine = browser(k, `${jeff7}.yaks.app`, cookie)
  let anyone = browser(k, `${jeff7}.yaks.app`)
  try {
    // The kernel serves one client for every app, beside the doors it wraps.
    let served = await k.at(`${jeff7}.yaks.app`, '/recipes/api/client.js')
    assertEquals(served.status, 200)
    assertMatch(served.headers.get('content-type') ?? '', /javascript/)
    await served.body?.cancel()
    // A page that already holds it is told so, without the bytes again.
    let again = await k.at(`${jeff7}.yaks.app`, '/recipes/api/client.js', {
      headers: { 'if-none-match': served.headers.get('etag') ?? '' },
    })
    assertEquals([again.status, await again.text()], [304, ''])
    let edits = await k.at(`${jeff7}.yaks.app`, '/recipes/api/_edit-query.js')
    assertEquals(edits.status, 200)
    assertMatch(edits.headers.get('content-type') ?? '', /javascript/)
    assertStringIncludes(await edits.text(), 'export const editPlanner')
    let uploads = await k.at(`${jeff7}.yaks.app`, '/recipes/api/_uploads.js')
    assertEquals(uploads.status, 200)
    assertMatch(uploads.headers.get('content-type') ?? '', /javascript/)
    assertStringIncludes(await uploads.text(), 'export const uploads')
    for (let name of ['blobs', 'replica', 'review', 'schema', 'vault']) {
      let feature = await k.at(
        `${jeff7}.yaks.app`,
        `/recipes/api/_client-${name}.js`,
      )
      assertEquals(feature.status, 200)
      assertMatch(feature.headers.get('content-type') ?? '', /javascript/)
      await feature.body?.cancel()
    }

    // The page a person would be given, and its script, run here. The import
    // is the guide's own: relative, naming no app, resolved through the base
    // the kernel gives the page (T-32907).
    let page = '<!doctype html><h1>Recipes</h1>' +
      '<script type="module">import { apply, query } from ' +
      '"./api/client.js"' +
      '</script>'
    await client(k, `${jeff7}.yaks.app`, 'recipes', cookie).put(
      '/index.html',
      page,
    )
    await connector(k, cookie).tool('app_deploy', {
      space: jeff7,
      app: 'recipes',
    })
    let html = await (await k.at(`${jeff7}.yaks.app`, '/recipes/')).text()
    assertStringIncludes(html, '"./api/client.js"')
    assertStringIncludes(html, '<base href="/recipes/">')

    assertStringIncludes(
      mod.qr(`${mine.origin}/recipes/`, 'Scan to open Recipes'),
      'aria-label="Scan to open Recipes"',
    )
    using store = open(`${mine.origin}/recipes/api/`)

    // Who is looking, asked before anything is asked of them (T-32679): the
    // page shapes itself on load instead of learning from a refusal after
    // someone has typed (C-32675 items 5 and 6).
    let owner = await store.me()
    assertEquals(owner.person, them.person)
    assertEquals(owner.name, them.name) // a name, never an address
    assertEquals([owner.role, owner.reads, owner.writes], ['owner', true, true])
    assertEquals(owner.writeOwner, true)
    let wrongOwner = await k.at(
      `${jeff7}.yaks.app`,
      '/recipes/api/apply?owned=1',
      {
        method: 'POST',
        headers: {
          cookie,
          'content-type': 'application/json',
          'x-yak-write-owner': 'anonymous',
        },
        body: JSON.stringify({ entities: [{ doc: { title: 'Unsent' } }] }),
      },
    )
    assertEquals(wrongOwner.status, 409)
    assertEquals((await wrongOwner.json()).error.code, 'write_owner_changed')
    assertEquals(await store.query('.doc'), [])
    assertEquals(owner.signIn, null) // already in; nowhere to send them
    using visitor = open(`${anyone.origin}/recipes/api/`)
    let guest = await visitor.me()
    assertEquals([guest.person, guest.name, guest.role], [null, null, null])
    // A `public` app: a stranger reads and does not write, and is told where
    // signing in happens, holding this page as its return address (T-32593).
    assertEquals([guest.reads, guest.writes], [true, false])
    assertMatch(
      guest.signIn,
      /^https:\/\/[^/]+\/recipes\/_yaks\/signin\?return=/,
    )

    // The guide's own example: a recipe saved, an alias for the eid it mints.
    let saved = await store.apply({
      entity: { eid: '$cake' },
      doc: { title: 'Lemon cake', body: '3 lemons, 200g butter...' },
    })
    let cake = saved.aliases.$cake
    assert(cake, 'the alias resolved')

    // Listed, found by their words, counted.
    let [row] = await store.query('.doc')
    assertEquals(row.entity.eid, cake)
    assertEquals(row.doc.title, 'Lemon cake')
    assertEquals((await store.search('lemon'))[0].entity.eid, cake)
    assertEquals(await store.query('.doc&.count'), { count: 1 })

    // A subscription's first rows do not wait for its socket: they come from a
    // query on the connection the page already has. Keep the socket in its
    // connecting state in process so only HTTP can supply those first rows.
    {
      let painted: Row[] | undefined
      let stop = store.subscribe('.doc', (rows: Row[]) => painted = rows)
      try {
        let first = await stop.ready
        assertEquals(first, await store.query('.doc'))
        assertEquals(painted, first)
      } finally {
        stop()
      }
    }

    // A second component on the same entity, and the filter that reads it.
    await store.apply({
      entity: { eid: cake },
      task: {},
      filed: { priority: 1 },
    })
    assertEquals(
      (await store.query('.task.status=open&?filed'))[0].filed.priority,
      1,
    )
    let filter = '.task.status=open ?filed'
    let rows = await store.query(filter)
    assertEquals(rows.length, 1)
    assertEquals(rows[0].entity.eid, cake)
    assertEquals(rows[0].filed.priority, 1)
    let stop = store.subscribe(filter, () => {})
    try {
      assertEquals(await stop.ready, rows)
    } finally {
      stop()
    }

    // A search that names no component answers the whole bundle, the way an
    // `id=` fetch does: a bare word names nothing to leave out, and a page
    // drawing cards from a search needs the app's own components (T-33144).
    // Name one and the ordinary rule is back.
    let [hit] = await store.search('lemon')
    assertEquals(hit.doc.title, 'Lemon cake')
    assertEquals(hit.filed.priority, 1)
    assert(hit.rank.score > 0)
    let [narrow] = await store.search('lemon', '.task&?filed')
    assertEquals(narrow.filed.priority, 1)
    assertEquals(narrow.doc, undefined)
    assert(narrow.rank.score > 0)

    // A second recipe: the list is oldest first, a windowed read newest.
    await store.apply([{ doc: { title: 'Plum tart' } }])
    let titles = (rows: { doc: { title: string } }[]) =>
      rows.map((r) => r.doc.title)
    assertEquals(titles(await store.query('.doc')), [
      'Lemon cake',
      'Plum tart',
    ])
    assertEquals(titles(await store.query('.doc&limit=1')), ['Plum tart'])

    // Another device writes: another tab, another phone, an agent — all the
    // same door. The page hearing it on its socket is socket_workerd_test.ts's.
    await store.apply({ entity: { eid: cake }, doc: { title: 'Lime cake' } })
    // `status` is read, never written (the guide says so): wearing `task` at
    // all is what makes a row open, so the write is the bare component.
    await store.apply({
      doc: { title: 'Fig tart', body: 'six figs, honey' },
      task: {},
    })

    // A byline, on the row: `created.by` names the writer and says what this
    // store calls them — the name they gave at sign-in — so a view that gets
    // one query still draws a name instead of "someone" (C-32730 item 5), and
    // two people on a page are told apart (C-32624 item 3). The guide's one
    // line.
    let [entry] = await store.query('.doc.title~=Fig&.created')
    assertEquals(entry.created.by.name, them.name)
    assertEquals(entry.created.by.eid.length, 36)
    // The eid is still the value a write takes: the row a page read, handed
    // straight back — and the property it lands in answers with the name too,
    // since the byline is a rule about references and not about one stamp.
    await store.apply({
      entity: { eid: entry.entity.eid },
      task: {},
      filed: { assignee: entry.created.by },
    })
    let [reread] = await store.query('.doc.title~=Fig&.created&?task&?filed')
    assertEquals(reread.filed.assignee, entry.created.by)
    let people = await store.query('.person&?doc')
    assertEquals(people.map((p: Row) => p.doc.title), [them.name])
    // Their address stays in the directory: an app's store learns a name and
    // never an address book, so a `public` app answering `.person` to a
    // stranger hands out no roster of addresses (T-32654). And a person is
    // not a row the page saved, so an ordinary listing leaves them out —
    // `.person` is how you ask.
    assertEquals('email' in people[0], false)
    assertEquals(JSON.stringify(people).includes('@'), false)
    assertEquals(
      (await store.query('.doc')).some((r: Row) => r.doc.title == them.email),
      false,
    )

    // The precondition, at the page's own door (T-37614): a write that names
    // what it was based on. Two readers of one value — two tabs, a tab and an
    // agent — each write it back, and the second one loses instead of winning
    // by being last. This is the duplicate reward the guide's store page
    // describes.
    let claimed = await store.apply({
      entity: { eid: '$claim' },
      doc: { title: 'day 1' },
    })
    let ticket = claimed.aliases.$claim
    // What both of them read, hashed the way the store hashes it.
    let read = await mod.was('day 1')
    await store.apply({
      entity: { eid: ticket },
      doc: { title: 'day 2' },
      $was: { doc: { title: read } },
    })
    await assertRejects(
      () =>
        store.apply({
          entity: { eid: ticket },
          doc: { title: 'day 2, again' },
          $was: { doc: { title: read } },
        }),
      Error,
      'has moved since it was read',
    )
    assertEquals(
      (await store.query(`id=${ticket}&.doc`))[0].doc.title,
      'day 2',
    )
    // `null` is a guard too — "I read no value" — which is how a page mints a
    // row once: the property is no longer empty, so the second write is
    // refused.
    await assertRejects(
      () =>
        store.apply({
          entity: { eid: ticket },
          doc: { title: 'day 3' },
          $was: { doc: { title: null } },
        }),
      Error,
      'has moved since it was read',
    )

    // A refusal arrives as the server's own sentence, not a status code and
    // not a machine word (C-32574 item 2) — and, when signing in is the way
    // through, the door that does it, carrying this page back (T-32593).
    let strangers = await assertRejects(
      () => visitor.apply({ doc: {} }),
      Error,
      'sign in to change this app',
    )
    assertMatch(
      (strangers as Error & { signIn: string }).signIn,
      /^https:\/\/[^/]+\/[^/]+\/_yaks\/signin\?return=/,
    )
    // And the status it came with, so the reporter can tell a no the page
    // never caught from a break (report.js).
    assertEquals((strangers as Error & { status: number }).status, 401)
    await assertRejects(
      () => store.query('work=build'),
      Error,
      'work lanes',
    )
    // A store at an address no app answers is refused in JSON, and the page
    // hears the refusal's own words, with the status beside them — never a
    // document quoted in its error line (C-32574 item 4).
    using missing = open(`${mine.origin}/nowhere/api/`)
    let dumped = await assertRejects(
      () => missing.query('.doc'),
      Error,
      'no app at that address',
    )
    assertEquals((dumped as Error & { status: number }).status, 404)
  } finally {
    await mine.stop()
    await anyone.stop()
    await k.stop()
  }
})

// Two things a page needs told once, both of them a path (C-32800 items 6
// and 7): an app's pretty paths make a relative import wrong, and `store()`
// takes an address that is a path, since every app in a space shares one
// hostname.
test('the client at a pretty path, and a sibling app by path', async () => {
  let k = await kernel()
  let nora8 = unique('nora8')
  let them = await seed(k, [{ slug: nora8, apps: ['reading', 'lending'] }])
  let mine = browser(k, `${nora8}.yaks.app`, them.cookie)
  try {
    // The page imports the client absolutely, by the app's own slug, and is
    // opened at an address that names no file — served the app's index.html
    // (T-32769). A relative import would have resolved against that address.
    let page = '<!doctype html><h1>Books</h1><script type="module">' +
      "import { query, store } from '/reading/api/client.js'</script>"
    await client(k, `${nora8}.yaks.app`, 'reading', them.cookie)
      .put('/index.html', page)
    await connector(k, them.cookie).tool('app_deploy', {
      space: nora8,
      app: 'reading',
    })
    let deep = await k.at(`${nora8}.yaks.app`, '/reading/loans/1')
    assertEquals(deep.status, 200)
    assertStringIncludes(await deep.text(), '/reading/api/client.js')
    // What the page asks for is there; what a relative path would have asked
    // for from that address is not.
    let served = await k.at(`${nora8}.yaks.app`, '/reading/api/client.js')
    assertEquals(served.status, 200)
    let missed = await k.at(`${nora8}.yaks.app`, '/reading/loans/api/client.js')
    assertEquals(missed.status, 404)
    await missed.body?.cancel()

    // The module as that page holds it: a page has an origin, which is what
    // an address that is a path resolves against.
    await served.body?.cancel()
    let held = Object.getOwnPropertyDescriptor(globalThis, 'location')
    Object.defineProperty(globalThis, 'location', {
      value: { origin: mine.origin, href: `${mine.origin}/reading/loans/1` },
      configurable: true,
    })
    try {
      using shelf = open(`${mine.origin}/lending/api/`)
      await shelf.apply({ doc: { title: 'Piranesi, lent' } })
      // The guide's exact line: a path, not a URL. `new URL` takes no bare
      // path as a base, so the documented call threw `Invalid base URL`.
      using lending = open('/lending/api/')
      assertEquals(
        (await lending.query('.doc')).map((r: Row) => r.doc.title),
        ['Piranesi, lent'],
      )
      // The doors hang under that address, so a path that names the api
      // directory without the slash still means the directory.
      using short = open('/lending/api')
      assertEquals((await short.query('.doc')).length, 1)
      // And the page's own app is a path like any other.
      using reading = open('/reading/api/')
      assertEquals(await reading.query('.doc'), [])
    } finally {
      Reflect.deleteProperty(globalThis, 'location')
      if (held) Object.defineProperty(globalThis, 'location', held)
    }
  } finally {
    await mine.stop()
    await k.stop()
  }
})

// A page that keeps its own copy of the store (@yaks/client) writes in the
// Store's wire, and the answer is what lands its write whole: the byline the
// store stamped on it names who made it, on the page that made it.
test('a page keeping a copy of its store learns who made its own write', async () => {
  let k = await kernel()
  let ivo3 = unique('ivo3')
  let them = await seed(k, [{ slug: ivo3, apps: ['recipes'] }])
  let mine = browser(k, `${ivo3}.yaks.app`, them.cookie)
  let words = await (await k.at(`${ivo3}.yaks.app`, '/recipes/api/vocab.json'))
    .json()
  let copy = keeper(loadVocab(words), [], {
    url: `${mine.origin}/recipes/api`,
    vault: false,
    wireVault: false,
  })
  try {
    let eid = crypto.randomUUID()
    let rows = copy.watch('.doc&?created', { remote: false })
    let by = () => {
      let c = rows.value[0]?.created
      return c && typeof c == 'object' && 'by' in c ? c.by : null
    }
    let applied = await copy.mutate([{
      entity: { eid },
      doc: { title: 'Plum tart' },
    }])
    let written = applied.find((b) => b.entity.eid == eid)!
    assertEquals((written.created as { by: string }).by, them.person)
    assertEquals(by(), them.person)
  } finally {
    copy.close()
    await mine.stop()
    await k.stop()
  }
})
