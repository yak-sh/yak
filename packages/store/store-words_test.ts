// What the stores speak and what a deploy does to an app's words: storesOf
// (store-words.ts) over vocabularies this file hands it. Every store has the
// kernel's and @yaks/doc's words; the rest are stand-ins, each only as much as
// a case concerns. Each vocabulary is composed when the file loads, as a store
// composes it once for its isolate, so a case times only what it reads of one.
import { equal, match, test, throws } from '@yaks/testing'
import {
  assert,
  assertEquals,
  assertStringIncludes,
  assertThrows,
} from '@std/assert'
import { graph } from '@yaks/graph'
import { ram } from '@yaks/ram'
import { schema } from '@yaks/sqlite'
import type { Stmt } from '@yaks/sql'
import { fields } from '@yaks/fts'
import { docs as docDocs } from '@yaks/doc/vocab'
import { docs as kernelDocs } from '@yaks/kernel/vocab'
import { docs as taskDocs } from '@yaks/task/vocab'
import { effectsIn, type PropSchema, type VocabDoc } from '@yaks/vocab'
import { storesOf } from './store-words.ts'
import { teachQuery } from './teach-query.ts'

let comp = (properties: Record<string, PropSchema> = {}) => ({
  component: true,
  type: 'object',
  properties,
})
let words = (...docs: VocabDoc[]) => ({ docs })
let str: PropSchema = { type: 'string' }

// A package an app names as a "platform" dependency, and the word it lends.
let LENDER = '@yaks/tmux'
let lends = 'pane'
let lender = { target: str, command: str }

let {
  appDoc,
  appVocab,
  appWords,
  gone,
  grew,
  lentDocs,
  meant,
  reserved,
  stated,
  taught,
  unlent,
  unmixed,
  unsaid,
  wordAdvice,
} = storesOf({
  stacks: {
    app: {
      plugins: [
        {
          use: '@yaks/kernel',
          words: ['entity', 'comment', 'completed', 'quarantined'],
        },
        '@yaks/doc',
        '@yaks/draft',
        'app',
      ],
    },
    directory: { plugins: ['directory'] },
    git: { plugins: ['@yaks/git'] },
  },
  facets: {
    '@yaks/kernel': { docs: kernelDocs },
    '@yaks/doc': { docs: docDocs },
    '@yaks/draft': words({ $defs: { draft: comp() } }),
    app: words(
      {
        $defs: {
          email: comp(),
          event: comp({ starts: str, ends: str }),
          gallery: comp(),
          grant: comp({ access: str }),
          step: comp({ match: str }),
        },
      },
      // The platform's own controls, whose names it leaves to apps.
      { reserved: false, $defs: { sweep: { effect: true, start: true } } },
    ),
    directory: words({
      $defs: {
        member: comp(),
        edge: comp(),
        space: comp(),
        cost: comp(),
        tool_refusal: comp(),
        recovery: comp(),
      },
    }),
    '@yaks/git': words({ $defs: { commit: comp() } }),
    '@yaks/session': words({ $defs: { claim: comp() } }),
    '@yaks/workflow': words({ $defs: { workflow: comp() } }),
    '@yaks/task': { docs: taskDocs },
    '@yaks/game': words({ $defs: { score: comp() } }),
    '@yaks/ux': words({ $defs: { Open: { ...comp(), sync: 'none' } } }),
    '@yaks/journal': words({ $defs: { _tx: comp(), _change: comp() } }),
    [LENDER]: words({ $defs: { [lends]: comp(lender) } }),
  },
})

// A manifest in the one form, without every test saying `$defs` and
// `properties` around it. The properties are written as they are declared.
let says = (defs: Record<string, Record<string, PropSchema>>): VocabDoc => ({
  $defs: Object.fromEntries(
    Object.entries(defs).map(([name, props]) => [name, { properties: props }]),
  ),
})

let txt: PropSchema = { type: 'string' }

let num: PropSchema = { type: 'number' }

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
    "To use the platform's event{starts, ends} as " +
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

let controlNames = appDoc(says({ sweep: { value: txt } }))
let controlWords = appWords(controlNames)
test('internal controls leave app component names available and keep their declarations', () => {
  assertEquals(unsaid(controlNames), controlNames)
  assertEquals(controlWords.vocab.props('sweep'), ['value'])
  assertEquals(
    effectsIn(controlWords.docs).find((e) => e.name == 'sweep')?.start,
    true,
  )
})

let tablesOf = (stmts: Stmt[]) =>
  stmts.flatMap((s) => s.t == 'create table' ? [s.name] : []).sort()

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
  for (let own of ['recipe', 'cooked']) assert(tables.includes(own), own)
  // Search is installed by the app, not by the storage vocabulary.
  assert(!sql.some((s) => s.t == 'create virtual table'))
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
  // what it holds is read as it is (store-words.ts `unsaid`).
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

// Journal names in a manifest are refused; an app never loads them by naming
// @yaks/journal as a dependency.
test('app vocabularies never load journal components', () => {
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
    Object.keys(lender),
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

let handing: [string, VocabDoc][] = [
  ['grant', {
    $defs: {
      ...says({ note: {} }).$defs,
      promote: { rule: true, match: '.note, +!grant, +grant.access=owner' },
    },
  }],
  ['grant', {
    ...says({ note: {} }),
    kinds: { note: { with: { grant: { access: 'owner' } } } },
  }],
  ['step', {
    $defs: {
      ...says({ note: {} }).$defs,
      plant: { rule: true, match: '.note, +!step, +step.match=x' },
    },
  }],
]
for (let [i, [word, doc]] of handing.entries()) {
  test(`a rule that writes ${word} is refused (${i + 1})`, () => {
    let refused = assertThrows(() => unmixed(doc), Error).message
    assertStringIncludes(refused, `can't write ${word}`)
  })
}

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
  let was = appDoc({
    ...says({ [lends]: { target: txt, old: txt } }),
    packages: [LENDER],
  })
  let next = appDoc({ packages: [LENDER] })
  let held = grew(was, next, () => 1)
  let words = appVocab(held.doc)
  for (let prop of [...Object.keys(lender), 'old']) {
    assert(words.prop(lends, prop))
  }
  equal(held.added, [`${lends}.command`])
  equal(held.kept, [`${lends}.old`])
  let emptied = grew(was, next, (_, prop) => prop == 'old' ? 0 : 1)
  equal([emptied.dropped, emptied.kept], [[`${lends}.old`], []])
  let retyped = appDoc({
    ...says({ [lends]: { target: num } }),
    packages: [LENDER],
  })
  assertThrows(() => grew(retyped, next, () => 1), Error, 'already')
  equal(grew(retyped, next, (_, prop) => prop ? 0 : 1).retyped, [
    `${lends}.target`,
  ])
})

// A word the app declared, emptied and left to the package it now names, is
// still spoken; a word nothing lends is gone.
test('an emptied word a dependency lends is not said to be dropped', () => {
  let named = appDoc({ packages: [LENDER] })
  equal(gone([lends, 'jot'], named), ['jot'])
  equal(gone([lends, 'jot'], appDoc({})), [lends, 'jot'])
})

for (let word of ['individual', 'household', 'relation']) {
  test(`.${word} is refused with the package that declares it`, () => {
    let message = `no component called ${word} (closest declared: .filed)`
    let advice = wordAdvice(word)!
    match(advice.text, /"@yaks\/people": "platform" in its package.json/)
    let across = taught(message)
    equal(across.text, `no component called ${word} — ${advice.text}`)
    equal(taught(across.text), across)
  })
}

for (
  let [word, tool] of [
    ['file', 'app_files'],
    ['release', 'app_versions'],
    ['app_error', 'app_errors'],
  ]
) {
  test(`.${word} is refused with ${tool} by one store and across a reach`, async () => {
    let message = `no component called ${word} (closest declared: .filed)`
    let advice = wordAdvice(word)!
    let across = taught(message)
    equal(across.text, `no component called ${word} — ${advice.text}`)
    equal(taught(across.text), across)
    let answer = await teachQuery(
      Response.json({ error: 'Unknown', message }, { status: 400 }),
      appVocab(),
      {
        env: {},
        directory: () => false,
        manifest: () => ({}),
        released: () => true,
        lentDocs,
        taught,
      },
    )
    let one = await answer.json()
    equal({ text: one.message, commands: one.commands }, across)
    let [first] = across.commands
    equal(first.name, tool)
    assert(one.message.slice(first.start, first.end).startsWith(`${tool}(`))
  })
}

test('.recovery is refused with the Connections page, not app_list or connection_list', () => {
  let advice = wordAdvice('recovery')!
  match(advice.text, /yaks\.app\/manage\/<space>\/connections/)
  equal(advice.text.includes('app_list'), false)
  equal(advice.text.includes('connection_list'), false)
})
