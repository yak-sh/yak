import { assertEquals, assertRejects, assertStringIncludes } from '@std/assert'
import { modelToolEid } from '@yaks/builders/model'
import { mint } from '@yaks/graph'
import { identityEid } from '@yaks/graph/identity'
import { test } from '@yaks/testing'
import { client, connector, kernel, signIn, txt, vocabFile } from './probe.ts'

let k = await kernel()
let owner = await signIn(k)
let agent = connector(k, owner.cookie)
let page = { path: 'index.html', content: '<h1>Notes</h1>' }
let word = { title: txt }
let seed = (...bundles: Record<string, unknown>[]) => ({
  path: 'seed.json',
  content: JSON.stringify(
    bundles.map((b, i) => ({ entity: { eid: `$sample${i}` }, ...b })),
  ),
})

let journal = { app: 'journal' }
await agent.tool('app_new', { slug: journal.app, title: 'Journal' })
await agent.tool('app_files', {
  ...journal,
  files: [
    page,
    {
      path: 'vocab.json',
      content: vocabFile({ journal_note: word, journal_tag: word }),
    },
    seed({ journal_note: { title: 'First note' } }, {
      journal_note: { title: 'Tagged note' },
      journal_tag: { title: 'First tag' },
    }, {
      builder: {
        query: '$tag .journal_tag, journal_tag.title=$title',
        to: modelToolEid(),
        immediate: true,
      },
    }),
  ],
})
let tags = { app: 'tags' }
await agent.tool('app_new', { slug: tags.app, title: 'Tags' })
await agent.tool('app_files', {
  ...tags,
  files: [page, {
    path: 'vocab.json',
    content: vocabFile({ journal_tag: word }),
  }],
})
await agent.tool('app_deploy', tags)

// A seed row wearing a word another app homes is that app's kind of row, and
// the seed leaves it whole (T-7587).
test('a first deploy seeds its own word and leaves a row wearing a borrowed one', async () => {
  let said = await agent.tool('app_deploy', journal)
  let space = (await k.dir.own(owner.person))!
  let host = `${space.slug}.${k.host}`
  let notes = await client(k, host, journal.app, owner.cookie).get(
    '.journal_note',
  )
  let labels = await client(k, host, tags.app, owner.cookie).get('.journal_tag')
  assertEquals(notes.map((row) => row.journal_note), [{ title: 'First note' }])
  assertEquals(labels, [])
  assertStringIncludes(said, 'seeded 1 entity from seed.json')
  assertStringIncludes(
    said,
    'seed left 1 entity to tags, whose journal_tag they wear',
  )
  assertStringIncludes(
    said,
    'seed left out 1 entity that reads journal_tag, which tags keeps',
  )
})

let cards = { app: 'cards' }
await agent.tool('app_new', { slug: cards.app, title: 'Cards' })
await agent.tool('app_files', {
  ...cards,
  files: [
    page,
    { path: 'vocab.json', content: vocabFile({ card_note: word }) },
    seed({ card_photo: { title: 'First photo' } }),
  ],
})

test('a first deploy names the draft vocabulary when a seed word is unknown', async () => {
  await assertRejects(
    () => agent.tool('app_deploy', cards),
    Error,
    "seed.json[0] was refused: unknown component: card_photo — missing from the draft's vocab.json",
  )
})

let providerOwner = await signIn(k)
let providerAgent = connector(k, providerOwner.cookie)
let missingProvider = { app: 'missing-provider' }
await providerAgent.tool('app_new', {
  slug: missingProvider.app,
  title: 'Missing Provider',
})
await providerAgent.tool('app_files', {
  ...missingProvider,
  files: [
    page,
    seed({ doc: { title: 'First row' } }, {
      using: { provider: 'not-a-provider' },
    }),
  ],
})

test('a seed refusal lists the providers it can name and how to add one', async () => {
  let refusal = await assertRejects(
    () => providerAgent.tool('app_deploy', missingProvider),
    Error,
  )
  assertStringIncludes(
    refusal.message,
    'seed.json[1] was refused: using.provider',
  )
  for (let name of ['openai', 'workers-ai']) {
    assertStringIncludes(
      refusal.message,
      `"${name}" (${identityEid('provider', [name])})`,
    )
  }
  assertStringIncludes(refusal.message, 'integration_list')
  assertStringIncludes(refusal.message, 'connection_need')
})

// A later release whose seed moved brings the rows it seeded up to date,
// except where a person changed them since (T-6780).
let shelf = { app: 'shelf' }
let [kept, edited, added] = [mint(), mint(), mint()]
let shelved = (rows: [string, string][]) => ({
  path: 'seed.json',
  content: JSON.stringify(
    rows.map(([eid, title]) => ({ entity: { eid }, shelf_book: { title } })),
  ),
})
await agent.tool('app_new', { slug: shelf.app, title: 'Shelf' })
await agent.tool('app_files', {
  ...shelf,
  files: [
    page,
    { path: 'vocab.json', content: vocabFile({ shelf_book: word }) },
    shelved([[kept, 'Old'], [edited, 'Old']]),
  ],
})
await agent.tool('app_deploy', shelf)
let shelfSpace = (await k.dir.own(owner.person))!
let books = client(k, `${shelfSpace.slug}.${k.host}`, shelf.app, owner.cookie)
await books.applied([{
  entity: { eid: edited },
  shelf_book: { title: 'Mine' },
}])
await agent.tool('app_files', {
  ...shelf,
  files: [shelved([[kept, 'New'], [edited, 'New'], [added, 'Added']])],
})
let reshelved = await agent.tool('app_deploy', shelf)

test('a moved seed brings unchanged rows up to date and leaves a person’s edit', async () => {
  let titles = Object.fromEntries(
    (await books.get('.shelf_book')).map((row) => [
      row.entity.eid,
      (row.shelf_book as { title: string }).title,
    ]),
  )
  assertEquals(titles, { [kept]: 'New', [edited]: 'Mine', [added]: 'Added' })
  assertStringIncludes(
    reshelved,
    'seed brought seed.json[0], seed.json[2] up to date',
  )
  assertStringIncludes(
    reshelved,
    `seed left seed.json[1] (${edited}) as a person changed it: shelf_book.title`,
  )
})

let choices = { app: 'choices' }
let [offered, overridden] = [mint(), mint()]
let initial = {
  provider: 'workers-ai',
  model: '@cf/deepseek-ai/deepseek-v4.1-flash-1017',
}
let latest = { provider: 'openai', model: 'gpt-image' }
let chosen = { provider: 'vertex-ai', model: 'gemini-3.8-flash' }
let choice = (using: typeof initial) => ({
  using,
  builder: {
    query: `$book .doc, doc.title=${using.provider}`,
    to: modelToolEid(),
  },
  staged: {},
})
let choosing = (using: typeof initial) => ({
  path: 'seed.json',
  content: JSON.stringify([offered, overridden].map((eid) => ({
    entity: { eid },
    ...choice(using),
  }))),
})
await agent.tool('app_new', { slug: choices.app, title: 'Choices' })
await agent.tool('app_files', {
  ...choices,
  files: [page, choosing(initial)],
})
await agent.tool('app_deploy', choices)
let models = client(
  k,
  `${shelfSpace.slug}.${k.host}`,
  choices.app,
  owner.cookie,
)
await models.applied([{ entity: { eid: overridden }, ...choice(chosen) }])
await agent.tool('app_files', { ...choices, files: [choosing(latest)] })
let reselected = await agent.tool('app_deploy', choices)

test('a moved seed updates references by name and leaves a person’s selections', async () => {
  let using = Object.fromEntries(
    (await models.get('.using')).map((row) => [row.entity.eid, row.using]),
  )
  let address = (using: typeof initial) => ({
    provider: identityEid('provider', [using.provider]),
    model: identityEid('model', [using.model]),
  })
  assertEquals(using, {
    [offered]: address(latest),
    [overridden]: address(chosen),
  })
  assertStringIncludes(reselected, 'seed brought seed.json[0] up to date')
  assertStringIncludes(
    reselected,
    `seed left seed.json[1] (${overridden}) as a person changed it:`,
  )
})

test('a release carries a query the store reformatted and preserves an edited one', async () => {
  let queries = Object.fromEntries(
    (await models.get('.builder')).map((row) => [
      row.entity.eid,
      (row.builder as { query: string }).query,
    ]),
  )
  assertStringIncludes(queries[offered], 'doc.title=' + latest.provider)
  assertStringIncludes(queries[overridden], 'doc.title=' + chosen.provider)
})
