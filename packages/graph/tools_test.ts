import type { Tool } from './plugin.ts'
/// <reference lib="deno.ns" />
// The join: declarations out of the vocabulary, runs out of the module.

import { test } from '@yaks/testing'
import {
  assertEquals,
  assertRejects,
  assertStringIncludes,
  assertThrows,
} from '@std/assert'
import {
  asked as idsOf,
  BEST,
  loadTools,
  MOST,
  textSearch,
  tier,
} from './tools.ts'
import { graph } from './graph.ts'
import type { SchemaDoc } from './schema.ts'
import { graphTests } from './testing.ts'
import { declared } from './vocab.ts'
import { Refused } from './errors.ts'
import type { Bundle } from './bundle.ts'
import type { Graph } from './graph.ts'
import { toolRow } from '@yaks/tools'
import { type Query as Ast, stringify } from '@yaks/query/core'
import { loadVocab } from '@yaks/vocab'
import { unnamed } from '@yaks/id'
import { validateToolInput, validateToolOutput } from '@yaks/vocab/tools'
import { fields, schema as searchSchema, search } from '../fts/mod.ts'

type Answer = { $defs: Record<string, unknown> }

let doc = {
  $defs: {
    book: { component: true, type: 'object', properties: {} },
    book_shelve: {
      tool: true,
      noun: 'book',
      verb: 'shelve',
      description: 'Put a book on a shelf.',
      revision: '2',
      input: { title: { type: 'string' } },
      required: ['title'],
    },
  },
}

test('a declaration wears the run the module gives it', () => {
  let [t] = loadTools(doc, {
    book_shelve: () => [],
  })
  assertEquals(t.name, 'book_shelve')
  assertEquals(t.noun, 'book')
  assertEquals(t.description, 'Put a book on a shelf.')
  assertEquals(t.inputSchema?.required, ['title'])
  assertEquals(toolRow(t).tool, {
    name: 'book_shelve',
    description: 'Put a book on a shelf.',
    revision: '2',
  })
  // The entry's name is the tool's; a module that names its run by the two
  // words instead is the same tool.
  let named = { $defs: { shelve: { ...doc.$defs.book_shelve } } }
  assertEquals(loadTools(named, { book_shelve: () => ({}) })[0].name, 'shelve')
})

test('a tool that said one word is named by that word', () => {
  let one = {
    $defs: {
      history: {
        tool: true,
        noun: 'history',
        description: 'What happened to it.',
        input: { entity: { type: 'string' } },
      },
    },
  }
  let [t] = loadTools(one, { history: () => ({}) })
  assertEquals([t.name, t.noun, t.verb], ['history', 'history', undefined])
})

test('a declaration nobody implements is a load error', () => {
  assertThrows(
    () => loadTools(doc, {}),
    Error,
    "tool 'book_shelve' is declared and not implemented",
  )
})

// However a model sends several names, they are several: an array, the array
// as JSON text (read at the argument boundary), or one string of names.
let shelves = loadVocab({
  $defs: {
    book: { component: true, type: 'object', properties: {} },
    shelf: { component: true, type: 'object', properties: {} },
  },
  kinds: { library: { is: ['shelf', 'book'] } },
})
let schema = tier().find((t) => t.name == 'graph_schema')!
let read = (component: unknown) => {
  let args = validateToolInput(schema, { component })
  let call = { entity: { eid: 'c' }, call: { args } }
  let [said] = schema.run(call, { vocab: shelves } as Graph) as Bundle[]
  return Object.keys((said.output as { value: Answer }).value.$defs)
}
test('graph_schema reads several components however the names are sent', () => {
  for (
    let names of [
      ['book', 'shelf'],
      '["book", "shelf"]',
      'book, shelf',
      'book shelf',
    ]
  ) assertEquals(read(names), ['book', 'shelf'])
  assertEquals(read('book'), ['book'])
  // a word set as one of its arguments is that argument, and any other names
  // the arguments it takes
  assertEquals(read('component=book'), ['book'])
  assertThrows(
    () => read('space=yourname'),
    Refused,
    'Expected component or kind, not space',
  )
  assertThrows(
    () => read(['bok', 'book', 'shelv']),
    Refused,
    "no component 'bok' (closest: book), 'shelv' (closest: shelf) — omit arguments",
  )
  assertThrows(
    () => read('shelv'),
    Refused,
    "no component 'shelv' (closest: shelf) — omit arguments",
  )
  assertThrows(
    () => read('training_entry'),
    Refused,
    "no component 'training_entry' — omit arguments",
  )
  // a kind's name, as the kinds index lists it, is the kind
  assertEquals(read('library'), ['shelf', 'book'])
  assertEquals(read(['library', 'book']), ['shelf', 'book'])
  assertThrows(
    () => read(['libray', 'bok']),
    Refused,
    "'libray' (closest: library), 'bok' (closest: book)",
  )
})

test('graph_schema answers what its output schema admits', () => {
  let during = loadVocab({
    $defs: {
      during: {
        component: true,
        type: 'object',
        properties: {
          entity: { type: 'string', ref: 'entity', death: 'keep' },
          requestId: { type: 'string', description: 'the originating request' },
        },
      },
    },
    kinds: { occurrence: { is: ['during'] } },
  })
  for (let args of [{}, { component: 'during' }, { kind: 'occurrence' }]) {
    let call = { entity: { eid: 'c' }, call: { args } }
    let [said] = schema.run(call, { vocab: during } as Graph) as Bundle[]
    let { value } = said.output as { value: SchemaDoc }
    validateToolOutput(schema, value)
    assertEquals(
      Object.keys(value.$defs.during.properties!),
      during.props('during'),
    )
  }
})

test('generic declarations describe the search capability and reported keywords', () => {
  let keyword = { enum: ['warm', 'cool'] }
  let keywords = [{
    uri: 'https://example.org/shade',
    prop: ['shade'],
    doc: { $defs: { shade: keyword } },
  }]
  let tools = declared({ keywords, search: true })
  assertEquals(tools.some((t) => t.name == 'search'), true)
  assertEquals(declared().some((t) => t.name == 'search'), false)
  assertEquals(tools.some((t) => 'run' in t), false)
  assertEquals(
    tools.map((t) => t.name),
    tier({ keywords, search: () => [] }).map((t) => t.name),
  )
  let schema = tools.find((t) => t.name == 'graph_schema')!.outputSchema!
  let defs = schema.$defs as Record<
    string,
    { properties: Record<string, unknown> }
  >
  assertEquals(defs.prop.properties.shade, keyword)
  for (let name of ['const', 'default', 'items']) {
    assertEquals(defs.prop.properties[name], {})
    assertEquals(defs.arg.properties[name], {})
  }
  assertEquals(defs.arg.properties.additionalProperties, {})
  assertEquals(defs.arg.properties.anyOf, { type: 'array', items: {} })
  assertEquals(schema.$schema, undefined)
  let properties = schema.properties as Record<string, object>
  assertEquals('propertyNames' in properties.$defs, false)
})

let query = tier().find((t) => t.name == 'graph_query')!
// A graph that reads nothing, and the reads it took.
let counting = () => {
  let reads: string[] = []
  let g = {
    read: (q: string) => (reads.push(q), []),
    vocab: loadVocab({ $defs: {} }),
  } as unknown as Graph
  return {
    reads,
    ask: async (q: string, filters?: string[]) =>
      await query.run(call(q, filters), g),
  }
}
test('graph_query says when a walk was cut, and only then', async () => {
  let reads: string[] = []
  let ask = async (q: string, cut: boolean) => {
    let said = await query.run(call(q), {
      read: (asked: string | Ast) => {
        let line = typeof asked == 'string' ? asked : stringify(asked)
        reads.push(line)
        let hit = line.includes('[cut]') ? cut : true
        return hit ? [{ entity: { eid: 'b1' } }] : []
      },
      rows: () => [{ n: 1 }],
      vocab: loadVocab({ $defs: {} }),
    } as unknown as Graph) as Bundle[]
    return said.map((b) =>
      String((b.content as { body?: string })?.body ?? '').split(':')[0]
    )
  }
  assertEquals(await ask('.book.after->b1', true), ['', 'Incomplete'])
  assertEquals(await ask('.book.after->b1 .count', true), ['', 'Incomplete'])
  assertEquals(await ask('.book.after->b1', false), [''])
  reads.length = 0
  await ask('.book.after[<=3]->b1', true)
  assertEquals(reads.length, 1)
})
let call = (q: string, filters?: string[]) => ({
  entity: { eid: 'c' },
  call: { args: { q, filters } },
})
let asked = counting().ask
test('graph_query refuses a missing substring before reading', async () => {
  let { reads, ask } = counting()
  for (
    let [q, path, filters] of [
      ['.ancestor_person.last ~=', '.ancestor_person.last'],
      ['.ancestor_person.last ~=', '.ancestor_person.last', ['.in=ancestry']],
      ['.doc.title ~=', '.doc.title'],
      ['.doc.title~=', '.doc.title'],
      ['(.doc.title~= | .doc.title~=cake)', '.doc.title'],
    ] satisfies [string, string, string[]?][]
  ) {
    let error = await assertRejects(
      () => ask(q, filters),
      SyntaxError,
      'needs text after it',
    )
    assertStringIncludes(error.message, `${path}~=cake`)
  }
  assertEquals(reads, [])
  await ask('.ancestor_person.last~="García"')
  await ask('.doc.title~=""')
  assertEquals(reads.length, 2)
})

test('graph_query refuses a line that only asks, with the line it meant', async () => {
  await assertRejects(
    () => asked('?topic ?content .limit=3'),
    Refused,
    '?topic ?content filters nothing: ?topic carries topic on the entities ' +
      'a filter selects, so alone it answers the newest entities of every ' +
      'kind — to select the entities that have topic, write ' +
      '.topic&?content&.limit=3',
  )
  // A filter, a search word or a ranking by likeness beside the asks selects.
  for (let q of ['?doc .topic', '?doc moss', '?doc .near=T-1', '* .limit=2']) {
    assertEquals(await asked(q), [])
  }
})

test('graph_query refuses every entity or a window past its ceiling, before reading', async () => {
  let { reads, ask } = counting()
  for (let q of ['*', `.doc&.limit=${MOST + 1}`]) {
    await assertRejects(() => ask(q), Refused, `${MOST}`)
  }
  for (let q of [`* .limit=${MOST}`, '* .doc', '* dragon', '* .near=T-1']) {
    assertEquals(await ask(q), [])
  }
  assertEquals(reads.length, 4)
})

// A shelf of books one word finds, one more than a search answers unasked.
let titled = loadVocab({
  $defs: {
    book: {
      component: true,
      type: 'object',
      properties: { title: { type: 'string', search: true } },
    },
  },
})
await graphTests(async ({ test, store }) => {
  let text = fields(titled)
  let shelf = graph({
    storage: await store(titled, {
      number: false,
      extend: [search(text)],
      over: () => searchSchema(text),
    }),
    vocab: titled,
  })
  await shelf.apply(Array.from({ length: BEST + 1 }, (_, i) => ({
    entity: { eid: `book-${i}` },
    book: { title: `Dragon ${i}` },
  })))
  let found = (args: Record<string, unknown>) =>
    query.run({ entity: { eid: 'c' }, call: { args } }, shelf) as Promise<
      Bundle[]
    >
  test('graph_query answers a batch with one answer per bundle', async () => {
    let value = async (args: Record<string, unknown>) => {
      let [said] = await found(args)
      let { value } = said.output as { value: (Bundle[] | { count: number })[] }
      return value.map((one) =>
        Array.isArray(one) ? one.map((b) => b.entity.eid) : one
      )
    }
    let one = '$b .book.title="Dragon 1"'
    assertEquals(await value({ q: `${one}; $b .book .count` }), [
      ['book-1'],
      { count: 1 },
    ])
    // what narrows q narrows each bundle, and a search keeps its best window
    assertEquals(
      await value({ q: '.book; .book .count', filters: [one.slice(3)] }),
      [['book-1'], { count: 1 }],
    )
    let [best] = await value({ q: '.book dragon; .book .count' })
    assertEquals((best as string[]).length, BEST)
    await assertRejects(() => found({ q: `${one}; ?book` }), Refused)
    await assertRejects(() => found({ q: `${one}; *` }), Refused)
  })
  let searched = async (args: Record<string, unknown>) =>
    (await found(args)).length

  test('graph_query answers a count and a tally as their value', async () => {
    let value = async (q: string) => {
      let [said] = await found({ q })
      return (said.output as { value: unknown }).value
    }
    assertEquals(await value('$b .book.title="Dragon 1" .count'), { count: 1 })
    assertEquals(await value('.book.title="Dragon 1" .tally=book.title'), {
      tally: { 'Dragon 1': 1 },
    })
  })

  test('graph_query sorts and windows rows with directive aliases', async () => {
    let rows = await found({ q: '.book .sort=-book.title .take=2' })
    assertEquals(rows.map((row) => row.book), [
      { title: 'Dragon 9' },
      { title: 'Dragon 8' },
    ])
  })

  test('a search that asks for no window answers its best twenty', async () => {
    assertEquals(await searched({ q: 'dragon' }), BEST)
  })

  test("a search's own window says how many it answers", async () => {
    assertEquals(await searched({ q: 'dragon', limit: BEST + 1 }), BEST + 1)
  })

  test('a search that names no component says each row as its hit', async () => {
    let [row] = await found({ q: 'dragon 7' })
    assertEquals(row.book, { title: 'Dragon 7' })
    assertEquals(row.hit, {
      id: 'book-7',
      kind: 'entity',
      title: 'Dragon 7',
      snippet: '',
      source: 'text',
    })
  })

  test('the search tool answers each row as its entity and hit alone', async () => {
    let search = tier({ search: textSearch(shelf) })
      .find((t) => t.name == 'search')!
    let rows = await search.run(
      { entity: { eid: 'c' }, call: { args: { words: 'dragon 7' } } },
      shelf,
    ) as Bundle[]
    assertEquals(rows, [{
      entity: { eid: 'book-7' },
      hit: {
        id: 'book-7',
        kind: 'entity',
        title: 'Dragon 7',
        snippet: '',
        source: 'text',
      },
    }])
  })

  test('fields says what each row carries, as .fields= does', async () => {
    let rows = await found({ q: 'dragon 7', limit: 1, fields: 'entity.eid' })
    assertEquals(rows, [{ entity: { eid: 'book-7' } }])
    for (
      let args of [
        { q: '.book.title="Dragon 7" .fields=book.title,entity' },
        { q: '.book.title="Dragon 7"', fields: 'book.title,entity' },
      ]
    ) {
      let [row] = await found({ ...args, limit: 1 })
      assertEquals(row.entity.eid, 'book-7')
      assertEquals(row.book, { title: 'Dragon 7' })
    }
  })

  test('a search that names a component answers what it names', async () => {
    let [row] = await found({ q: 'dragon 7 ?book' })
    assertEquals(Object.keys(row).sort(), ['book', 'entity'])
  })

  // Two books, and an identity a malformed writer left holding nothing.
  let kept = await store(titled, { number: false })
  let books = graph({ storage: kept, vocab: titled })
  await books.apply([
    { entity: { eid: 'b1' }, book: { title: 'Dune' } },
    { entity: { eid: 'b2' }, book: { title: 'Emma' } },
  ])
  await kept.tx((tx) => tx.patch([{ entity: { eid: 'empty' } }]))
  let show = tier().find((t) => t.name == 'graph_show')!
  let shown = (...ids: string[]) =>
    show.run(
      { entity: { eid: 'c' }, call: { args: { ids } } },
      books,
    ) as Promise<
      Bundle[]
    >

  test('graph_show reads an entity written as # and its whole eid', async () => {
    let eid = '5d513227-de00-4000-8000-00000000000f'
    await books.apply([{ entity: { eid }, book: { title: 'Kim' } }])
    assertEquals((await shown(`#${eid}`)).map((b) => b.entity.eid), [eid])
  })

  // Callers write one id or several in either field, as a list or joined by
  // commas; each is read once.
  test('graph_show takes one id or several in id and ids alike', async () => {
    let [a, b] = [
      '0e513227-de00-4000-8000-00000000000a',
      '1f513227-de00-4000-8000-00000000000b',
    ]
    await books.apply([
      { entity: { eid: a }, book: { title: 'Ada' } },
      { entity: { eid: b }, book: { title: 'Bea' } },
    ])
    let eids = async (args: Record<string, unknown>) =>
      ((await show.run(
        { entity: { eid: 'c' }, call: { args } },
        books,
      )) as Bundle[])
        .map((r) => r.entity.eid)
    for (
      let args of [
        { id: `${a},${b}` },
        { id: ` ${a} , ${b} ` },
        { ids: `${a},${b}` },
        { ids: [`${a},${b}`, a] },
        { id: [a], ids: b },
      ]
    ) assertEquals((await eids(args)).sort(), [a, b], JSON.stringify(args))
    // A name that holds a comma stays one name.
    assertEquals(idsOf({ ids: 'Salt, pepper' }).ids, ['Salt, pepper'])
  })

  // A live minted id names itself whatever name it might also be, so it is read
  // before anything is addressed, and only the ids it leaves are addressed:
  // over a reach the name lookup asks every store.
  test('graph_show addresses only the minted ids that are not live', async () => {
    let live = '2a513227-de00-4000-8000-00000000000c'
    let moved = '3b513227-de00-4000-8000-00000000000d'
    let gone = '4c513227-de00-4000-8000-00000000000e'
    await books.apply([{ entity: { eid: live }, book: { title: 'Cy' } }])
    let reads: string[][] = [], addressed: string[][] = []
    let traced: Graph = {
      ...books,
      get: (eids, ...rest) => (reads.push(eids), books.get(eids, ...rest)),
      address: (ids) => (addressed.push(ids), new Map([[moved, 'b1']])),
    }
    let eids = async (...ids: string[]) =>
      ((await show.run(
        { entity: { eid: 'c' }, call: { args: { ids } } },
        traced,
      )) as Bundle[]).map((b) => b.entity.eid)
    assertEquals(await eids(live), [live])
    assertEquals(await eids(live, moved, gone), [live, 'b1', '$said'])
    assertEquals(addressed, [[moved, gone]])
    assertEquals(reads.slice(0, 2), [[live], [live, moved, gone]])
  })

  test('graph_show answers the ids that name something and says which do not', async () => {
    assertEquals((await shown('b1', 'b2')).map((b) => b.entity.eid), [
      'b1',
      'b2',
    ])
    let out = await shown('b1', 'gone', 'empty', 'b2')
    assertEquals(out.map((b) => b.entity.eid), ['b1', 'b2', '$said'])
    assertEquals(out[2].content, {
      body: `${unnamed('gone')}; ${unnamed('empty')}; the other 2 are shown`,
    })
    assertEquals(out[2].output, { source: 'c' })
    await assertRejects(
      () => shown('gone'),
      Refused,
      `${unnamed('gone')}; query by what it holds`,
    )
    let searching = tier({ search: () => [] }).find((t) =>
      t.name == 'graph_show'
    )!
    await assertRejects(
      async () =>
        await searching.run(
          { entity: { eid: 'c' }, call: { args: { id: 'gone' } } },
          books,
        ),
      Refused,
      `${unnamed('gone')}; search by its words or ` +
        'query by what it holds',
    )
  })
})

test('a tool that declares recovery carries it, and only then', async () => {
  let doc = (recovers: boolean) => ({
    $defs: {
      book_print: {
        tool: true,
        noun: 'book',
        verb: 'print',
        description: 'Print a book',
        outlasts: { recovers },
        inputSchema: { type: 'object' },
      },
    },
  })
  let runs = { book_print: () => [] }
  let recovers = { book_print: () => [{ entity: { eid: 'printed' } }] }
  let asked = 0
  let later = () => {
    asked++
    return Promise.resolve(recovers)
  }
  let lazy = () => Promise.resolve(runs)
  let call = { entity: { eid: 'c1' } }
  let graph = {} as Parameters<NonNullable<Tool['recover']>>[1]
  let answer = [{ entity: { eid: 'printed' } }]
  let [now] = loadTools(doc(true), runs, recovers)
  assertEquals(await now.recover!(call, graph), answer)
  let [then] = loadTools(doc(true), lazy, later)
  assertEquals(asked, 0)
  assertEquals(await then.recover!(call, graph), answer)
  assertEquals(asked, 1)
  let [plain] = loadTools(doc(false), lazy, later)
  assertEquals(plain.recover, undefined)
  await plain.run(call, graph)
  assertEquals(asked, 1)
  assertThrows(() => loadTools(doc(true), runs), Error, 'nothing recovers it')
})
