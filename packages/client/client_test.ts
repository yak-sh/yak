/// <reference lib="deno.ns" />
// The assembly: one call, and a graph that renders at once, agrees with the
// server afterwards, and keeps what the server will never send back.

import { test, until } from '@yaks/testing'
import { assertEquals, assertRejects, assertThrows } from '@std/assert'
import { aliasDoc, aliases, namedEid } from '@yaks/alias'
import { type Bundle, graph } from '@yaks/graph'
import { ids } from '@yaks/id/graph'
import { keyDoc, keyKeywords, keys } from '@yaks/key'
import { ram } from '@yaks/ram'
import { land, replicate } from '@yaks/sync'
import { loadVocab } from '@yaks/vocab'
import { box, boxClient, comp, COOK, server, titles } from './testing.ts'
import { client } from './client.ts'
import { stash } from './vault.ts'
import { wireDrawn, wireStash } from './wire-vault.ts'

let heldVocab = loadVocab({
  $defs: {
    doc: {
      component: true,
      type: 'object',
      properties: { title: { type: 'string' } },
    },
    draft: {
      component: true,
      type: 'object',
      sync: 'none',
      properties: { text: { type: 'string' } },
    },
  },
})
let heldServer = graph({ vocab: heldVocab, storage: ram(heldVocab) })
let heldOffline = true
let offline = new Error('offline')
let heldClient = client(heldVocab, [], {
  url: 'http://box.test',
  vault: false,
  wireVault: false,
  fetch: async (request) => {
    if (heldOffline) throw offline
    return Response.json(await heldServer.apply(await request.json()))
  },
  report: () => {},
})
let heldWrite: Bundle[] = [{
  entity: { eid: 'r1' },
  doc: { title: 'Dal' },
  draft: { text: 'less salt' },
}]
test('an acknowledged mutation waits for admission and rejects an offline server', async () => {
  await assertRejects(
    () => Promise.resolve(heldClient.mutate(heldWrite, { optimistic: false })),
    Error,
    'offline',
  )
  assertEquals(heldClient.ent('r1'), undefined)
  assertEquals(await heldServer.get(['r1']), [])
})

test('an acknowledged mutation lands only after the host accepts it', async () => {
  heldOffline = false
  await heldClient.mutate(heldWrite, { optimistic: false })
  assertEquals(comp(heldClient.ent('r1'), 'doc').title, 'Dal')
  assertEquals(
    comp((await heldServer.get(['r1']))[0], 'doc').title,
    'Dal',
  )
  assertEquals(comp(heldClient.ent('r1'), 'draft').text, 'less salt')
  assertEquals(comp((await heldServer.get(['r1']))[0], 'draft'), {})
  heldClient.close()
})

let namedKeys: (string | null)[] = []
let namedClient = client(heldVocab, [], {
  url: 'http://box.test',
  vault: false,
  wireVault: false,
  fetch: async (request) => {
    namedKeys.push(request.headers.get('idempotency-key'))
    return Response.json(await heldServer.apply(await request.json()))
  },
  report: () => {},
})
let soup: Bundle[] = [{ entity: { eid: 'r2' }, doc: { title: 'Soup' } }]
// The repeated first send is fixture state; the next act verifies key reuse.
await namedClient.mutate(soup, { key: 'soup' })
test('a named write carries its key on a repeated send', async () => {
  await namedClient.mutate(soup, { key: 'soup' })
  assertEquals(namedKeys, ['soup', 'soup'])
})
test('an unnamed acknowledged write mints an outbox key', async () => {
  try {
    await namedClient.mutate(soup, { optimistic: false })
    assertEquals(namedKeys[2]?.startsWith('outbox:'), true)
  } finally {
    namedClient.close()
  }
})

let dal = (eid = 'r1'): Bundle => ({
  entity: { eid },
  doc: { title: 'Dal' },
  recipe: { serves: 4, course: 'dinner' },
})

test('a client with no server is a whole graph on its own', () => {
  let c = boxClient()
  c.mutate([dal()])
  assertEquals(comp(c.ent('r1'), 'doc').title, 'Dal')
  assertEquals(titles(c.read('.recipe.course=dinner&?doc')), ['Dal'])
  assertEquals(c.wire, undefined)
  c.close()
})

test('a listener that throws reaches `failed` and stops no other', () => {
  let failures: [string, string][] = []
  let c = boxClient(undefined, {
    failed: (e, q) => failures.push([(e as Error).message, q]),
  })
  let q = '.recipe.course=dinner&?doc'
  let heard: string[][] = []
  c.watch(q).subscribe(() => {
    throw new Error('drawn by newer code')
  })
  c.watch(q).subscribe((rows) => heard.push(titles(rows)))
  c.mutate([dal()])
  assertEquals(heard, [['Dal']])
  assertEquals(failures, [['drawn by newer code', q]])
  c.close()
})

test('a page writes a name already held outside its cache', async () => {
  let vocab = loadVocab([keyDoc, aliasDoc, {
    $defs: {
      doc: {
        component: true,
        type: 'object',
        properties: { title: { type: 'string' } },
      },
      draft: {
        component: true,
        type: 'object',
        sync: 'none',
        properties: { text: { type: 'string' } },
      },
      note: {
        component: true,
        type: 'object',
        properties: { recipe: { type: 'string', ref: 'entity' } },
      },
    },
  }], [keyKeywords])
  let server = graph({
    storage: ram(vocab),
    vocab,
    plugins: [keys(vocab), aliases()],
  })
  let first = await server.apply([{
    entity: { eid: '$first' },
    alias: { name: 'recipe:dal' },
    doc: { title: 'Dal' },
  }])
  let eid = first.find((b) => b.$alias == '$first')!.entity.eid
  let sent: Bundle[][] = []
  let trouble: unknown[] = []
  let offline = false
  let c = client(vocab, [], {
    url: 'http://box.test',
    vault: false,
    wireVault: false,
    fetch: async (request) => {
      if (offline) throw new Error('offline')
      let batch = await request.json() as Bundle[]
      sent.push(batch)
      try {
        return new Response(JSON.stringify(await server.apply(batch)))
      } catch (error) {
        return new Response(
          JSON.stringify({
            error: 'Refused',
            message: String(error),
          }),
          { status: 400 },
        )
      }
    },
    report: (t) => trouble.push(t),
  })
  try {
    assertThrows(
      () =>
        c.mutate([{
          entity: { eid: '$typo' },
          alias: { name: 'recipe:typo' },
          doc: { titel: 'Typo' },
        }]),
      Error,
      'unknown property: doc.titel',
    )
    assertEquals(sent.length, 0)

    let out = await c.mutate([
      {
        entity: { eid: '$again' },
        alias: { name: 'recipe:dal' },
        doc: { title: 'Better dal' },
        draft: { text: 'less salt' },
      },
      { entity: { eid: '$note' }, note: { recipe: '$again' } },
    ])
    assertEquals(out.find((b) => b.$alias == '$again')?.entity.eid, eid)
    assertEquals(c.ent(eid)?.doc, { title: 'Better dal' })
    assertEquals(c.ent(eid)?.draft, { text: 'less salt' })
    assertEquals(eid, namedEid('recipe:dal'))
    assertEquals(sent[0][0].alias, { name: 'recipe:dal' })
    assertEquals(sent[0][0].draft, undefined)
    assertEquals(sent[0][1].note, { recipe: '$again' })
    assertEquals(c.read('.note')[0].note, { recipe: eid })
    assertEquals(c.read('.doc').length, 1)

    await assertRejects(
      () =>
        Promise.resolve(c.mutate([{
          entity: { eid: 'someone-else' },
          alias: { name: 'recipe:dal' },
          doc: { title: 'Wrong row' },
        }])),
      Error,
      'recipe:dal',
    )
    assertEquals(c.ent('someone-else'), undefined)
    assertEquals(c.ent(eid)?.doc, { title: 'Better dal' })

    offline = true
    await assertRejects(
      () =>
        Promise.resolve(c.mutate([{
          entity: { eid: '$offline' },
          alias: { name: 'recipe:offline' },
          doc: { title: 'Offline' },
        }])),
      Error,
      'offline',
    )
    assertEquals(c.read('.doc').length, 1)
    assertEquals(trouble.length, 2)
  } finally {
    c.close()
  }
})

let note = { entity: { eid: 'n1' }, note: { stars: 5, recipe: 'r1' } }

let readClient = boxClient()
readClient.mutate([dal(), note])

test('a read answers the rows a watch on the same query holds', () => {
  let c = readClient
  for (
    let q of [
      '.recipe.course=dinner',
      '.recipe&?doc',
      '.note.recipe=r1',
      '.doc&*',
    ]
  ) {
    let w = c.watch(q)
    assertEquals(c.read(q), w.value)
    w.close()
  }
  c.close()
})

test('API component-selected socket snapshots preserve unrelated cached components', async () => {
  let srv = server()
  await srv.graph.apply([{
    ...dal(),
    note: { stars: 5, recipe: 'r1' },
  }])
  let c = boxClient(srv)
  try {
    let unrelated = c.watch('.note')
    await c.idle()
    assertEquals(c.ent('r1')?.note, { stars: 5, recipe: 'r1' })

    let selected = c.watch('.recipe&?doc')
    await c.idle()
    assertEquals(c.ent('r1')?.note, { stars: 5, recipe: 'r1' })
    assertEquals(selected.value[0]?.doc, { title: 'Dal' })

    await srv.graph.apply([{
      entity: { eid: 'r1' },
      recipe: { serves: 6 },
      doc: null,
    }])
    await until(() => selected.value[0]?.doc === undefined)
    await c.idle()
    assertEquals(c.ent('r1')?.note, { stars: 5, recipe: 'r1' })
    assertEquals(c.ent('r1')?.doc, undefined)
    assertEquals(selected.value[0]?.recipe, { serves: 6, course: 'dinner' })
    assertEquals(selected.value[0]?.doc, undefined)
    assertEquals(c.trouble, [])
    selected.close()
    unrelated.close()
  } finally {
    c.close()
  }
})

test('a read resolves the id a person types', () => {
  let c = client(box, [ids(box)], { vault: false })
  replicate(c.graph, [
    { ...dal(), entity: { eid: 'r1', num: 7, prefix: 'R' } },
    { ...note, entity: { eid: 'n1', num: 8, prefix: 'N' } },
  ])
  assertEquals(c.read('.note.recipe=R-7').map((b) => b.entity.eid), ['n1'])
  c.close()
})

test('ent answers nothing for an entity this client never held', () => {
  let c = boxClient()
  assertEquals(c.ent('nobody'), undefined)
  c.close()
})

test('a name the page cannot place is placed by the server', async () => {
  let srv = server()
  await srv.graph.apply([dal()])
  let c = boxClient(srv)
  try {
    c.mutate([{ entity: { eid: 'n2' }, note: { recipe: 'Dal', stars: 4 } }])
    await c.idle()
    let [there] = await srv.graph.get(['n2'])
    assertEquals(comp(there, 'note').recipe, 'r1')
    assertEquals(comp(c.ent('n2'), 'note').recipe, 'r1')
    assertEquals(c.trouble, [])
  } finally {
    c.close()
  }
})

test('a write lands locally first, then on the server', async () => {
  let srv = server()
  let c = boxClient(srv)
  c.mutate([{ ...dal(), draft: { text: 'more cumin?' } }])

  // Before anything crossed the wire.
  assertEquals(comp(c.ent('r1'), 'recipe').serves, 4)

  await c.idle()
  let there = srv.graph.get(['r1']) as Bundle[]
  assertEquals(comp(there[0], 'doc').title, 'Dal')
  assertEquals(comp(there[0], 'draft'), {}) // local: it never left
  // The stamp only the server could write, reconciled back.
  assertEquals(comp(c.ent('r1'), 'created').by, COOK)
  assertEquals(c.trouble, [])
  c.close()
})

for (let transport of ['watch', 'write answer'] as const) {
  let srv = server()
  let row = {
    entity: { eid: 'r1' },
    doc: { title: 'Dal' },
    recipe: { cook: 'forgotten-cook' },
  }
  // Historical data in a probe store, admitted before word refs were strict.
  await srv.graph.storage.tx((tx) => tx.patch([row]))
  let trouble: unknown[] = []
  let watched = transport == 'watch' ? boxClient(srv) : undefined
  let c = watched ?? client(box, [], {
    vault: false,
    wireVault: false,
    url: 'http://box.test',
    report: (t) => trouble.push(t),
    fetch: async (request) => {
      let response = await srv.handler(request)
      if (!response.ok) return response
      // An accepted response can repeat stored components beside the patch.
      return Response.json(await srv.graph.get(['r1']))
    },
  })

  // The accepted response is the fixture for retention; strict caller input
  // is checked separately below. Keep response transport setup out of the read.
  if (transport == 'write answer') {
    c.mutate([{ entity: row.entity, doc: { title: 'Better dal' } }])
    await c.wire!.idle()
  }
  test(`a client holds an accepted word ref from its store: ${transport}`, async () => {
    try {
      if (transport == 'watch') {
        let w = c.watch('.recipe&?doc')
        await watched!.idle()
        assertEquals(w.ready, true)
        assertEquals(comp(w.value[0], 'recipe').cook, 'forgotten-cook')
        w.close()
      }
      assertEquals(comp(c.ent('r1'), 'recipe').cook, 'forgotten-cook')
      assertEquals(watched?.trouble ?? trouble, [])
      assertEquals(
        c.ent('r1')?.doc,
        transport == 'watch' ? row.doc : {
          title: 'Better dal',
        },
      )
    } finally {
      c.close()
    }
  })
  // Already accepted data stays readable, but cannot be copied into a new
  // caller-authored row. This admission check has a separate loaded copy.
  let strictClient = client(box, [], { vault: false, wireVault: false })
  await land(strictClient.graph, { id: 'accepted', bundles: [row] })
  test(`accepted word refs do not loosen new writes: ${transport}`, () => {
    try {
      assertThrows(
        () =>
          strictClient.mutate([{ entity: { eid: 'r2' }, recipe: row.recipe }]),
        Error,
        'forgotten-cook names nothing',
      )
      assertEquals(strictClient.ent('r2'), undefined)
    } finally {
      strictClient.close()
    }
  })
}

test('a client holds a relayed word ref while its own writes stay strict', async () => {
  let vocab = loadVocab([...box.docs, {
    $defs: {
      following: {
        component: true,
        type: 'object',
        sync: 'peers',
        properties: { of: { type: 'string', ref: 'entity' } },
      },
    },
  }])
  let c = client(vocab, [], { vault: false, wireVault: false })
  let row = { entity: { eid: 'r1' }, following: { of: 'forgotten-cook' } }
  try {
    await land(c.graph, { id: 'relay', relay: [row] })
    assertEquals(c.ent('r1')?.following, row.following)
    assertThrows(
      () => c.mutate([{ entity: { eid: 'r2' }, following: row.following }]),
      Error,
      'forgotten-cook names nothing',
    )
    assertEquals(c.ent('r2'), undefined)
  } finally {
    c.close()
  }
})

test("a caller's plugin runs on the client graph", () => {
  let seen: string[] = []
  let c = client(box, [{
    name: 'the cook',
    hooks: {
      effect: (bundles) => {
        for (let b of bundles) seen.push(b.entity.eid)
        return bundles
      },
    },
  }], { vault: false })
  c.mutate([dal()])
  assertEquals([...new Set(seen)], ['r1'])
  c.close()
})

test('close stops the watches and the socket', async () => {
  let srv = server()
  let c = boxClient(srv, { vault: stash() })
  c.watch('.recipe.course=dinner')
  await c.idle()

  c.close()
  assertEquals(c.watches.size(), 0)
  assertEquals(c.wire?.connected(), false)
})

test('a projected watch holds what it names, and keeps what it reaches', async () => {
  let srv = server()
  await srv.graph.apply([
    { entity: { eid: 'c1' }, doc: { title: 'Ada', body: 'bakes' } },
    { entity: { eid: 'c2' }, doc: { title: 'Bo' } },
    { ...dal(), recipe: { serves: 4, cook: 'c1' } },
  ])
  let c = boxClient(srv, { retention: 0 })
  let cook = c.watch('.entity.eid=c1')
  let w = c.watch('.recipe&.fields=recipe.serves,recipe.cook.doc.title')
  await c.idle()
  let dal4 = (cook: string) => ({
    entity: { eid: 'r1' },
    recipe: { serves: 4, cook },
  })
  let named = (eid: string, title: string) => ({
    entity: { eid },
    doc: { title },
  })
  assertEquals(w.value, [dal4('c1'), named('c1', 'Ada')])
  // what the projection loaded, and what it never read
  assertEquals(
    [['r1', 'recipe', 'serves'], ['r1', 'doc'], ['c1', 'doc', 'title']]
      .map(([eid, name, prop]) => c.cache.loaded(eid, name, prop)),
    [true, false, true],
  )

  // What another watch holds of an entity the projection reaches stays put
  // while the projection's own property moves.
  await srv.graph.apply([{ entity: { eid: 'c1' }, doc: { title: 'Ada L' } }])
  await c.idle()
  assertEquals(w.value, [dal4('c1'), named('c1', 'Ada L')])
  assertEquals(comp(c.ent('c1'), 'doc'), { title: 'Ada L', body: 'bakes' })

  // The reference moves: the new cook rides in, and the old one is held
  // only by the watch still on it, until that closes too.
  await srv.graph.apply([{ entity: { eid: 'r1' }, recipe: { cook: 'c2' } }])
  await c.idle()
  assertEquals(w.value, [dal4('c2'), named('c2', 'Bo')])
  assertEquals(comp(c.ent('c1'), 'doc').body, 'bakes')
  // A property the projection names and the entity no longer has is gone.
  await srv.graph.apply([{ entity: { eid: 'c2' }, doc: { title: null } }])
  await c.idle()
  assertEquals(w.value, [dal4('c2'), { entity: { eid: 'c2' } }])
  assertEquals(comp(c.ent('c2'), 'doc').title ?? null, null)
  cook.close()
  assertEquals(c.ent('c1'), undefined)
  w.close()
  assertEquals([c.ent('r1'), c.ent('c2')], [undefined, undefined])
  c.close()
})

test("a watch sees a peer's value, and nothing stores it", async () => {
  let srv = server()
  let disk = wireStash()
  let a = boxClient(srv)
  let b = boxClient(srv, { wireVault: disk, epoch: 'boot' })
  await b.ready
  let dinners = b.watch('.recipe.course=dinner&?pointing')
  a.watch('.recipe.course=dinner')
  a.mutate([dal()])
  await a.idle()
  await b.idle()
  a.mutate([{ entity: { eid: 'r1' }, pointing: { x: 3, y: 9 } }])
  await a.idle()
  assertEquals(comp(dinners.value[0], 'pointing'), { x: 3, y: 9 })
  a.mutate([{ entity: { eid: 'r1' }, recipe: { serves: 6 } }])
  await a.idle()
  await b.idle()
  assertEquals(comp(b.ent('r1'), 'recipe').serves, 6)
  assertEquals(comp(dinners.value[0], 'pointing'), { x: 3, y: 9 })
  await b.cache.idle()
  let [kept] = await disk.load('boot', 10)
  assertEquals(kept.comps.recipe?.serves, 6)
  assertEquals(kept.comps.pointing, undefined)
  a.close()
  await b.idle()
  assertEquals(comp(b.ent('r1'), 'pointing'), {})
  b.close()
})

test('a replica can leave provenance exclusively to its authority', () => {
  let c = client(box, [], { vault: false, provenance: false })
  try {
    c.mutate([dal()])
    assertEquals(c.ent('r1')?.created, undefined)
    assertEquals(c.ent('r1')?.updated, undefined)
    c.mutate([{ entity: { eid: 'r1' }, doc: { title: 'changed' } }])
    assertEquals(c.ent('r1')?.updated, undefined)
  } finally {
    c.close()
  }
})

// `a` pointing at the dinner `b` is watching. `seen()` is where `a` has its
// own finger, and where `b` last heard it was.
let pointing = async () => {
  let srv = server()
  let a = boxClient(srv), b = boxClient(srv)
  a.watch('.recipe.course=dinner')
  b.watch('.recipe.course=dinner&?pointing')
  a.mutate([dal()])
  let seen = async () => {
    for (let i = 0; i < 2; i++) await Promise.all([a.idle(), b.idle()])
    return [comp(a.ent('r1'), 'pointing'), comp(b.ent('r1'), 'pointing')]
  }
  let point = (xy: Record<string, number>) =>
    a.mutate([{ entity: { eid: 'r1' }, pointing: xy }])
  await seen()
  return { a, point, seen, done: () => [a, b].forEach((c) => c.close()) }
}

test('a watch opened later leaves what this page is saying', async () => {
  let { a, point, seen, done } = await pointing()
  point({ x: 3, y: 9 })
  await seen()
  a.watch('.recipe')
  assertEquals(await seen(), [{ x: 3, y: 9 }, { x: 3, y: 9 }])
  done()
})

test('a reconnect keeps what this page is saying, and the peers hear it again', async () => {
  let { a, point, seen, done } = await pointing()
  point({ x: 3, y: 9 })
  await seen()
  a.socket()!.close()
  a.fire()
  assertEquals(await seen(), [{ x: 3, y: 9 }, { x: 3, y: 9 }])
  done()
})

test("a page's newer value is never replaced by an older one of its own", async () => {
  let { a, point, seen, done } = await pointing()
  point({ x: 1, y: 1 })
  await seen()
  // The page loses its socket; the server still holds the old one open.
  let old = a.cut()!
  point({ x: 2, y: 2 })
  a.fire()
  assertEquals(await seen(), [{ x: 2, y: 2 }, { x: 2, y: 2 }])
  old.close() // and at last the server hears it
  assertEquals(await seen(), [{ x: 2, y: 2 }, { x: 2, y: 2 }])
  done()
})

test('a page shows the rows its server drew it from until its subscription answers, which replaces them', async () => {
  let srv = server()
  let writer = boxClient(srv)
  writer.watch('.recipe')
  writer.mutate([dal('r1'), { ...dal('r2'), doc: { title: 'Soup' } }])
  await writer.idle()
  // Drawn before r1 was renamed and r3 deleted, and before r2 was made.
  let drawn = [
    { ...dal('r1'), doc: { title: 'Old dal' } },
    { ...dal('r3'), doc: { title: 'Gone' } },
  ]
  let page = boxClient(srv, {
    wireVault: wireStash({ epoch: 'page', rows: drawn }),
    epoch: 'page',
  })
  await page.ready
  let dinners = page.watch('.recipe.course=dinner&?doc')
  assertEquals(dinners.ready, false)
  assertEquals(titles(dinners.value).sort(), ['Gone', 'Old dal'])
  await page.idle()
  assertEquals(dinners.ready, true)
  assertEquals(titles(dinners.value).sort(), ['Dal', 'Soup'])
  assertEquals(page.ent('r3'), undefined)
  writer.close()
  page.close()
})

test('a page its server drew never shows what an earlier page kept, and keeps what it hears for later', async () => {
  let srv = server()
  let writer = boxClient(srv)
  writer.watch('.recipe')
  writer.mutate([dal('r1'), { ...dal('r2'), doc: { title: 'Soup' } }])
  await writer.idle()
  // Kept by a page an hour ago: r3, deleted since.
  let kept = wireStash({
    epoch: 'page',
    rows: [{ ...dal('r3'), doc: { title: 'Gone' } }],
  })
  let page = boxClient(srv, {
    wireVault: wireDrawn(kept, [{ ...dal('r1'), doc: { title: 'Old dal' } }]),
    epoch: 'page',
  })
  await page.ready
  let dinners = page.watch('.recipe.course=dinner&?doc')
  assertEquals(titles(dinners.value), ['Old dal'])
  await page.idle()
  assertEquals(titles(dinners.value).sort(), ['Dal', 'Soup'])
  await page.cache.idle()
  let held = await kept.load('page', 10)
  assertEquals(held.map((r) => r.eid).sort(), ['r1', 'r2', 'r3'])
  assertEquals(held.find((r) => r.eid == 'r1')?.comps.doc, { title: 'Dal' })
  writer.close()
  page.close()
})
