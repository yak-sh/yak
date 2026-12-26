/** Portable assembly binds the same facets over storage with no box resources. */
import { memoryBlobs } from '@yaks/blob'
import { effects } from '@yaks/effects'
import {
  type Bundle,
  type Comp,
  type Graph,
  graph,
  mint,
  type Plugin,
} from '@yaks/graph'
import { ram } from '@yaks/ram'
import { ramVault } from '@yaks/secrets'
import { equal, test, throws } from '@yaks/testing'
import type { VocabDoc } from '@yaks/vocab'
import * as esbuild from 'esbuild'
import { toolEid } from '@yaks/tools'
import { assemble, assembly, type Binding, prepare } from './assembly.ts'
import { compositionAnatomy } from './anatomy.ts'
import type { Config } from './config.ts'
import type { Facets, Load } from './facets.ts'
import type { View } from './mod.ts'

let facets: Partial<Facets> = {
  vocab: {
    docs: [{
      $defs: {
        book: {
          component: true,
          type: 'object',
          properties: { title: { type: 'string' } },
        },
        book_list: {
          tool: true,
          description: 'List books',
          input: {},
          readOnly: true,
        },
      },
    }],
  },
  graph: {
    plugins: () => [{
      name: 'punctuation',
      hooks: {
        normalize: (bundles) =>
          bundles.map((b) =>
            b.book ? { ...b, book: { title: `${(b.book as Comp).title}!` } } : b
          ),
      },
    }],
  },
  tools: { runs: () => ({ book_list: (_, g) => g.read('.book') }) },
}
let loading = (imported: string[]): Load => (_, name) => {
  imported.push(name)
  return Promise.resolve(facets[name] ?? null)
}
let blobs = memoryBlobs()
let vault = ramVault()
let stopping = new AbortController().signal
let binding = (): Binding => ({
  host: {
    me: 'host',
    vault,
    blobs,
    artifacts: blobs,
    stopping,
    duties: () => Promise.resolve(),
    end: () => Promise.resolve(),
    bury: () => Promise.resolve([]),
    gone: () => Promise.resolve(false),
  },
  storage: (host) => ram(host.vocab),
  effects: (host, disabled) =>
    effects(host.vocab, {
      disabled,
      owes: host.roles.includes('effects') ? 'handled' : 'declared',
      write: (bundles) => host.graph.apply(bundles),
    }),
})
let config = { plugins: ['library'] }
// Warm the shared vocabulary independently of the behavior being measured.
await assembly(config, ['graph'], loading([]))

let disposal = (await assembly(config, ['graph'], loading([]))).bind(binding())
test('assembly disposal awaits resources once and continues after a failure', async () => {
  let entered = Promise.withResolvers<void>()
  let release = Promise.withResolvers<void>()
  let seen: string[] = []
  let defect = new Error('cleanup failed')
  disposal.host.defer(async () => {
    await disposal.host.graph.apply([
      { entity: { eid: 'closed' }, book: { title: 'released' } },
    ])
    seen.push('released')
  })
  disposal.host.defer(async () => {
    entered.resolve()
    await release.promise
    seen.push('failed')
    throw defect
  })
  let closing = disposal.close()
  await entered.promise
  equal(disposal.close() === closing, true)
  equal(seen, [])
  release.resolve()
  let caught: unknown
  try {
    await closing
  } catch (error) {
    caught = error
  }
  equal(caught, defect)
  equal(seen, ['failed', 'released'])
  equal((await disposal.host.graph.get(['closed']))[0].book, {
    title: 'released!',
  })
})

test('portable assembly imports only the facets of its served roles', async () => {
  let imported: string[] = []
  await assembly(config, ['graph'], loading(imported))
  equal(imported, ['vocab', 'graph'])
})

let ran: string[] = []
let workflow: Plugin = {
  name: 'publishing',
  rules: [{
    phase: 'effect',
    match: '*book',
    run: () => void ran.push('rule'),
  }],
  hooks: {
    effect: (bundles) => (ran.push('hook'), bundles),
  },
}
let workflowPlan = await assembly(
  config,
  ['graph'],
  (plugin, facet) =>
    facet == 'graph'
      ? Promise.resolve({ plugins: () => [workflow] })
      : loading([])(plugin, facet),
)

test('branch writes keep workflows isolated and live writes still run them', async () => {
  let { host: branch } = workflowPlan.bind({ ...binding(), unobserved: true })
  let { host: live } = workflowPlan.bind(binding())
  let book = [{ entity: { eid: 'b' }, book: { title: 'Dune' } }]
  await branch.graph.apply(book)
  equal(ran, [])
  await live.graph.apply(book)
  equal(ran, ['rule', 'hook'])
})

let toolImports: string[] = []
let lazy =
  (await assembly(config, ['graph'], loading(toolImports))).bind(binding())
    .host
await lazy.graph.apply([{ entity: { eid: 'b' }, book: { title: 'Dune' } }])
test('portable assembly loads tool code once on its first call', async () => {
  equal(toolImports, ['vocab', 'graph'])
  let asked: Bundle = {
    entity: { eid: 'ask' },
    call: { to: toolEid('book_list'), args: {} },
  }
  equal((await lazy.runner.read(asked))[0].book, { title: 'Dune!' })
  equal(toolImports, ['vocab', 'graph', 'tools'])
  await lazy.runner.read(asked)
  equal(toolImports, ['vocab', 'graph', 'tools'])
})

test('composed tools and effects read colliding words in their package', async () => {
  let packageOf = (field: string): VocabDoc => ({
    $id: `urn:uuid:${mint()}`,
    $defs: {
      score: {
        $id: `urn:uuid:${mint()}`,
        component: true,
        properties: { [field]: { type: 'number' } },
      },
    },
  })
  let tally = packageOf('points')
  Object.assign(tally.$defs!, {
    score_show: {
      tool: true,
      description: 'Read the scores',
      input: {},
      readOnly: true,
    },
    score_seen: { effect: true, created: ['score'] },
  })
  let other = packageOf('rank')
  let seen: unknown[] = []
  let load: Load = (plugin, facet) =>
    Promise.resolve(
      facet == 'vocab'
        ? { docs: [plugin == '@test/tally' ? tally : other] }
        : plugin != '@test/tally'
        ? null
        : facet == 'tools'
        ? { runs: () => ({ score_show: (_, g) => g.read('.score') }) }
        : facet == 'effects'
        ? {
          effects: () => ({
            score_seen: async (event, tx) => {
              let [row] = await tx.get([event.entity.eid], ['score'])
              seen.push([event.name, event.comp, row.score])
            },
          }),
        }
        : null,
    )
  let plan = await assembly(
    { plugins: ['@test/rank', '@test/tally'] },
    ['graph', 'effects'],
    load,
  )
  let { host } = plan.bind(binding())
  await host.graph.in({ label: '@test/rank' }).apply([
    { entity: { eid: 'rank' }, score: { rank: 1 } },
  ])
  await host.graph.in({ label: '@test/tally' }).apply([
    { entity: { eid: 'score' }, score: { points: 7 } },
  ])
  equal(seen, [['score', { points: 7 }, { points: 7 }]])
  let rows = await host.runner.read({
    entity: { eid: 'ask' },
    call: { to: toolEid('score_show'), args: {} },
  })
  equal(
    rows.filter((row) => row['@test/tally:score'] || row['@test/rank:score'])
      .map((row) => [row.entity.eid, row['@test/tally:score']]),
    [
      ['score', { points: 7 }],
    ],
  )
})

let deferred = await prepare(config, ['graph'], loading([]))
let runner = deferred.factories.runner
let runners = 0
deferred.factories.runner = (...args) => {
  runners++
  return runner(...args)
}
let parts: string[] = []
let deferredPlan = assemble(config, ['graph'], loading([]), deferred, {
  part: (name) => parts.push(name),
})
test('graph reads and writes leave the tool runner deferred until a call needs it', async () => {
  let before = runners
  let { host } = deferredPlan.bind(binding())
  let boundParts = parts.length
  await host.graph.apply([{ entity: { eid: 'd' }, book: { title: 'Dune' } }])
  equal((await host.graph.get(['d']))[0].book, { title: 'Dune!' })
  equal(runners, before)
  equal(host.tools.some((t) => t.name == 'graph_show'), true)
  equal(runners, before)
  let call = {
    entity: { eid: 'show' },
    call: { to: toolEid('graph_show'), args: { ids: ['d'] } },
  }
  equal((await host.runner.read(call))[0].book, { title: 'Dune!' })
  await host.runner.read(call)
  equal(runners, before + 1)
  equal(parts.length, boundParts)
})

test('portable assembly lets its host surround contributed graph hooks', async () => {
  let plan = await assembly(config, ['graph'], loading([]))
  let { host } = plan.bind({
    ...binding(),
    graph: (options) =>
      graph({
        ...options,
        plugins: [{
          name: 'uppercase',
          hooks: {
            normalize: (bundles) =>
              bundles.map((b) =>
                b.book
                  ? {
                    ...b,
                    book: {
                      title: String((b.book as Comp).title).toUpperCase(),
                    },
                  }
                  : b
              ),
          },
        }, ...options.plugins ?? []],
      }),
  })
  await host.graph.apply([{ entity: { eid: 'b' }, book: { title: 'Dune' } }])
  equal((await host.graph.get(['b']))[0].book, { title: 'DUNE!' })
})

let selectedConfig = { plugins: [{ use: 'library', words: ['book'] }] }
let selectedPlan = await assembly(selectedConfig, ['graph'], loading([]))
let selectedHost = selectedPlan.bind(binding()).host
test('chosen words admit writes and omit unselected tools from declarations and bindings', async () => {
  let host = selectedHost
  await host.graph.apply([{ entity: { eid: 'b' }, book: { title: 'Dune' } }])
  equal((await host.graph.get(['b']))[0].book, { title: 'Dune!' })
  equal(selectedPlan.words.tools().some((t) => t.name == 'book_list'), false)
  equal(host.tools.some((t) => t.name == 'book_list'), false)
  // The same imported facet may be used again with a different selection.
  equal(
    (await assembly(config, ['graph'], loading([]))).words.tools().some((t) =>
      t.name == 'book_list'
    ),
    true,
  )
})

let own: VocabDoc[] = [{
  label: 'catalogue',
  $defs: {
    book: {
      component: true,
      properties: { author: { type: 'string' } },
    },
    shelf: { component: true, properties: { number: { type: 'integer' } } },
  },
}]
let plain: Load = (_, name) =>
  Promise.resolve(name == 'vocab' ? facets.vocab! : null)
let owned = await assembly(config, ['graph'], plain, { docs: own })
let ownedHost = owned.bind(binding()).host
let otherHost = (await assembly(config, ['graph'], plain)).bind(binding()).host
test('graph-owned words replace plugin components and admit their own properties', async () => {
  let host = ownedHost
  await host.graph.apply([{
    entity: { eid: 'b' },
    book: { author: 'Herbert' },
    shelf: { number: 2 },
  }])
  equal((await host.graph.get(['b']))[0].book, { author: 'Herbert' })
  await throws(() =>
    host.graph.apply([{
      entity: { eid: 'b' },
      book: { title: 'Dune' },
    }]), 'title')
  // Sharing facets must not leak a graph's own definition into another graph.
  let other = otherHost
  await other.graph.apply([{ entity: { eid: 'b' }, book: { title: 'Dune' } }])
  equal((await other.graph.get(['b']))[0].book, { title: 'Dune' })
})

test('a graph-owned shadow cannot conceal duplicate plugin declarations', async () => {
  await throws(() =>
    assembly({ plugins: ['one', 'two'] }, ['graph'], plain, {
      docs: own,
    }), "component 'book' is declared twice")
})

test('a chosen word must be declared by that plugin', async () => {
  await throws(() =>
    assembly(
      {
        plugins: [{ use: 'library', words: ['bok'] }],
      },
      ['graph'],
      plain,
    ), "library declares no word 'bok'")
})

let seen: string[] = []
let watched: Partial<Facets> = {
  vocab: {
    docs: [{
      $defs: {
        book: facets.vocab!.docs![0].$defs!.book,
        book_seen: { effect: true, created: ['book'] },
        book_sent: { effect: true, created: ['book'] },
      },
    }],
  },
  effects: {
    effects: () => ({
      book_seen: () => void seen.push('seen'),
      book_sent: () => void seen.push('sent'),
    }),
  },
}
let watch: Load = (_, name) => Promise.resolve(watched[name] ?? null)
let watchPlan = await assembly(
  {
    plugins: [{ use: 'library', words: ['book', 'book_seen'] }],
  },
  ['graph', 'effects'],
  watch,
)
let watchingHost = watchPlan.bind(binding()).host
test('effect word selection runs only the selected handler after a write', async () => {
  await watchingHost.graph.apply([{
    entity: { eid: 'b' },
    book: { title: 'Dune' },
  }])
  equal(seen, ['seen'])
  seen.length = 0
})

let bad: Load = (_, name) =>
  Promise.resolve(
    name == 'effects'
      ? { effects: () => ({ book_sene: () => {} }) }
      : watched[name] ?? null,
  )
let badPlan = await assembly(
  {
    plugins: [{ use: 'library', words: ['book', 'book_seen'] }],
  },
  ['graph', 'effects'],
  bad,
)
test('word selection still refuses an undeclared effect handler', async () => {
  await throws(() => badPlan.bind(binding()), 'library handles book_sene')
})

let repeatedPlan = await assembly(
  {
    plugins: [
      { use: 'library', words: ['book'] },
      { use: 'library', words: ['book_list'] },
    ],
  },
  ['graph'],
  loading([]),
)
let repeatedHost = repeatedPlan.bind(binding()).host
test('separate selections of one package bind each tool once', () => {
  equal(repeatedHost.tools.filter((t) => t.name == 'book_list').length, 1)
})

let sender: Partial<Facets> = { effects: watched.effects }
let omittedPlan = await assembly(
  {
    plugins: [{ use: 'library', words: ['book'] }, 'sender'],
  },
  ['graph', 'effects'],
  (plugin, name) =>
    Promise.resolve((plugin == 'library' ? watched : sender)[name] ?? null),
)
let omittedHost = omittedPlan.bind(binding()).host
test('a handler lent by another plugin is omitted with its declaration', async () => {
  await omittedHost.graph.apply([{
    entity: { eid: 'b' },
    book: { title: 'Dune' },
  }])
  equal(seen, [])
})

let optional: Partial<Facets> = {
  ...watched,
  vocab: {
    docs: [{
      $defs: {
        ...watched.vocab!.docs![0].$defs!,
        book_seen: { effect: true, created: ['book'], option: 'notes' },
      },
    }],
  },
}
let repeatedEffects = (await assembly(
  {
    plugins: [
      { use: 'library', words: ['book', 'book_seen'], with: { notes: true } },
      { use: 'library', words: ['book_sent'] },
    ],
  },
  ['graph', 'effects'],
  (_, name) => Promise.resolve(optional[name] ?? null),
))
  .bind(binding()).host
test('separate selections retain their own effect options and handlers', async () => {
  await repeatedEffects.graph.apply([{
    entity: { eid: 'b' },
    book: { title: 'Dune' },
  }])
  equal(seen, ['seen', 'sent'])
  seen.length = 0
})

for (
  let [notes, on] of [[{ run: ['x'] }, true], [[], false], [undefined, false]]
) {
  let { host } = (await assembly(
    { plugins: [{ use: 'library', with: { notes } }] },
    ['graph', 'effects'],
    (_, name) => Promise.resolve(optional[name] ?? null),
  )).bind(binding())
  test(`an effect's option set to ${JSON.stringify(notes)} is ${on ? 'on' : 'off'}`, async () => {
    seen.length = 0
    await host.graph.apply([{
      entity: { eid: 'b' },
      book: { title: 'Dune' },
    }])
    equal(seen.includes('seen'), on)
    seen.length = 0
  })
}

let extended: Partial<Facets> = {
  vocab: {
    docs: [{
      $defs: {
        book: {
          component: true,
          extends: true,
          properties: { isbn: { type: 'string' } },
        },
      },
    }],
  },
}
let ownedBase = (await assembly(
  config,
  ['graph'],
  (_, name) => Promise.resolve(extended[name] ?? null),
  { docs: own },
)).bind(binding()).host
test('graph-owned declarations supply a base and replace plugin extensions', async () => {
  await ownedBase.graph.apply([{
    entity: { eid: 'b' },
    book: { author: 'Herbert' },
  }])
  await throws(() =>
    ownedBase.graph.apply([{
      entity: { eid: 'b' },
      book: { isbn: '123' },
    }]), 'isbn')
})

let decoded = (await assembly(config, ['graph'], plain, {
  docs: JSON.parse(JSON.stringify(own)),
})).bind(binding()).host
let decodedAgain = (await assembly(config, ['graph'], plain, {
  docs: JSON.parse(JSON.stringify(own)),
})).bind(binding()).host
let revised = (await assembly(config, ['graph'], plain, {
  docs: [{
    $defs: {
      book: { component: true, properties: { pages: { type: 'integer' } } },
    },
  }],
})).bind(binding()).host

test('decoded graph-owned words keep independent storage and changed declarations', async () => {
  await decoded.graph.apply([{
    entity: { eid: 'copy' },
    book: { author: 'Herbert' },
  }])
  equal(await decodedAgain.graph.get(['copy']), [])
  await decodedAgain.graph.apply([{
    entity: { eid: 'copy' },
    book: { author: 'Le Guin' },
  }])
  equal((await decoded.graph.get(['copy']))[0].book, { author: 'Herbert' })
  equal((await decodedAgain.graph.get(['copy']))[0].book, {
    author: 'Le Guin',
  })
  await revised.graph.apply([{
    entity: { eid: 'copy' },
    book: { pages: 412 },
  }])
  equal((await revised.graph.get(['copy']))[0].book, { pages: 412 })
  await throws(
    () =>
      revised.graph.apply([{
        entity: { eid: 'copy' },
        book: { author: 'Herbert' },
      }]),
    'author',
  )
})

let legacyDoc: VocabDoc = {
  $defs: {
    book: facets.vocab!.docs![0].$defs!.book,
    book_named: { rule: true, match: '.book.title!=Plugin +book.title=Plugin' },
  },
}
let legacy: Load = (_, name) =>
  Promise.resolve(
    name == 'vocab'
      ? { docs: [legacyDoc] }
      : name == 'graph'
      ? { plugins: () => [{ name: 'library', vocab: [legacyDoc] }] }
      : null,
  )
let ruleSelection = await assembly(
  { plugins: [{ use: 'library', words: ['book'] }] },
  ['graph'],
  legacy,
)
let ruleSelected = ruleSelection.bind(binding()).host
test('chosen words omit rules from a graph plugin’s original vocabulary', async () => {
  await ruleSelected.graph.apply([{
    entity: { eid: 'b' },
    book: { title: 'Dune' },
  }])
  equal((await ruleSelected.graph.get(['b']))[0].book, { title: 'Dune' })
})
let ruleShadow = await assembly(
  { plugins: [{ use: 'library', words: ['book'] }] },
  ['graph'],
  legacy,
  {
    docs: [{
      $defs: {
        book: {
          component: true,
          type: 'object',
          properties: { author: { type: 'string' } },
        },
        book_authored: {
          rule: true,
          match: '.book.author!=Herbert +book.author=Herbert',
        },
      },
    }],
  },
)
let ruleOwned = ruleShadow.bind(binding()).host
await ruleOwned.graph.apply([{
  entity: { eid: 'b' },
  book: { author: 'Unknown' },
}])
let ruleOwnedBook = (await ruleOwned.graph.get(['b']))[0].book
test('graph-owned rules run against shadows without original plugin rules returning', () => {
  equal(ruleOwnedBook, { author: 'Herbert' })
})

let twiceConfigured = (await assembly(
  {
    plugins: [
      { use: 'library', words: [], with: { prefix: 'a' } },
      { use: 'library', words: [], with: { prefix: 'b' } },
    ],
  },
  ['graph'],
  (_, name) =>
    Promise.resolve(
      name == 'vocab' ? facets.vocab! : name == 'graph'
        ? {
          plugins: (_host, options) => [{
            name: String(options.prefix),
            hooks: {
              normalize: (bundles) =>
                bundles.map((bundle) => ({
                  ...bundle,
                  book: {
                    title: `${options.prefix}${(bundle.book as Comp).title}`,
                  },
                })),
            },
          }],
        }
        : null,
    ),
  { docs: facets.vocab!.docs },
)).bind(binding()).host

test('repeated selections bind each configured occurrence’s options', async () => {
  await twiceConfigured.graph.apply([{
    entity: { eid: 'b' },
    book: { title: 'Dune' },
  }])
  equal((await twiceConfigured.graph.get(['b']))[0].book, { title: 'baDune' })
})

let facetConfig: Config = {
  plugins: [{ use: 'library', facets: ['vocab'] }],
}
let facetImports: string[] = []
let prefetched: string[] = []
let selectedLoad = loading(facetImports)
selectedLoad.together = (requests) => {
  prefetched = requests.map(([, facet]) => facet)
  return Promise.resolve()
}
let vocabOnly = (await assembly(
  facetConfig,
  ['graph', 'effects', 'web', 'library'],
  selectedLoad,
)).bind(binding()).host
await vocabOnly.graph.apply([{
  entity: { eid: 'b' },
  book: { title: 'Dune' },
}])
let vocabOnlyAnatomy = vocabOnly.anatomy()
test('facet selection excludes hooks, tools and preloads across served roles', async () => {
  equal(prefetched, ['vocab'])
  equal(facetImports, ['vocab'])
  let anatomy = vocabOnlyAnatomy
  let state = (name: string) => {
    let facet = anatomy.facets.find((f) =>
      f.package == 'library' && f.name == name
    )!
    return [facet.selected, facet.attempted, facet.loaded, facet.bound]
  }
  equal(state('vocab'), [true, true, true, true])
  equal(state('graph'), [false, false, false, false])
  equal(state('tools'), [false, false, false, false])
  equal(state('effects'), [false, false, false, false])
  equal(state('service'), [false, false, false, false])
  equal((await vocabOnly.graph.get(['b']))[0].book, { title: 'Dune' })
  equal(vocabOnly.tools.some((t) => t.name == 'book_list'), false)
  await throws(() =>
    vocabOnly.runner.read({
      entity: { eid: 'excluded' },
      call: { to: toolEid('book_list'), args: {} },
    }), 'read-only tool')
  equal(facetImports, ['vocab'])
})

let distinctFacets = (await assembly(
  {
    plugins: [
      { use: 'library', facets: ['vocab'], with: { prefix: 'a' } },
      { use: 'library', facets: ['graph'], with: { prefix: 'b' } },
    ],
  },
  ['graph'],
  (_, name) =>
    Promise.resolve(
      name == 'vocab' ? facets.vocab! : name == 'graph'
        ? {
          plugins: (_host, options) => [{
            name: String(options.prefix),
            hooks: {
              normalize: (bundles) =>
                bundles.map((bundle) => ({
                  ...bundle,
                  book: {
                    title: `${options.prefix}${(bundle.book as Comp).title}`,
                  },
                })),
            },
          }],
        }
        : null,
    ),
)).bind(binding()).host
test('different facet selections retain their own factory options', async () => {
  await distinctFacets.graph.apply([{
    entity: { eid: 'b' },
    book: { title: 'Dune' },
  }])
  equal((await distinctFacets.graph.get(['b']))[0].book, { title: 'bDune' })
})

// One plan can serve independent stores: a lazy factory binds to its own
// options and graph, and importing it supplies evidence only to that host.
let shared = await assembly(
  config,
  ['graph'],
  (_, name) =>
    Promise.resolve(
      name == 'tools'
        ? {
          runs: (_host: unknown, options: Record<string, unknown>) => ({
            book_list: () => [{
              entity: { eid: String(options.reader) },
              book: { title: options.reader },
            }],
          }),
        }
        : facets[name] ?? null,
    ),
)
let imports: string[][] = [[], []]
let readers = ['ada', 'ana'].map((reader, i) =>
  shared.bind({
    ...binding(),
    options: (_plugin, options) => ({ ...options, reader }),
    observed: {
      ...compositionAnatomy([{ name: 'library' }], ['graph'], {}),
      loaded: (plugin, facet, present) => {
        if (present && facet == 'tools') imports[i].push(plugin)
      },
    },
  }).host
)
test('a shared assembly binds lazy tools and their evidence to each host', async () => {
  let call = {
    entity: { eid: 'read' },
    call: { to: toolEid('book_list'), args: {} },
  }
  equal((await readers[0].runner.read(call))[0].book, { title: 'ada' })
  equal(imports, [['library'], []])
  equal((await readers[1].runner.read(call))[0].book, { title: 'ana' })
})

// A host's routes poll the store when it has no feed (@yaks/api), so a feed
// that hears nothing must not stand in for a plugin that offers one.
test('a host carries a feed only when a plugin offers one', async () => {
  let none = (await assembly(config, ['graph'], loading([]))).bind(binding())
  equal(none.host.feed, undefined)
  let heard: Bundle[][] = []
  let offering: Load = (_, name) =>
    Promise.resolve(
      name == 'graph'
        ? {
          ...facets.graph,
          feed: () => (each) => (
            each({ applied: [[{ entity: { eid: 'x' } }]], missed: false }),
              () => {}
          ),
        }
        : facets[name] ?? null,
    )
  let fed = (await assembly(config, ['graph'], offering)).bind(binding())
  fed.host.feed?.(({ applied }) => void heard.push(...applied))
  equal(heard, [[{ entity: { eid: 'x' } }]])
})

test('a link that cannot say what a request is told tells nothing, and is reported', async () => {
  let broke = new Error('the persona could not be read')
  let reported: unknown[] = []
  let telling: Load = (_, name) =>
    Promise.resolve(
      name == 'routes'
        ? {
          handler: () => () => new Response(),
          told: () => (request) => {
            if (request.url.endsWith('/said')) return 'Tend the asks.'
            throw broke
          },
        }
        : facets[name] ?? null,
    )
  let { host } = (await assembly(config, ['graph', 'web'], telling)).bind({
    ...binding(),
    host: { ...binding().host, report: (e) => void reported.push(e) },
  })
  equal(await host.told!(new Request('http://h/said')), 'Tend the asks.')
  equal(await host.told!(new Request('http://h/mcp')), undefined)
  equal(reported, [broke])
})

test('plugins lend senders beside the host’s, one sender per name', async () => {
  let sender = (id: string) => ({ send: () => Promise.resolve({ id }) })
  let lending = (names: string[]): Load => (plugin, name) =>
    Promise.resolve(
      name == 'graph'
        ? { senders: () => ({ [names.shift()!]: sender(plugin) }) }
        : null,
    )
  let lent = binding()
  lent.host.senders = { platform: sender('host') }
  let bound = async (names: string[], plugins = ['resend', 'cloudflare']) =>
    (await assembly({ plugins }, ['graph'], lending(names))).bind(lent).host
  let { senders } = await bound(['resend', 'cloudflare'])
  equal(
    await Promise.all(
      ['platform', 'resend', 'cloudflare'].map((n) =>
        senders![n].send({
          from: 'a',
          to: 'b',
          subject: '',
          text: '',
          html: '',
        })
      ),
    ),
    [{ id: 'host' }, { id: 'resend' }, { id: 'cloudflare' }],
  )
  await throws(
    () => bound(['twice', 'twice']),
    'the sender twice is lent by both resend and cloudflare',
  )
  await throws(
    () => bound(['platform'], ['resend']),
    'the sender platform is lent by both the host and resend',
  )
})

// Safari lacks AsyncDisposableStack, and a host's assembly ships to browsers.
test('the assembly built for a browser names no AsyncDisposableStack', async () => {
  let out = await esbuild.build({
    entryPoints: [new URL('./assembly.ts', import.meta.url).pathname],
    bundle: true,
    write: false,
    format: 'esm',
    platform: 'browser',
    logLevel: 'silent',
    plugins: [{
      name: 'packages',
      setup: (build) =>
        build.onResolve({ filter: /^[^./]/ }, () => ({ external: true })),
    }],
  })
  await esbuild.stop()
  equal(out.outputFiles[0].text.includes('AsyncDisposableStack'), false)
})

test('a host’s own tools are made again as their revision moves, and leave out the generic tier where it says so', async () => {
  let said = 'one'
  let { host } = (await assembly(config, ['graph'], loading([]))).bind({
    ...binding(),
    tools: {
      package: 'host',
      generic: false,
      revision: () => said,
      offer: () => [{ name: `said_${said}`, description: said, run: () => [] }],
    },
  })
  let names = () => host.tools.map((t) => t.name).sort()
  equal(names(), ['book_list', 'said_one'])
  let first = host.runner
  said = 'two'
  equal([names(), host.runner === first], [['book_list', 'said_two'], false])
})

test('tools made over a view read, rank and are lent only what the view gives', async () => {
  let lent: unknown[] = []
  let viewing: Partial<Facets> = {
    vocab: {
      docs: [{
        $defs: {
          book: {
            component: true,
            type: 'object',
            properties: { title: { type: 'string' } },
          },
          book_list: { tool: true, description: 'List', input: {} },
          book_rank: { tool: true, description: 'Rank', input: {} },
        },
      }],
    },
    tools: {
      runs: (host, options) => (lent.push(options.lent), {
        // Each reads what its host lends, not the graph it is called on.
        book_list: () => host.graph.read('.book'),
        book_rank: async () => [...await host.search?.('book') ?? []],
      }),
    },
  }
  let { host } = (await assembly(
    config,
    ['graph'],
    (_, name) => Promise.resolve(viewing[name] ?? null),
  )).bind({
    ...binding(),
    search: (host) => () => host.graph.read('.book'),
    tools: { package: 'host', offer: () => [] },
  })
  await host.graph.apply(['kept', 'hidden'].map((eid) => ({
    entity: { eid },
    book: { title: eid },
  })))
  let seen = (bs: Bundle[]) => bs.filter((b) => b.entity.eid == 'kept')
  let graph: Graph = {
    ...host.graph,
    read: async (q, o) => seen(await host.graph.read(q, o)),
  }
  let ran = async (view: View, name: string) =>
    (await host.over(view).get(name)!.run(
      { entity: { eid: mint() }, call: { name, args: {} } },
      view.graph,
    ) as Bundle[]).map((b) => b.entity.eid)
  let names = (view: View) => host.over(view).list().map((t) => t.name)
  let view = {
    graph,
    search: async () => seen(await host.graph.read('.book')),
    with: { library: { lent: 'over' } },
  }
  equal(
    [await ran(view, 'book_list'), await ran(view, 'book_rank')],
    [['kept'], ['kept']],
  )
  equal(lent, ['over', 'over'])
  // Without a search of its own, a view ranks nothing, the host's included.
  equal(await ran({ graph }, 'book_rank'), [])
  equal(names(view).includes('search'), true)
  equal(names({ graph }).includes('search'), false)
  equal(host.tools.some((t) => t.name == 'search'), true)
})

let bounded = (await assembly(config, ['graph'], (_, name) =>
  Promise.resolve(
    ({
      vocab: {
        docs: [{
          $defs: {
            book: {
              component: true,
              type: 'object',
              properties: {
                title: { type: 'string', validate: true, maxLength: 5 },
              },
            },
          },
        }],
      },
      graph: facets.graph,
    } as Partial<Facets>)[name] ?? null,
  ))).bind(binding()).host
test('a composed graph checks the schema of a value as its plugins leave it', async () => {
  let write = (title: string) =>
    bounded.graph.apply([{ entity: { eid: 'b' }, book: { title } }])
  await write('Dune')
  // Five letters fit until the plugin adds its mark.
  await throws(() => write('Dunes'))
  equal((await bounded.graph.get(['b']))[0].book, { title: 'Dune!' })
})

test('a host serves selected routes without taking graph caller attribution', async () => {
  let loaded: string[] = []
  let together: string[] = []
  let load: Load = (plugin, facet) => {
    loaded.push(`${plugin}/${facet}`)
    return Promise.resolve(
      facet == 'routes' && plugin == 'http'
        ? {
          arrived: () => () => ({ by: 'kernel' }),
          handler: (host) => async (req) => Response.json(await host.who(req)),
        } satisfies Facets['routes']
        : facet == 'graph' && plugin == 'box'
        ? {
          authenticate: () => {
            throw new Error('box identifies local callers')
          },
        }
        : null,
    )
  }
  load.together = (facets) => {
    together.push(...facets.map((f) => f.join('/')))
    return Promise.resolve()
  }
  let { host } = (await assembly(
    {
      plugins: ['http', 'box'],
      facets: { routes: ['http'], ui: [], effects: { except: ['box'] } },
      authenticate: false,
    },
    ['graph', 'web', 'effects'],
    load,
  )).bind(binding())
  for (let imports of [loaded, together]) {
    equal(imports.includes('box/routes'), false)
    equal(imports.includes('http/ui'), false)
    equal(imports.includes('box/effects'), false)
  }
  equal(await (await host.handler!(new Request('http://host/'))).json(), {
    by: 'kernel',
  })
})
