/// <reference lib="deno.ns" />
// The tool surface, end to end, through the SDK's own client: what is listed,
// what a call answers, and whose name is on what it wrote. The client validates
// every structured reply against the tool's published outputSchema, so a
// schema that stopped describing its answer fails here.

import { test } from '@yaks/testing'
import { assert, assertEquals, assertStringIncludes } from '@std/assert'
import { type Bundle, derivedEid, graph, minted, who } from '@yaks/graph'
import { loadVocab, type VocabDoc } from '@yaks/vocab'
import { toolsDoc } from '@yaks/tools'
import { ram } from '@yaks/ram'
import { comp, connect, result, shop, shopGraph, text } from './testing.ts'
import { roster } from './server.ts'
import { core, inputSchemaOf, translated } from './tools.ts'
import { toolCheck, toolsSaid } from '@yaks/vocab/tools'
import { graphDoc } from '@yaks/graph/vocab'
import { rosterLine, rosterVersion } from './roster.ts'

let MEMBER = derivedEid('fixture:m1')

let ada = { by: MEMBER }
let spring: Bundle = {
  entity: { eid: 'b1' },
  doc: { title: 'The Left Hand of Spring' },
  book: { price: 12, status: 'shelved' },
}

// The names the generic tools answered to before, as [tool, old, now].
let FORMER = [
  ['graph_apply', 'change', 'bundles'],
  ['graph_apply', 'entities', 'bundles'],
  ['graph_query', 'filter', 'q'],
  ['graph_query', 'query', 'q'],
  ['search', 'text', 'words'],
]

let bundles = (out: unknown): Bundle[] => {
  assert(Array.isArray(out), 'expected bundles')
  return out
}

// The tool names a client is offered. `listTools()` answers a loosely typed
// result, so the row shape is named here rather than inferred.
let listed = async (
  client: Awaited<ReturnType<typeof connect>>,
): Promise<string[]> =>
  (await client.listTools()).tools.map((t: { name: string }) => t.name)

let called = async (
  client: Awaited<ReturnType<typeof connect>>,
  name: string,
  args: Record<string, unknown> = {},
) => await client.callTool({ name, arguments: args })

test('the generic tier is what it lists', async () => {
  let client = await connect()
  let names = (await listed(client)).sort()
  assertEquals(
    names,
    toolsSaid(graphDoc)
      .filter((t) => t.name != 'search').map((t) => t.name).sort(),
  )
  await client.close()
})

test('a read-only door lists no write, and its reads take its scope', async () => {
  // The write is not a tool that refuses — it is not there at all, which is
  // what a door anybody may call has to be able to say.
  let client = await connect({
    readOnly: true,
    search: () => [spring],
    scope: { shelf: { type: 'string', description: 'which shelf to read' } },
  })
  let tools = (await client.listTools()).tools as {
    name: string
    inputSchema: { properties: Record<string, unknown>; required?: string[] }
  }[]
  assertEquals(
    tools.map((t) => t.name).sort(),
    toolsSaid(graphDoc)
      .filter((t) => t.readOnly).map((t) => t.name).sort(),
  )
  // Every read says what to name it by, beside its own arguments — and the
  // tool never looks at it: the door read it off the call and built the graph
  // it names before this server saw the request.
  for (let t of tools) {
    assert(t.inputSchema.properties.shelf, `${t.name} says no shelf`)
    assertEquals(t.inputSchema.required?.includes('shelf'), true, t.name)
  }
  assert(tools.find((t) => t.name == 'graph_query')!.inputSchema.properties.q)
  let out = await called(client, 'search', { shelf: 'poetry', words: 'spring' })
  assertEquals(bundles(result(out))[0].entity.eid, 'b1')
  await client.close()
})

test("a door's own way to narrow a read is said where the query is written", () => {
  let narrow = 'Add .in=<shelf> to q to read one shelf.'
  let tools = core({ vocab: shop, narrow })
  let of = (name: string) => tools.find((t) => t.name == name)!.description
  assert(of('graph_query').endsWith(narrow))
  assert(!of('graph_show').includes(narrow))
  assert(!of('graph_apply').includes(narrow))
})

// A directory reviewing a connector asks a tool that queries something to name
// the documentation for what it queries, so each of these closes with the page
// that explains it. The address is the project's own: these tools are the same
// tools whoever serves them, and so is the page that documents them.
test('every generic tool says where it is documented', async () => {
  let client = await connect({ search: () => [spring] })
  let tools = (await client.listTools()).tools as {
    name: string
    description: string
  }[]
  for (
    let [name, page] of [
      ['graph_query', 'querying'],
      ['search', 'querying'],
      ['graph_apply', 'store'],
      ['graph_schema', 'components'],
    ]
  ) {
    assertStringIncludes(
      tools.find((t) => t.name == name)!.description,
      `https://yaks.app/docs/${page}`,
    )
  }
  await client.close()
})

test('a search seam adds its tool, and answers through it', async () => {
  let client = await connect({ search: () => [spring] })
  let names = await listed(client)
  assert(names.includes('search'))
  let out = await called(client, 'search', { words: 'spring' })
  assertEquals(bundles(result(out))[0].entity.eid, 'b1')
  await client.close()
})

test('a batch applied comes back as it landed, and reads back', async () => {
  let client = await connect({ actor: ada })
  let wrote = bundles(result(
    await called(client, 'graph_apply', {
      bundles: [spring],
    }),
  ))
  // One bundle for the one entity — its components, its number and its stamp
  // together — and no `$actor`, which is the pipeline's and stops in apply()
  // (T-34294).
  assertEquals(wrote.length, 1)
  assertEquals(wrote[0].entity.eid, 'b1')
  assertEquals(typeof wrote[0].entity.num, 'number')
  assertEquals(comp(wrote[0], 'book').price, 12)
  assertEquals(comp(wrote[0], 'created').by, MEMBER)
  assertEquals(wrote[0].$actor, undefined)

  // A mint answers the word the caller named it by, and a delete answers the
  // tombstone alone.
  let [minted] = bundles(result(
    await called(client, 'graph_apply', {
      bundles: [{ entity: { eid: '$new' }, doc: { title: 'Emma' } }],
    }),
  ))
  assertEquals(minted.$alias, '$new')
  assert(minted.entity.eid != '$new')
  let [died] = bundles(result(
    await called(client, 'graph_apply', {
      bundles: [{ entity: { eid: minted.entity.eid }, $delete: true }],
    }),
  ))
  assertEquals(died, {
    entity: { eid: minted.entity.eid },
    tombstone: {},
  })

  let found = bundles(result(
    await called(client, 'graph_query', {
      q: '.book.price<20&?doc',
    }),
  ))
  assertEquals(found.map((b) => b.entity.eid), ['b1'])
  assertEquals(found[0].doc, { title: 'The Left Hand of Spring' })
})

// Connected beside the tests, so each times only its call. A read is the
// door's cheapest call: every tool's arguments are translated at the same
// place, and the write's old names are held by `translated` itself.
let oldList = shopGraph()
let oldClient = await connect({ graph: oldList, actor: ada })
let wrote = await called(oldClient, 'graph_apply', { change: [spring] })

test('a client listed before an argument was renamed is still answered', async () => {
  assertEquals(bundles(result(wrote)).map((b) => b.entity.eid), ['b1'])
  let found = bundles(result(
    await called(oldClient, 'graph_query', { query: '.book.price<20' }),
  ))
  assertEquals(found.map((b) => b.entity.eid), ['b1'])
  for (let [tool, old, now] of FORMER) {
    assertEquals(translated(tool, { [old]: 1 }), { [now]: 1 }, old)
  }
})

test('graph_query explains a missing not-equal operand', async () => {
  let refused = await called(oldClient, 'graph_query', { q: '.book.price!=' })
  assert(refused.isError)
  assertStringIncludes(text(refused), '!= needs a value')
  assertStringIncludes(text(refused), '.book.price for presence')

  let found = bundles(result(
    await called(oldClient, 'graph_query', { q: '.book.price' }),
  ))
  assertEquals(found.map((b) => b.entity.eid), ['b1'])
})

test('query patches and bundles both pass the published write schema', () => {
  let apply = core({ vocab: shop }).find((t) => t.name == 'graph_apply')!
  let check = toolCheck(inputSchemaOf(apply))
  assertEquals(check({ q: 'b1 .book.price=20' }), [])
  assertEquals(check({ bundles: [spring] }), [])
})

test('a checked batch says what would land and keeps none of it', async () => {
  let g = shopGraph()
  let client = await connect({ graph: g, actor: ada })
  let out = await called(client, 'graph_apply', {
    q: '$new .doc.title=Emma',
    check: true,
  })
  assertEquals(out.isError, undefined)
  // The answer a kept write would have been, with the name resolved to the
  // eid it would have had.
  let said = bundles(result(out))
  assertEquals(said[0].$alias, '$new')
  assert(said[0].entity.eid != '$new')
  assertEquals(said[0].doc, { title: 'Emma' })
  assertEquals(await g.read('.doc.title="Emma"&*'), [])
  // And a batch it would refuse is refused, rehearsal or not.
  let no = await called(client, 'graph_apply', {
    bundles: [{ entity: { eid: 'b1' }, book: { colour: 'red' } }],
    check: true,
  })
  assertEquals(no.isError, true)
  assert(text(no).includes('colour'))
})

test('an applied batch may drop a component, and says so', async () => {
  let client = await connect()
  await called(client, 'graph_apply', { bundles: [spring] })
  let out = await called(client, 'graph_apply', {
    bundles: [{ entity: { eid: 'b1' }, doc: null }],
  })
  assertEquals(out.isError, undefined)
  assertEquals(bundles(result(out))[0].doc, null)
})

test('filters and limit narrow the whole query line', async () => {
  let client = await connect()
  await called(client, 'graph_apply', {
    bundles: [spring, { entity: { eid: 'b2' }, book: { price: 40 } }],
  })
  let found = bundles(result(
    await called(client, 'graph_query', {
      q: '.book.price',
      filters: ['.book.price<20'],
      limit: 5,
    }),
  ))
  assertEquals(found.map((b) => b.entity.eid), ['b1'])
  assertEquals(
    bundles(result(
      await called(client, 'graph_query', {
        q: '.book.price',
        limit: 0,
      }),
    )),
    [],
  )
  // a filter narrows every alternative, not just the last one
  let either = bundles(result(
    await called(client, 'graph_query', {
      q: '.book.price=40|.book.price=12',
      filters: ['.book.price<20'],
    }),
  ))
  assertEquals(either.map((b) => b.entity.eid), ['b1'])
})

test('graph_query answers a projection as bundles, with what its paths reach', async () => {
  let client = await connect()
  await called(client, 'graph_apply', {
    bundles: [
      { entity: { eid: 'a1' }, doc: { title: 'Ursula' } },
      { ...spring, book: { price: 12, author: 'a1' } },
    ],
  })
  assertEquals(
    result(
      await called(client, 'graph_query', {
        q: '.book&.fields=book.price,book.author.doc.title',
      }),
    ),
    [
      { entity: { eid: 'b1' }, book: { price: 12, author: 'a1' } },
      { entity: { eid: 'a1' }, doc: { title: 'Ursula' } },
    ],
  )
  await client.close()
})

test('the server signs the batch, never the client', async () => {
  let graph = shopGraph()
  let client = await connect({ graph, actor: ada })
  await called(client, 'graph_apply', {
    bundles: [{ ...spring, $actor: { by: 'villain' } }],
  })
  // What landed is what this is about: the call was written as the door's
  // actor, and the runner signed the tool's bundles with the same name.
  assertEquals(
    comp((await graph.read('.book.price=12&*'))[0], 'created').by,
    MEMBER,
  )
})

test('a tool runs as whoever called it', async () => {
  let graph = shopGraph()
  let seen: string | null = null
  graph.use({
    name: 'shelf',
    tools: [{
      name: 'shelve',
      description: 'put a book on the shelf',
      run: (call) => {
        seen = who(call)?.by ?? null
        return [{ entity: { eid: 'b1' }, book: { status: 'shelved' } }]
      },
    }],
  })
  let client = await connect({ graph, actor: ada })
  await called(client, 'shelve')
  // The tool was handed the caller, not the process running it…
  assertEquals(seen, MEMBER)
  // …and what it answered is written in that name.
  let [shelved] = await graph.read('.book.status=shelved&*')
  assertEquals(comp(shelved, 'created').by, MEMBER)
  await client.close()
})

test('an unattributed server leaves the actor off', async () => {
  let graph = shopGraph()
  let client = await connect({ graph })
  await called(client, 'graph_apply', {
    bundles: [{ ...spring, $actor: { by: 'villain' } }],
  })
  assertEquals(
    comp((await graph.read('.book.price=12&*'))[0], 'created').by,
    undefined,
  )
})

test('graph_show answers the entities asked for and nothing else', async () => {
  let graph = shopGraph()
  await graph.apply([spring, {
    entity: { eid: 'r1' },
    review: { stars: 5, book: 'b1' },
  }])
  let client = await connect({ graph })
  let out = bundles(result(await called(client, 'graph_show', { ids: ['b1'] })))
  assertEquals(out.map((b) => b.entity.eid), ['b1'])
  await client.close()
})

// The runner hands graph_show its ids as said, so one that names nothing is
// reported beside the rest rather than refusing the call (T-4159).
test('graph_show shows the ids that name something and says which do not', async () => {
  let graph = shopGraph()
  await graph.apply([spring])
  let client = await connect({ graph })
  let out = bundles(
    result(await called(client, 'graph_show', { ids: ['b1', 'nowhere'] })),
  )
  assertEquals(out.map((b) => b.entity.eid), ['b1', '$said'])
  assertStringIncludes(
    String(comp(out[1], 'content').body),
    'nowhere names nothing',
  )
  await client.close()
})

test('a host that draws prose sends no whole uuid in a body', async () => {
  let graph = shopGraph()
  let eid = '0e513227-de00-4000-8000-000000000001'
  await graph.apply([{ entity: { eid: 'n1' }, doc: { body: `See ${eid}.` } }])
  let readable = (answer: Bundle[]) =>
    Promise.resolve(answer.map((b) => ({
      ...b,
      doc: { body: String(comp(b, 'doc').body).replace(eid, 'B-1') },
    })))
  let client = await connect({ graph, readable })
  let out = await called(client, 'graph_show', { ids: ['n1'] })
  assertEquals(comp(bundles(result(out))[0], 'doc').body, 'See B-1.')
  assert(!text(out).includes(eid), text(out))
  await client.close()
})

test('graph_show reads an entity by whatever names it', async () => {
  let g = graph({
    storage: ram(shop),
    vocab: shop,
    plugins: [{
      name: 'names',
      address: (_, ids) =>
        new Map(ids.filter((id) => id == 'spring').map((id) => [id, 'b1'])),
    }],
  })
  await g.apply([spring])
  let client = await connect({ graph: g })
  let out = bundles(
    result(await called(client, 'graph_show', { ids: ['spring'] })),
  )
  assertEquals(out.map((b) => b.entity.eid), ['b1'])
  await client.close()
})

// A backlink read through the tool, over a vocabulary that references eight
// ways; how SQL cuts that into compounds is @yaks/sql's (bind_test.ts).
let wideDoc: VocabDoc = {
  $defs: {
    entity: {
      component: true,
      type: 'object',
      wire: false,
      properties: { num: { type: 'number', stamped: true } },
    },
    doc: {
      component: true,
      type: 'object',
      kind: true,
      properties: { title: { type: 'string' } },
    },
    ...Object.fromEntries(
      [1, 2, 3, 4, 5, 6, 7, 8].map((i) => [`n${i}`, {
        component: true,
        type: 'object',
        properties: {
          of: { type: 'string', ref: 'entity', death: 'detach' },
        },
      }]),
    ),
  } as VocabDoc['$defs'],
}

test('graph_query .refs= reads backlinks over a vocabulary that references many ways', async () => {
  let wide = loadVocab([wideDoc, toolsDoc])
  let g = graph({ storage: ram(wide), vocab: wide })
  await g.apply([
    { entity: { eid: 'a1' }, doc: { title: 'the target' } },
    { entity: { eid: 'b1' }, n3: { of: 'a1' } },
    { entity: { eid: 'b2' }, n8: { of: 'a1' } },
  ])
  let client = await connect({ graph: g })
  let out = bundles(result(
    await called(client, 'graph_query', { q: '.refs=a1' }),
  ))
  assertEquals(out.map((b) => b.entity.eid).sort(), ['b1', 'b2'])
  await client.close()
})

// The three sizes are graph_schema_test.ts's; this is only that the tool is
// listed and answers the vocabulary it was built over.
test('graph_schema hands over the words of this graph', async () => {
  let client = await connect()
  // A vocabulary is not rows in the store it describes, so its structured
  // answer is a vocabulary document rather than bundles.
  let out = (await called(client, 'graph_schema')).structuredContent as {
    $defs: Record<string, unknown>
    kinds: Record<string, unknown>
  }
  assertEquals(Object.keys(out.$defs), shop.all)
  assertEquals(Object.keys(out.kinds), shop.kinds)
  await client.close()
})

test('a refusal is the tool error the agent reads, not a broken call', async () => {
  let graph = shopGraph()
  let client = await connect({ graph })
  for (let check of [false, true]) {
    let out = await called(client, 'graph_apply', {
      bundles: [
        { entity: { eid: 'b1' }, book: { price: 12 } },
        { entity: { eid: 'b2' }, created: { at: null } },
      ],
      check,
    })
    assertEquals(out.isError, true)
    assertStringIncludes(text(out), 'created.at is server-owned')
    assertStringIncludes(text(out), 'only trusted writers')
    assertEquals(await graph.get(['b1', 'b2']), [])
  }
  // The write door's schema is the generic bundle, so the graph is what
  // refuses a malformed identity, a word nobody declared and a value of the
  // wrong type, each naming what it refused.
  let said = async (bundles: unknown) => {
    let out = await called(client, 'graph_apply', { bundles })
    assertEquals(out.isError, true)
    assert(Array.isArray(out.content))
    return String(out.content[0].text)
  }
  let nobody = await said([{ entity: {}, book: {} }])
  assert(nobody.includes('bundle 1 of 1 has no entity'), nobody)
  assertStringIncludes(nobody, '{"entity":{"eid":"$new1"},"book":{}}')
  let batch = [{ entity: { eid: '$book' }, book: { price: 12 } }]
  let wrapped = await said([{ entities: batch }])
  assertStringIncludes(
    wrapped,
    `without the entities wrapper: ${JSON.stringify(batch)}`,
  )
  // A property nobody declared names the properties that do exist, and where
  // to read them (T-34277).
  let colour = await said([{ entity: { eid: 'b1' }, book: { colour: 'red' } }])
  assert(colour.includes('unknown property: book.colour'), colour)
  assert(
    colour.includes(
      'book has price (number), status (draft|shelved|sold), author (ref entity)',
    ),
    colour,
  )
  assert(colour.includes('graph_schema'), colour)
  let two = await said([
    { entity: { eid: 'b1' }, book: { colour: 'red', size: 'big' } },
  ])
  assert(two.includes('unknown properties: book.colour, book.size'), two)
  assert(two.includes('graph_schema'), two)
  let price = await said([{ entity: { eid: 'b1' }, book: { price: 'lots' } }])
  assert(price.includes('book.price is a number'), price)

  // And what the schema cannot see — a batch that is not an array of bundles
  // at all — the tool still says for itself.
  let bare = await called(client, 'graph_apply', { bundles: 'a book' })
  assertEquals(bare.isError, true)
})

test('graph_apply mints unnamed bundles alongside caller aliases', async () => {
  let graph = shopGraph()
  let client = await connect({ graph, actor: ada })
  let doc = { title: 'Notes' }
  let out = bundles(result(
    await called(client, 'graph_apply', {
      bundles: [
        { doc, review: { stars: 5, book: '$book' } },
        { entity: { eid: '$book' }, book: { price: 12 } },
      ],
    }),
  ))
  await client.close()
  let note = out.find((row) => row.doc)!
  let book = out.find((row) => row.$alias == '$book')!
  assert(minted(note.entity.eid))
  assertEquals(note.$alias, undefined)
  assertEquals(note.review, { stars: 5, book: book.entity.eid })
  let [stored] = await graph.get([note.entity.eid])
  assertEquals(stored.doc, doc)
})

test('a plugin contributes tools the way it contributes components', async () => {
  let graph = shopGraph()
  graph.use({
    name: 'shelf',
    tools: [{
      name: 'shelve',
      description: 'put a book on the shelf',
      run: () => [{ entity: { eid: 'b1' }, book: { status: 'shelved' } }],
    }],
  })
  let client = await connect({ graph, actor: ada })
  let names = await listed(client)
  assert(names.includes('shelve'))
  let out = bundles(result(await called(client, 'shelve')))
  assertEquals(out.map((b) => b.entity.eid), ['b1'])
  let found = bundles(result(
    await called(client, 'graph_query', {
      q: '.book.status=shelved',
    }),
  ))
  assertEquals(found.map((b) => b.entity.eid), ['b1'])
  assertEquals(
    comp((await graph.read('.book.status=shelved&*'))[0], 'created').by,
    MEMBER,
  )
})

test('a tool whose answer is words says them as content, and its bundles beside', async () => {
  let graph = shopGraph()
  graph.use({
    name: 'shelf',
    tools: [{
      name: 'stocktake',
      description: 'count the shelf',
      meta: { ui: { resourceUri: 'ui://shop/shelf' } },
      // An answer that is not entities is the one entity it can be: prose
      // that says which call produced it.
      run: (call) => [{
        entity: { eid: '$said' },
        content: { body: 'two books here' },
        output: { source: call.entity.eid },
      }],
    }],
  })
  let client = await connect({ graph })
  let [tool] = (await client.listTools()).tools
    .filter((t: { name: string }) => t.name == 'stocktake')
  // The metadata rides to the client verbatim: it is the transport's to carry
  // and nobody else's to read.
  assertEquals(
    (tool as { _meta?: unknown })._meta,
    { ui: { resourceUri: 'ui://shop/shelf' } },
  )

  let out = await called(client, 'stocktake')
  // The words are the reply's text; the bundle that carried them is its
  // structure, and it says which call it came from.
  assertEquals(text(out), 'two books here')
  let [said] = bundles(result(out))
  assertEquals(comp(said, 'content').body, 'two books here')
  let [call] = await graph.read('.call&*')
  assertEquals(comp(said, 'output').source, call.entity.eid)
  await client.close()
})

// The roster (T-34277): a client lists the tools once and holds that list, so
// a tool a release added is one it will never call and one that went is one it
// calls into a refusal. The version names the list, the host remembers which
// one a session connected under, and every result carries the diff.
test('the roster version moves with the names and with the release', () => {
  let a = ['graph_query', 'about']
  assertEquals(rosterVersion(a, 'v1'), rosterVersion([...a].reverse(), 'v1'))
  assert(rosterVersion(a, 'v1') != rosterVersion([...a, 'mail_send'], 'v1'))
  assert(rosterVersion(a, 'v1') != rosterVersion(a, 'v2'))
})

test('the line names what moved, and says nothing when nothing did', () => {
  assertEquals(rosterLine(['about'], ['about']), undefined)
  assertEquals(
    rosterLine(['about', 'vocab'], ['about', 'mail_list', 'mail_send']),
    'The tool list changed since you connected (new: mail_list, mail_send; ' +
      'gone: vocab). Reconnect to see them, or ask `about`.',
  )
  // How to call one before the client lists it is said where one is new.
  let how = 'Call it by name.'
  assert(rosterLine(['about'], ['about', 'mail_send'], how)?.includes(how))
  assert(!rosterLine(['about', 'vocab'], ['about'], how)?.includes(how))
})

test('a tool offered only on a command line is not listed here', () => {
  let tool = (name: string, surfaces?: ('cli' | 'mcp')[]) => ({
    name,
    description: name,
    surfaces,
    run: () => [],
  })
  let names = roster({
    graph: shopGraph(),
    core: false,
    tools: [tool('here'), tool('there', ['cli']), tool('both', ['cli', 'mcp'])],
  })
  assertEquals(names.filter((n) => ['here', 'there', 'both'].includes(n)), [
    'here',
    'both',
  ])
})

test('a session that connected against another roster is told, once', async () => {
  let graph = shopGraph()
  // What this client cached at connect — a roster from before the release
  // that added `search` and took `vocab` away. It is the host that remembers
  // this; here it is a variable.
  let now = roster({ graph, search: () => [] })
  let was: string[] = [...now.filter((n) => n != 'search'), 'vocab']
  let told = 0
  let client = await connect({
    graph,
    search: () => [],
    roster: (names) => {
      let line = rosterLine(was, names)
      return line
        ? {
          line,
          said: () => {
            told++
            was = names // once per changed set, not once per call
          },
        }
        : undefined
    },
  })
  let out = await called(client, 'graph_query', { q: '.book.price' })
  let blocks = out.content as { text: string }[]
  assertEquals(blocks.length, 2)
  assertEquals(
    blocks[1].text,
    'The tool list changed since you connected (new: search; gone: vocab). ' +
      'Reconnect to see them, or ask `about`.',
  )
  // The answer itself is untouched — a described value stays parsable.
  assertEquals(JSON.parse(blocks[0].text), [])
  // Once per changed set: the next reply is quiet again.
  let quiet = await called(client, 'graph_query', { q: '.book.price' })
  assertEquals((quiet.content as { text: string }[]).length, 1)
  assertEquals(told, 1)
  await client.close()
})

// The roster is a host's round trip (T-143066): the answer leaves without it,
// and news the tool outran is not lost but rides a later result.
test('a tool answers without waiting on the roster, and its news rides the next result', async () => {
  let held = ['Tool list changed.']
  // The host's round trip: one that never comes back, then prompt ones.
  let trip = new Promise<void>(() => {})
  let client = await connect({
    roster: async () => {
      await trip
      return held.length
        ? { line: held[0], said: () => held.shift() }
        : undefined
    },
  })
  let lines = async () =>
    ((await called(client, 'graph_query', { q: '.book' })).content as {
      text: string
    }[]).slice(1).map((b) => b.text)
  assertEquals(await lines(), [])
  trip = Promise.resolve()
  assertEquals(await lines(), ['Tool list changed.'])
  assertEquals(await lines(), [])
  await client.close()
})

test('a host can carry a pending notice on a fast tool result', async () => {
  let settled = Promise.withResolvers<void>()
  let release = Promise.withResolvers<void>()
  let told = 0
  let client = await connect({
    awaitNotice: true,
    settled: () => settled.resolve(),
    roster: async () => {
      await release.promise
      return { line: 'Support answered.', said: () => told++ }
    },
  })
  let reply = called(client, 'graph_query', { q: '.book' })
  await settled.promise
  await client.ping()
  release.resolve()
  let out = await reply
  assertEquals(
    (out.content as { text: string }[]).at(-1)?.text,
    'Support answered.',
  )
  assertEquals(
    (out.structuredContent as { said: string }).said,
    'Support answered.',
  )
  assertEquals(told, 1)
  await client.close()
})

test('a host with more than tools registers them on the same server', async () => {
  let client = await connect({
    extend: (server) =>
      void server.resource('shelf', 'shop://shelf', {
        title: 'The shelf',
        mimeType: 'text/plain',
      }, () => ({
        contents: [{ uri: 'shop://shelf', text: 'one book' }],
      })),
  })
  let { resources } = await client.listResources()
  assertEquals(resources.map((r: { uri: string }) => r.uri), ['shop://shelf'])
  let read = await client.readResource({ uri: 'shop://shelf' })
  assertEquals((read.contents[0] as { text: string }).text, 'one book')
  // And the tools are still there beside them.
  assert((await listed(client)).includes('graph_query'))
  await client.close()
})

test('every tool says how a client signs in for it', async () => {
  // Nothing said, nothing declared: a server whose tools need no sign-in
  // leaves the field off rather than guessing at one. The words the tier
  // declared still ride there — `_meta` is where a tool's command-line words
  // live too.
  let plain = await connect()
  let quiet = (await plain.listTools()).tools as {
    _meta?: { securitySchemes?: unknown }
  }[]
  assertEquals(
    quiet.map((t) => t._meta?.securitySchemes),
    quiet.map(() => undefined),
  )
  await plain.close()

  // A door that needs signing in says so on every tool it lists — the generic
  // tier included, which no host writes out — and a tool that declares its own
  // schemes keeps them, which is how one mixed-auth surface offers an open
  // tool beside closed ones.
  let graph = shopGraph()
  graph.use({
    name: 'shelf',
    tools: [{
      name: 'about',
      description: 'what this shop is',
      meta: { securitySchemes: [{ type: 'noauth' }] },
      run: (call) => [{
        entity: { eid: '$said' },
        content: { body: 'a bookshop' },
        output: { source: call.entity.eid },
      }],
    }, {
      name: 'shelve',
      description: 'put a book on the shelf',
      meta: { ui: { resourceUri: 'ui://shelf' } },
      run: (call) => [{
        entity: { eid: '$said' },
        content: { body: 'shelved' },
        output: { source: call.entity.eid },
      }],
    }, {
      name: 'browse',
      description: 'look along the shelves',
      security: ['noauth', 'oauth2'],
      run: () => [],
    }],
  })
  let client = await connect({
    graph,
    security: [{ type: 'oauth2', scopes: ['shop'] }],
  })
  let said = new Map(
    ((await client.listTools()).tools as {
      name: string
      _meta?: { securitySchemes?: unknown; ui?: unknown }
    }[]).map((t) => [t.name, t._meta]),
  )
  assertEquals(said.get('graph_query')?.securitySchemes, [{
    type: 'oauth2',
    scopes: ['shop'],
  }])
  assertEquals(said.get('about')?.securitySchemes, [{ type: 'noauth' }])
  // A declared tool says who; the server says with which scopes.
  assertEquals(said.get('browse')?.securitySchemes, [
    { type: 'noauth' },
    { type: 'oauth2', scopes: ['shop'] },
  ])
  // The schemes join what the tool already said; they never replace it.
  assertEquals(said.get('shelve')?.ui, { resourceUri: 'ui://shelf' })
  assertEquals(said.get('shelve')?.securitySchemes, [{
    type: 'oauth2',
    scopes: ['shop'],
  }])
  await client.close()
})

test('a tool lists its title in its annotations as well', async () => {
  // A connector directory reads a listing's display name out of
  // `annotations.title`, so it rides there beside the four hints — on both
  // listing paths, the SDK's own and the passthrough one a declared
  // `inputSchema` turns on.
  let shelf = (schema?: Record<string, unknown>) => {
    let g = shopGraph()
    g.use({
      name: 'shelf',
      tools: [{
        name: 'shelve',
        title: 'Shelve a book',
        description: 'put a book on the shelf',
        ...(schema ? { inputSchema: schema } : {}),
        run: () => [],
      }, {
        name: 'dust',
        description: 'dust the shelf',
        run: () => [],
      }],
    })
    return g
  }
  type Listed = {
    name: string
    title?: string
    annotations?: { title?: string }
  }
  for (let graph of [shelf(), shelf({ type: 'object', properties: {} })]) {
    let client = await connect({ graph })
    let tools = (await client.listTools()).tools as Listed[]
    let one = (name: string) => tools.find((t) => t.name == name)!
    // The top-level title stays where a host reads it, and rides along here.
    assertEquals(one('shelve').title, 'Shelve a book')
    assertEquals(one('shelve').annotations?.title, 'Shelve a book')
    // A tool with no title claims none: the key is absent, not empty.
    assert(!('title' in (one('dust').annotations ?? {})))
    await client.close()
  }
})

test('tool listings publish schemas and preserve old and new command grammar', async () => {
  let client = await connect({
    tools: [{
      name: 'note_write',
      noun: 'note',
      verb: 'write',
      description: 'Write a note.',
      positional: ['title', 'body...'],
      inputSchema: {
        type: 'object',
        properties: {
          title: { type: 'string' },
          body: { type: 'string', short: 'b' },
        },
      },
      run: () => [],
    }],
  })
  try {
    let tool = (await client.listTools()).tools.find((t: { name: string }) =>
      t.name == 'note_write'
    )!
    assertEquals(tool.inputSchema.properties, {
      title: { type: 'string' },
      body: { type: 'string' },
    })
    let grammar = {
      noun: 'note',
      verb: 'write',
      positional: ['title', 'body...'],
      input: { body: { short: 'b' } },
      options: { positional: ['title'], rest: 'body', short: { b: 'body' } },
    }
    assertEquals(tool._meta?.['yak.sh/command'], grammar)
    assertEquals(tool._meta?.['yaks.sh/command'], grammar)
  } finally {
    await client.close()
  }
})

test('a read-only tool request performs no bookkeeping writes, including refusal', async () => {
  let g = shopGraph(), writes = 0
  g.apply = () => {
    writes++
    throw new Error('read request attempted to write')
  }
  let client = await connect({ graph: g })
  try {
    let found = await called(client, 'graph_query', { q: '.doc .count' })
    assert(!found.isError, JSON.stringify(found))
    let bad = await called(client, 'graph_query', { q: 42 })
    assert(bad.isError)
    assertEquals(writes, 0)
  } finally {
    await client.close()
  }
})

test('a mistyped apply option refuses the batch instead of committing it', async () => {
  let g = shopGraph()
  let client = await connect({ graph: g, actor: ada })
  let out = await called(client, 'graph_apply', {
    bundles: [{ entity: { eid: '$new' }, doc: { title: 'Must not land' } }],
    dry: true,
  })
  assertEquals(out.isError, true)
  assert(text(out).includes('dry'))
  assert(text(out).includes('check'))
  assertEquals(await g.read('.doc.title="Must not land"&*'), [])
})

test('a published graph_apply call can create an entity without naming it', async () => {
  let reply = result(
    await called(oldClient, 'graph_apply', {
      entities: [{ book: { price: 17 } }],
    }),
  )
  let [made] = bundles(reply)
  assertEquals(made.book, { price: 17 })
  assertEquals(
    (await oldList.read('.book.price=17'))[0].entity.eid,
    made.entity.eid,
  )
})
