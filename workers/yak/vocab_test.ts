// The app vocabulary, held to two things: every example the guide teaches
// loads, and what a load implies is one app's tables — not the fleet's 83
// (V-33553).
import { equal, test, throws } from '@yaks/testing'
import { graph } from '@yaks/graph'
import { ram } from '@yaks/ram'
import { docs as tmuxDocs } from '@yaks/tmux/vocab'
import {
  assert,
  assertEquals,
  assertStringIncludes,
  assertThrows,
} from '@std/assert'
import { schema } from '@yaks/sqlite'
import type { Stmt } from '@yaks/sql'
import { fields } from '@yaks/fts'
import { PAGES } from '../../plugins/yaks-app/guide.ts'
import { EXAMPLE } from '@yaks/platform/manifest'
import {
  appDoc,
  appVocab,
  appWords,
  gitVocab,
  gone,
  grew,
  lentDocs,
  meant,
  platformVocab,
  reserved,
  stated,
  unlent,
  unmixed,
  unsaid,
} from './vocab.ts'
import {
  homed,
  lending,
  livesIn,
  numbered,
  undescribed,
  unwritten,
} from '@yaks/platform/manifest-words'
import { effectsIn, type PropSchema, type VocabDoc } from '@yaks/vocab'
import { parseTools } from '@yaks/tools/declared'

// A manifest in the one form, without every test saying `$defs` and
// `properties` around it. The properties are written as they are declared.
let says = (defs: Record<string, Record<string, PropSchema>>): VocabDoc => ({
  $defs: Object.fromEntries(
    Object.entries(defs).map(([name, props]) => [name, { properties: props }]),
  ),
})
let txt: PropSchema = { type: 'string' }
let num: PropSchema = { type: 'number' }

let read = (path: string) =>
  Deno.readTextFileSync(new URL(path, import.meta.url))

// Every balanced `{…}` in a text that parses as JSON. The guide is where the
// examples live — the format has no file of its own in this repo — so this is
// how the converter meets the ones people copy.
let braced = (text: string): unknown[] => {
  let out: unknown[] = []
  for (let i = 0; i < text.length; i++) {
    if (text[i] != '{') continue
    let depth = 0
    for (let j = i; j < text.length; j++) {
      if (text[j] == '{') depth++
      else if (text[j] == '}' && !--depth) {
        try {
          out.push(JSON.parse(text.slice(i, j + 1)))
        } catch { /* prose that happened to hold a brace */ }
        break
      }
    }
  }
  return out
}

// A manifest in a page, by its own shape: a JSON Schema document.
let manifest = (v: unknown): v is VocabDoc =>
  !!v && typeof v == 'object' && !Array.isArray(v) &&
  !!(v as VocabDoc).$defs

let examples = (): [string, VocabDoc][] => {
  let sources: [string, string][] = [
    ['vocab.ts EXAMPLE', EXAMPLE],
    ['docs.md', read('../../plugins/yaks-app/public/docs.md')],
    ...PAGES.map((
      p,
    ) =>
      [
        `docs/${p.slug}.md`,
        read(`../../plugins/yaks-app/public/docs/${p.slug}.md`),
      ] as [
        string,
        string,
      ]
    ),
  ]
  return sources.flatMap(([where, text]) =>
    braced(text).filter(manifest).map((m) => [where, m] as [string, VocabDoc])
  )
}

test('every example vocab.json in the repo loads', () => {
  let found = examples()
  // The guide is full of them; finding almost none means the extractor broke,
  // not that the examples went away.
  assert(found.length >= 15, `only ${found.length} examples found`)
  for (let [where, m] of found) {
    let v = appVocab(m)
    // A command is a declaration too, and deploys against the words beside it.
    parseTools(m, v.comps, where)
    for (let [name, schema] of Object.entries(m.$defs ?? {})) {
      // A rule or a command is a declaration and not a component: it has a
      // match or a template where a component has properties, and no table is
      // raised for it.
      if (schema.rule || schema.tool) continue
      assertEquals(
        v.comp(name)?.writable.sort(),
        Object.keys(schema.properties ?? {}).sort(),
        where,
      )
    }
  }
})

// A component an app declares is a kind sorting before `doc` without saying
// so: its own word is the most specific thing said about a row, and that is
// what earns it its two tools (kinds.ts).
let recipeKind = appVocab(says({ recipe: { serves: num } }))
let plainNote = appVocab({
  $defs: {
    note: { component: true, type: 'object', kind: false },
  },
})

test("an app's own word is a kind before doc", () => {
  let v = recipeKind
  assertEquals(v.kindOf({ doc: 1, recipe: 1 }), 'recipe')
  // Unless the manifest says otherwise.
  assertEquals(
    plainNote.kinds
      .includes('note'),
    false,
  )
})

test('a manifest uses a component title when it has no description', () => {
  let doc = appDoc({
    $defs: {
      note: { title: 'A saved note' },
      draft: { title: 'Draft', description: 'A note still being written' },
    },
  })
  assertEquals(doc.$defs?.note.description, 'A saved note')
  assertEquals(doc.$defs?.draft.description, 'A note still being written')
})

// A manifest that declares `kinds` says which its kinds are: a component is
// one only where it says so, and each kind is named before the `doc` its rows
// wear for their titles.
test('a manifest declaring kinds names its rows by them', () => {
  let src = {
    $defs: {
      dish: { properties: { serves: { type: 'number' } } },
      tasting: { properties: { stars: { type: 'number' } } },
      menu: { kind: true },
    },
    kinds: {
      meal: { is: ['dish'], with: { doc: true, tasting: { stars: 0 } } },
    },
  }
  let v = appVocab(src)
  assertEquals(v.kindOf({ dish: 1, doc: 1, tasting: 1 }), 'meal')
  assertEquals(v.kindOf({ tasting: 1, doc: 1 }), 'doc')
  assertEquals(v.kindOf({ menu: 1, doc: 1 }), 'menu')
  // A manifest without the section keeps a kind for each component.
  assertEquals(appVocab({ $defs: src.$defs }).kindOf({ tasting: 1 }), 'tasting')
  // A kind is said whole or refused at the deploy, each fault in the words
  // that fix it.
  for (
    let [kinds, why] of [
      [['meal'], '"kinds": it is an object'],
      [{ meal: { is: 'dish' } }, 'meal.is lists the components'],
      [{ meal: { with: { doc: false } } }, 'meal.with.doc is true'],
      [{ meal: { is: ['dish'], shape: 1 } }, 'meal.shape is not one of'],
    ] as const
  ) {
    assertThrows(() => appDoc({ ...src, kinds }), Error, why)
  }
  assertThrows(
    () => unsaid(appDoc({ ...src, kinds: { meal: { is: ['dinner'] } } })),
    Error,
    '"kinds" names dinner, which neither vocab.json nor the platform declares',
  )
  assertEquals(unsaid(appDoc(src)).kinds?.meal.before, ['doc'])
})

// There is one form. A manifest of bare component names is not a shorter
// way to say a document — it is refused, in the shape that works.
test('a manifest that is not a document is refused', () => {
  let why = assertThrows(
    () => appDoc('{"recipe": {"serves": "number"}}'),
    Error,
  ).message
  assertStringIncludes(why, 'vocab.json: recipe — a manifest is a JSON Schema')
  assertStringIncludes(why, '"$defs"')
  assertStringIncludes(why, 'guide')
  let legacy = assertThrows(
    () =>
      appDoc({
        $schema: 'https://json-schema.org/draft/2020-12/schema',
        components: { recipe: {} },
      }),
    Error,
  ).message
  let example = legacy.match(/(\{"\$defs".*\})/)?.[1]
  assert(example)
  assertEquals(appDoc(example).$defs?.recipe.properties?.serves.type, 'number')
  // Nothing declared is not a refusal: an app may have no words of its own.
  assertEquals(Object.keys(appDoc('').$defs ?? {}), [])
  assertEquals(Object.keys(appDoc('{}').$defs ?? {}), [])
  assertEquals(Object.keys(appDoc(undefined).$defs ?? {}), [])
})

test('an app with the task vocabulary points task.title at doc.title', () => {
  let words = appVocab({ packages: ['@yaks/task'] })
  assertThrows(() => words.aim('task.title'), Error, '`.task&.doc.title`')
})

// @yaks/workflow shares @yaks/session's `claim` and @yaks/git's `commit`, so an
// app depending on both gets each word once, whichever it names first.
test('a word two dependencies lend is lent once', () => {
  for (
    let packages of [
      ['@yaks/session', '@yaks/workflow'],
      ['@yaks/workflow', '@yaks/session', '@yaks/git'],
    ]
  ) {
    let words = appVocab({ packages })
    assertEquals([!!words.def('claim'), !!words.def('commit')], [true, true])
  }
})

// Which files an app takes is said about the app, beside `$defs`, and kept on
// the document its doors read; a declaration that says nothing sensible is
// refused at the deploy, not discovered at an upload.
test('a manifest says which files the app takes', () => {
  let blob = { maxLength: 1024, contentMediaType: ['image/*'] }
  assertEquals(appDoc({ blob }).blob, blob)
  assertStringIncludes(
    assertThrows(() => appDoc({ blob: { maxLength: '1 MB' } }), Error).message,
    'vocab.json: "blob": maxLength is a whole number of bytes',
  )
})

// YAML is the warm path, and a vocab.json keeps working because YAML reads it
// (@yaks/yaml, M-34605). The two formats of the file are the same manifest;
// which one an app wrote is what a refusal has to name.
test('a manifest may be written as YAML', () => {
  let yml = appDoc(
    '$defs:\n  recipe:\n    properties:\n      serves:\n        type: number\n',
    'vocab.yml',
  )
  assertEquals(yml, appDoc(says({ recipe: { serves: num } })))
})

test('a broken manifest is refused in its own file name', () => {
  assertThrows(
    () => appDoc('recipe:\n - a\n  b: c\n', 'vocab.yml'),
    Error,
    'vocab.yml is not YAML',
  )
  assertThrows(
    () => appDoc('[]', 'vocab.yml'),
    Error,
    'vocab.yml is an object',
  )
})

test('a request permits only declared marks through stored references', () => {
  let request = (permit: unknown, target = {
    type: 'string',
    ref: 'hero',
    death: 'keep',
  }) => ({
    $defs: {
      hero: { properties: {} },
      request: { floor: 'owner', permit, properties: { target } },
    },
  })
  let v = appVocab(request({ completed: 'target' }))
  assertEquals(v.comp('request')?.keywords.permit, { completed: 'target' })
  for (
    let permit of [null, [], { missing: 'target' }, { completed: 'missing' }, {
      hero: 'target',
    }]
  ) {
    assertThrows(
      () => appDoc(request(permit), 'vocab.yml'),
      Error,
      'vocab.yml:',
    )
  }
  assertThrows(
    () =>
      appDoc(request({ completed: 'target' }, {
        type: 'string',
        ref: 'missing',
        death: 'keep',
      })),
    Error,
    'stored reference',
  )
})

// A permit composes the store's words, the named packages' among them. That
// composition is read once as the file loads, and a refusal is kept for the
// test to report rather than failing the file's load.
let beside = await Promise.resolve().then(() =>
  appDoc({
    $defs: {
      hero: { properties: {} },
      request: {
        floor: 'owner',
        permit: { completed: 'target' },
        properties: { target: { type: 'string', ref: 'hero', death: 'keep' } },
      },
    },
    packages: ['@yaks/ux', '@yaks/game'],
  })
).catch((e: Error) => e)
test('a manifest with a permit reads beside the packages it names', () => {
  if (beside instanceof Error) throw beside
  assertEquals(beside.packages, ['@yaks/game', '@yaks/ux'])
})

test('a manifest is refused in the words that fix it', () => {
  assertThrows(() => appDoc('{'), Error, 'vocab.json is not JSON')
  assertThrows(() => appDoc('[]'), Error, 'vocab.json is an object')
  assertThrows(
    () => unsaid(appDoc(says({ doc: { headline: txt } }))),
    Error,
    'doc is a component the platform already declares',
  )
  // Every collision at once, so probing for a free name is one deploy and not
  // one a name (C-32624 item 1).
  assertThrows(
    () =>
      unsaid(appDoc(says({ comment: {}, email: { at: txt }, jotting: {} }))),
    Error,
    'comment, email are components the platform already declares',
  )
  // Why, and every reserved name, so the next pick is free in one deploy.
  let reason = assertThrows(() => unsaid(appDoc(says({ cost: {} }))), Error)
    .message
  assertStringIncludes(reason, 'a name means the same thing in every store')
  for (let n of reserved()) assertStringIncludes(reason, ` ${n} `)
  // A word every app's store has is offered as it is, by its properties.
  assertThrows(
    () => unsaid(appDoc(says({ event: {}, tool_refusal: {} }))),
    Error,
    "To use the platform's event{starts, ends, repeats, place, zone} as " +
      'declared, remove its declaration from vocab.json.',
  )
  // A word the store already declares stays the app's, and a stored manifest
  // is read whatever the list has become since.
  let held = appDoc(says({ gallery: {} }))
  assertEquals(Object.keys(unsaid(held, held).$defs ?? {}), ['gallery'])
  assertThrows(() => unsaid(held), Error, 'gallery is a component')
  assertEquals(unsaid(held, {}, 'vocab.json', ['gallery']), held)
  assertThrows(
    () =>
      unsaid(appDoc(says({ gallery: {}, cost: {} })), {}, 'vocab.json', [
        'gallery',
      ]),
    Error,
    'cost is a component',
  )
  // The list is every platform vocabulary's: an app's store, the directory,
  // and the git object store.
  for (let word of ['member', 'edge', 'space', 'commit']) {
    assertEquals(reserved().includes(word), true, word)
  }
})

let controlNames = appDoc(says({
  builder_install: { value: txt },
  git_mint: { value: txt },
}))
let controlWords = appWords(controlNames)
test('internal controls leave app component names available and keep their declarations', () => {
  assertEquals(unsaid(controlNames), controlNames)
  assertEquals(controlWords.vocab.props('builder_install'), ['value'])
  assertEquals(controlWords.vocab.props('git_mint'), ['value'])
  assertEquals(
    effectsIn(controlWords.docs).find((e) => e.name == 'builder_install')
      ?.start,
    true,
  )
})

let tablesOf = (stmts: Stmt[]) =>
  stmts.flatMap((s) => s.t == 'create table' ? [s.name] : []).sort()

// Each index a schema declares, as `unique table column…`.
let indexes = (stmts: Stmt[]) =>
  stmts.flatMap((s) =>
    s.t == 'create index'
      ? [[
        s.unique ? 'unique' : 'index',
        s.on,
        ...s.cols.map((c) => c.t == 'col' ? c.name : c.t),
      ].join(' ')]
      : []
  )

// Every component the vocabulary declares has a table in an app's store. Each
// vocabulary here is composed when the file loads, as a store composes it once
// for its isolate, so a case times only what it reads of one.
let cookbook = appVocab(says({ recipe: { serves: num }, cooked: {} }))
let planted = schema(cookbook)
test('the loaded app vocabulary plants its component tables', () => {
  let vocab = cookbook, sql = planted
  let tables = tablesOf(sql)
  assertEquals(
    vocab.all.filter((name) => tables.includes(name)),
    vocab.all.filter((name) => !vocab.comp(name)?.computed),
  )
  // Search is installed by the app, not by the storage vocabulary.
  assert(!sql.some((s) => s.t == 'create virtual table'))
})

let platformIndexes = indexes(schema(platformVocab()))
test('the platform declares the uniques its races are decided by', () => {
  for (
    let want of [
      'space slug',
      'app space slug',
      'app store',
      'member space person',
      'hostname name',
      'deploy app version',
      'published name',
    ]
  ) assert(platformIndexes.includes(`unique ${want}`), `no ${want}`)
  // And an address is no longer one of them (T-34657): `former` is history, so
  // two apps may hold one address a year apart. Which app answers at an address
  // now is the tools' word, not an index's. It is still indexed, to be found.
  assert(!platformIndexes.some((i) => i.startsWith('unique former')))
  assert(platformIndexes.includes('index former slug'))
})

test('none of the fleet vocabulary comes with it', () => {
  let mine = new Set(tablesOf(schema(appVocab())))
  // What must not come with it is the fleet's own working life: its canvas,
  // its memories, and the claims its agents hold. A transcript does come, for
  // the app's own models to answer in (D-40545).
  for (
    let word of ['canvas', 'persona', 'memory', 'claim', 'log']
  ) {
    assert(!mine.has(word), `an app's store still plants ${word}`)
  }
})

// A property of an app's own says whether its words are searched, the same way
// @yaks/doc says it of `title` and `body` — the keyword rides the JSON Schema
// document into the loaded vocabulary, which is what @yaks/fts cuts its index
// from (graph.ts `searchable`).
let memos = appVocab({
  $defs: {
    memo: {
      component: true,
      type: 'object',
      properties: {
        note: { type: 'string', search: true },
        aside: { type: 'string' },
      },
    },
  },
})
let searched = fields(memos)
// Each field finds no wearer of a `found: false` component (@yaks/kernel's
// `quarantined`), an app's words as much as the platform's.
test('a searched property of an app reaches the index fields', () => {
  let not = ['quarantined']
  assertEquals(
    searched.filter((f) => f.comp == 'memo'),
    [{ comp: 'memo', prop: 'note', not }],
  )
  // And the platform's own words are declared, not assumed.
  assertEquals(searched.filter((f) => f.comp == 'doc'), [
    { comp: 'doc', prop: 'title', not },
    { comp: 'doc', prop: 'body', not },
  ])
})

// One word, one home (T-32728): the second app in a space to name a word does
// not plant it again — it uses it where it lives, and a property it brings
// grows the home's table. What travels is the property's schema, so the
// keywords a borrowed property declares reach the store that plants it
// (T-37546).
test('a word the space already has is a use, not a home', () => {
  let shelf = appDoc(says({ book: { title: txt, pages: num } }))
  let homes = {
    book: { at: 'reading-list', props: shelf.$defs!.book.properties! },
  }
  let out = homed(
    appDoc(says({ book: { title: txt }, loan: { to: txt } })),
    homes,
  )
  // The word this app is the first to say stays its own; the shared one does
  // not, and the answer says where it lives.
  assertEquals(Object.keys(out.mine.$defs ?? {}), ['loan'])
  assertEquals(out.uses, { book: 'reading-list' })
  assertEquals(out.grows, {})
  assertEquals(livesIn(out.uses), ['uses: book from reading-list'])
  // A manifest that keeps to its own words homes them, borrowing nothing:
  // not the word, and not a property of a type the home would refuse.
  let local = homed(
    appDoc({ ...says({ book: { pages: txt } }), local: true }),
    homes,
  )
  assertEquals([Object.keys(local.mine.$defs ?? {}), local.uses], [
    ['book'],
    {},
  ])

  // A property the home has never seen grows the HOME's table, keywords and
  // all.
  assertEquals(
    homed(
      appDoc({
        $defs: {
          book: {
            component: true,
            type: 'object',
            properties: { blurb: { type: 'string', search: true } },
          },
        },
      }),
      homes,
    ).grows,
    { 'reading-list': { book: { blurb: { type: 'string', search: true } } } },
  )

  // And the one refusal: the same property, two types, named with both and
  // with the app the word lives in.
  let why = assertThrows(
    () => homed(appDoc(says({ book: { pages: txt } })), homes),
    Error,
  ).message
  assertStringIncludes(why, 'book.pages is text here and number in')
  assertStringIncludes(why, 'reading-list, where book lives')
  // It says what works: the home's type, or a name of its own.
  assertStringIncludes(why, 'so declare pages as number as reading-list does')

  // A union is the same type whatever order it lists its members in.
  let tagged = {
    book: {
      at: 'reading-list',
      props: { tags: { type: ['string', 'array'] } } as Record<
        string,
        PropSchema
      >,
    },
  }
  let again = says({ book: { tags: { type: ['array', 'string'] } } })
  assertEquals(homed(appDoc(again), tagged).grows, {})
  assertStringIncludes(
    assertThrows(
      () => homed(appDoc(says({ book: { tags: txt } })), tagged),
      Error,
    ).message,
    'book.tags is text here and array or text in',
  )
})

test('a rule two apps declare runs in the store of each', () => {
  let waters = { rule: true, match: '.plant, +!watered' }
  let homes = { waters: { at: 'garden', props: {}, schema: waters } }
  let out = homed(appDoc({ $defs: { waters } }), homes)
  assertEquals([out.mine.$defs, out.uses], [{ waters }, {}])
  // Nor is another app's rule the home of a component by the same name.
  assertEquals(homed(appDoc(says({ waters: { by: txt } })), homes).uses, {})
})

// A home's release that stops naming a word its borrower still declares keeps
// it, a property-free marker as much as a property (T-4338), and reads its
// peers only when it withdraws something.
test('a home keeps what its borrowers still declare', async () => {
  let was = appDoc(says({
    marked_page: {},
    book: { title: txt, pages: num },
  })).$defs!
  let peers = () =>
    Promise.resolve([appDoc(says({ marked_page: {}, book: { pages: num } }))])
  let next = await lending(
    'home',
    was,
    appDoc(says({ book: { title: txt } })),
    peers,
  )
  assertEquals(next.$defs?.marked_page?.properties, {})
  assertEquals(Object.keys(next.$defs?.book.properties ?? {}), [
    'title',
    'pages',
  ])
  let unasked = () => Promise.reject(new Error('read the peers'))
  let same = appDoc(says({ marked_page: {}, book: { title: txt, pages: num } }))
  assertEquals(await lending('home', was, same, unasked), same)
  let local = { ...appDoc(says({ book: { title: txt } })), local: true }
  assertEquals(await lending('home', was, local, unasked), local)
})

// The `search` keyword is the property's, and a property the platform refuses
// to index says so at the deploy, in @yaks/vocab's own words.
test('a word the manifest stopped naming leaves once it holds nothing', () => {
  let was = says({ recipe: { title: txt, serves: num, notes: txt }, jot: {} })
  let next = says({ recipe: { serves: num } })
  // `recipe.notes` still has values; `recipe.title` and `jot` hold nothing.
  let held = (name: string, prop?: string) =>
    name == 'recipe' && (!prop || prop == 'notes') ? 3 : 0
  let r = grew(was, next, held)
  assertEquals(r.dropped, ['jot', 'recipe.title'])
  assertEquals(r.kept, ['recipe.notes'])
  assertEquals(Object.keys(r.doc.$defs!.recipe.properties!), [
    'serves',
    'notes',
  ])
  // Asked nothing, a store keeps every word: nothing may leave unseen.
  assertEquals(grew(was, next).dropped, [])
})

test('a property takes a new type only while it holds nothing', () => {
  let was = says({ fight: { dealt: { type: 'string', format: 'json' } } })
  let next = says({ fight: { dealt: { type: 'array' } } })
  let r = grew(was, next, () => 0)
  assertEquals([r.added, r.retyped], [['fight.dealt'], ['fight.dealt']])
  assertEquals(r.doc.$defs!.fight.properties!.dealt, { type: 'array' })
  assertStringIncludes(
    assertThrows(() => grew(was, next), Error).message,
    'fight.dealt is already text — a property keeps the type its rows were ' +
      'written under, so declare it as text again',
  )
  // The same union, listed in another order, is no change at all.
  let union = (type: string[]) => says({ dish: { size: { type } } })
  let same = grew(union(['string', 'number']), union(['number', 'string']))
  assertEquals([same.added, same.retyped], [[], []])
})

test('a searched property that holds no prose is refused', () => {
  assertThrows(
    () =>
      appDoc({
        $defs: {
          recipe: {
            component: true,
            type: 'object',
            properties: { serves: { type: 'number', search: true } },
          },
        },
      }),
    Error,
    'recipe.serves is searched but holds no prose',
  )
})

// What a store keeps is the document (graph.ts `#vocabDoor`), and what it
// answers is that document, keywords and all.
test('a store answers the document it means', () => {
  assertEquals(
    meant({
      $defs: {
        recipe: {
          component: true,
          type: 'object',
          properties: { note: { type: 'string', search: true } },
        },
      },
    }).$defs?.recipe.properties,
    { note: { type: 'string', search: true } },
  )
  // An answer nothing can read is an app with no words of its own, never a
  // failed request: a deploy is where a manifest is refused.
  assertEquals(meant('{'), {})
  assertEquals(meant({ recipe: { serves: 'number' } }), {})
  // A word the platform said after the store declared it is still the store's:
  // what it holds is read as it is (vocab.ts `unsaid`).
  assertEquals(
    Object.keys(meant(says({ gallery: {} })).$defs ?? {}),
    ['gallery'],
  )
})

// An app's manifest never says `component: true`: its $defs entries are its
// components, that is the whole of what the file is for, and @yaks/vocab's
// marker (T-37551) is put on here. So a store that accepted a manifest before
// the marker existed reads back as the same words it accepted.
test('a manifest wears the component marker without saying it', () => {
  let doc = appDoc(
    '{"$defs": {"recipe": {"properties": {"serves": ' +
      '{"type": "number"}}}}}',
  )
  assertEquals(doc.$defs?.recipe.component, true)
  assertEquals(appVocab(doc).all.includes('recipe'), true)
  // The same for one read back out of a store, which is where a manifest
  // written before the marker actually comes from.
  assertEquals(
    meant({ $defs: { recipe: { properties: { serves: { type: 'number' } } } } })
      .$defs?.recipe.component,
    true,
  )
})

// Numbers are @yaks/id's, and an app never opted in (T-37831). The directory
// did: `memory_recall` orders by `.order=-entity.num`, which is a property or
// it is a refused filter — so the one place the plugin is loaded is the
// platform's own two stores.
let directoryWords = platformVocab(), gitWords = gitVocab()
test("an app has no numbers; the platform's own stores do", () => {
  assertEquals(cookbook.prop('entity', 'num'), undefined)
  assert(!numbered(cookbook))

  assert(numbered(directoryWords), 'the directory numbers its own')
  assert(numbered(gitWords), 'the object store numbers its own')
})

// A bringer owns its page words in the app manifest, not in the platform.
let toggles: VocabDoc = {
  $defs: {
    Toggle: {
      component: true,
      sync: 'none',
      durable: 'connection',
      properties: { open: { type: 'boolean' } },
    },
    Toggled: {
      component: true,
      sync: 'none',
      durable: '0s',
      properties: { open: { type: 'boolean' } },
    },
  },
}
let toggled = appVocab(toggles)
test('app vocab keeps external UX state page-only, including transient events', () => {
  assertEquals(appDoc(toggles).$defs?.Toggle.sync, 'none')
  let v = toggled
  assertEquals(v.comp('Toggle')?.sync, 'none')
  assertEquals(v.comp('Toggle')?.durable, 'connection')
  assertEquals(v.comp('Toggled')?.sync, 'none')
  assertEquals(v.comp('Toggled')?.durable, '0s')
  assertEquals(v.comp('Toggle')?.writable, ['open'])
  assertThrows(
    () => appDoc({ $defs: { Toggle: { properties: { open: txt } } } }),
    Error,
    'sync',
  )
})

// The vocabulary of an app that declares nothing: the core alone, composed once
// for the file, as a store keeps it for its isolate.
let bare = appVocab({})

// Journal names in a manifest are refused; an app never loads them implicitly,
// nor by naming @yaks/journal as a dependency.
test('app vocabularies never load journal components', () => {
  assertEquals(bare.comp('_tx'), undefined)
  assertEquals(bare.comp('_change'), undefined)
  let journal = lentDocs(appDoc({ packages: ['@yaks/journal'] }))
  for (let name of ['_tx', '_change']) {
    assert(!journal.some((doc) => doc.$defs?.[name]))
  }
  assertThrows(() =>
    appVocab({
      $defs: {
        _tx: { component: true, properties: {} },
        _change: { component: true, properties: {} },
      },
    })
  )
})

// A package an app names as a "platform" dependency, and the word it lends,
// read off the package rather than written down here.
let LENDER = '@yaks/tmux'
let lends = Object.keys(tmuxDocs[0].$defs ?? {})[0]
let pkgJson = (deps: Record<string, string>) =>
  JSON.stringify({ dependencies: deps })
let platform = pkgJson({ [LENDER]: 'platform', three: '^0.180.0' })
// The declaration a deploy hands the store, before and after package.json
// names the package: the store refuses the word, then speaks it as the
// package declares it.
test("a dependency package.json names is the store's words too", async () => {
  let vocab = appVocab(stated(null))
  await throws(
    () =>
      graph({ vocab, storage: ram(vocab) }).apply([
        { entity: { eid: 'pane-1' }, [lends]: {} },
      ]),
    new RegExp(`unknown component: ${lends}`),
  )
  let after = appVocab(stated(null, 'vocab.json', platform))
  equal(
    Object.keys(after.def(lends)?.properties ?? {}),
    Object.keys(tmuxDocs[0].$defs?.[lends].properties ?? {}),
  )
})

// A page that composes a package's page-only words beside the store's own
// (Vale's `pageDocs`) never finds them declared twice.
test('a package every store speaks, a page-only one, or an npm one lends nothing', () => {
  let none: Record<string, string>[] = [
    { '@yaks/draft': 'platform' },
    { '@yaks/ux': 'platform' },
    { three: '^0.180.0' },
  ]
  for (let deps of none) {
    equal(lentDocs(stated(null, 'vocab.json', pkgJson(deps))), [])
  }
})

test("package.json is read as the compile reads it, and vocab.json can't name packages", () => {
  assertThrows(() => stated(null, 'vocab.json', '{'), Error, 'not JSON')
  assertThrows(
    () => stated('{"packages": ["@yaks/tmux"], "$defs": {}}', 'vocab.json'),
    Error,
    'vocab.json: "packages"',
  )
})

// A manifest declaring the word its dependency lends, and the vocabulary its
// store speaks once the word is the app's own: composed once for the file.
let twice = appDoc({ ...says({ [lends]: { label: txt } }), packages: [LENDER] })
let spoken = appVocab(twice)

test("a manifest declaring a dependency's word is refused, naming both", () => {
  let refused = assertThrows(() => unlent(twice), Error).message
  for (let said of [lends, LENDER, 'vocab.json']) {
    assertStringIncludes(refused, said)
  }
  // A word the store already held as its own beside that package, or one a
  // release already admitted, stays the app's in its own store.
  equal(unlent(twice, twice), twice)
  equal(unlent(twice, {}, 'vocab.json', [lends]), twice)
  assert(spoken.prop(lends, 'label'))
})

test('a rule joining an entity to a plain value is refused, naming the rule and the variable', () => {
  let ref: PropSchema = { type: 'string', ref: 'entity', death: 'keep' }
  let asking = (call: PropSchema): VocabDoc => ({
    $defs: {
      ...says({ ask: { call }, asked: { of: ref } }).$defs,
      ask_failed: { rule: true, match: '$a .ask.call=$c; $c .asked.of=$a' },
    },
  })
  let refused = assertThrows(() => unmixed(asking(txt)), Error).message
  for (let said of ['ask_failed', '$c', '"ref": "entity"']) {
    assertStringIncludes(refused, said)
  }
  equal(unmixed(asking(ref)), asking(ref))
})

test('a rollback that names fewer packages keeps those whose words hold rows', () => {
  let was = appDoc({ packages: [LENDER] })
  let held = grew(was, {}, (name) => name == lends ? 2 : 0)
  assertEquals(held.doc.packages, [LENDER])
  assertEquals(held.dropped, [])
  let empty = grew(was, {}, () => 0)
  assertEquals(empty.doc.packages, undefined)
  assertEquals(empty.dropped, [lends])
})

// A word an app declared as its own, which a package it now names took over:
// the store keeps the app's table and grows it by what the package says of
// the word, naming as kept only what rows hold that the package lacks.
test('a word a dependency took over grows by what the dependency says of it', () => {
  let own = tmuxDocs[0].$defs?.[lends].properties ?? {}
  let pane = Object.keys(own).find((p) =>
    own[p].type == 'string' && !own[p].ref
  )!
  let more = Object.keys(own).filter((p) => p != pane)
  let was = appDoc({
    ...says({ [lends]: { [pane]: own[pane], old: txt } }),
    packages: [LENDER],
  })
  let next = appDoc({ packages: [LENDER] })
  let held = grew(was, next, () => 1)
  let words = appVocab(held.doc)
  for (let prop of [...Object.keys(own), 'old']) assert(words.prop(lends, prop))
  equal(held.added, more.map((p) => `${lends}.${p}`))
  equal(held.kept, [`${lends}.old`])
  let emptied = grew(was, next, (_, prop) => prop == 'old' ? 0 : 1)
  equal([emptied.dropped, emptied.kept], [[`${lends}.old`], []])
  let retyped = appDoc({
    ...says({ [lends]: { [pane]: num } }),
    packages: [LENDER],
  })
  assertThrows(() => grew(retyped, next, () => 1), Error, 'already')
  equal(grew(retyped, next, (_, prop) => prop ? 0 : 1).retyped, [
    `${lends}.${pane}`,
  ])
})

// A word the app declared, emptied and left to the package it now names, is
// still spoken; a word nothing lends is gone.
test('an emptied word a dependency lends is not said to be dropped', () => {
  let named = appDoc({ packages: [LENDER] })
  equal(gone([lends, 'jot'], named), ['jot'])
  equal(gone([lends, 'jot'], appDoc({})), [lends, 'jot'])
})

test('the components a manifest leaves undescribed are named', () => {
  assertEquals(
    undescribed({
      $defs: {
        meeting: { description: 'One meeting of a board', properties: {} },
        posting: { description: '  ', properties: {} },
        moved: { properties: {} },
        // A lens step and a command are not components.
        seen_was: { lens: true, step: 1, ops: [] },
        add_meeting: { tool: true, description: 'Add one' },
        // Nor is a rule.
        meeting_moves: { rule: true, match: '.meeting, +!moved' },
      },
    } as VocabDoc),
    ['posting', 'moved'],
  )
})

test('a vocabulary that says what each word is leaves nothing to warn of', () => {
  equal(
    unwritten({
      $defs: {
        reading: {
          description: 'A temperature taken, on the forecast page',
          properties: { at: txt },
        },
      },
    }),
    [],
  )
})

test('a reference or a flag with no description is warned of, a plain value not', () => {
  equal(
    unwritten({
      $defs: {
        posting: {
          description: 'A notice on the home page',
          properties: {
            document: { type: 'string', ref: 'document' },
            urgent: { type: 'boolean', description: 'Show it first' },
            until: { type: 'string', format: 'date-time' },
          },
        },
      },
    }),
    [
      'no description yet: posting.document — say what each reference ' +
      'points at and what each flag means',
    ],
  )
})
