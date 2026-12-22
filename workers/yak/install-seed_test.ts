import { test } from '@yaks/testing'
import { assertEquals, assertStringIncludes } from '@std/assert'
import { identityEid } from '@yaks/graph/identity'
import { modelToolEid } from '@yaks/builders/model'
import {
  connector,
  kernel,
  reviewed,
  signIn,
  txt,
  unique,
  vocabFile,
} from './probe.ts'

let k = await kernel()
let publisher = connector(k, (await signIn(k)).cookie)
let name = unique('seeded-notes')
let fixed = crypto.randomUUID()
let sample = { title: 'Sample notebook' }
let fixedSample = { title: 'Fixed sample' }
await publisher.tool('app_new', { slug: 'notes', title: 'Notes' })
await publisher.tool('app_files', {
  app: 'notes',
  files: [
    { path: 'index.html', content: '<h1>Notes</h1>' },
    {
      path: 'vocab.json',
      content: vocabFile({ notebook: { title: txt } }),
    },
    {
      path: 'seed.json',
      content: JSON.stringify([{
        entity: { eid: '$sample' },
        doc: sample,
        notebook: sample,
      }, {
        entity: { eid: fixed },
        doc: fixedSample,
        notebook: fixedSample,
      }]),
    },
  ],
})
await publisher.tool('app_deploy', { app: 'notes' })
await publisher.tool('app_publish', { app: 'notes', name })
let notebooks = (as: typeof publisher, app: string) =>
  as.tool('graph_query', { app, q: '.notebook ?doc' }).then(JSON.parse)
let source = await notebooks(publisher, 'notes')
let beside = await publisher.tool('app_install', { name, as: 'beside' })
let sourceAfter = await notebooks(publisher, 'notes')
// A doc-only query does not follow uses: it checks for halves in the copy.
let halves = await publisher.tool('graph_query', {
  app: 'beside',
  q: '.doc.title="Sample notebook","Fixed sample"',
}).then(JSON.parse)
await reviewed(k, name)
let person = await signIn(k)
let installer = connector(k, person.cookie)
await installer.tool('app_install', { name })
let rows = (app = 'notes') => notebooks(installer, app)
let crossSpace = await rows()
let first =
  crossSpace.find((r: { entity: { eid: string } }) => r.entity.eid != fixed)
    .entity.eid
await installer.tool('graph_apply', {
  app: 'notes',
  entities: [
    { entity: { eid: first }, notebook: { title: 'My notebook' } },
    { entity: { eid: fixed }, notebook: { title: 'My fixed notebook' } },
  ],
})
await installer.tool('app_deploy', { app: 'notes' })
let before = await rows()
// A second copy in the same space reads and writes the first's notebooks
// (One word, one home), and its seed writes none of them.
let second = await installer.tool('app_install', { name, as: 'second' })
let home = await rows()
let seeded = await rows('second')
await installer.tool('graph_apply', {
  app: 'second',
  entities: [{
    entity: { eid: first },
    notebook: { title: 'Edited through second copy' },
  }],
})
await installer.tool('app_deploy', { app: 'second' })
let after = await rows()
let again = await rows('second')
// A seed whose text is embedded is checked by the write that makes its
// component's table, beside the embedding queue's triggers.
await publisher.tool('app_new', { slug: 'diary', title: 'Diary' })
await publisher.tool('app_files', {
  app: 'diary',
  files: [
    { path: 'index.html', content: '<h1>Diary</h1>' },
    {
      path: 'vocab.json',
      content: vocabFile({ plot: { text: { ...txt, search: true } } }),
    },
    {
      path: 'seed.json',
      content: JSON.stringify([{
        entity: { eid: '$a' },
        plot: { text: 'bed' },
      }]),
    },
  ],
})
let diary = await publisher.tool('app_deploy', { app: 'diary' })
  .catch((e: Error) => e.message)
// A fresh store holds no provider row until a model turn or a release's
// start-up work plants one, and a seed names its model's provider by name.
let using = { provider: 'workers-ai', model: '@cf/zai-org/glm-5.3-flash' }
let tales = unique('seeded-tales')
await publisher.tool('app_new', { slug: 'tales', title: 'Tales' })
await publisher.tool('app_files', {
  app: 'tales',
  files: [
    { path: 'index.html', content: '<h1>Tales</h1>' },
    { path: 'vocab.json', content: vocabFile({ tale: { body: txt } }) },
    {
      path: 'seed.json',
      content: JSON.stringify([{
        entity: { eid: '$retell' },
        content: { body: 'Retell $body.' },
        using,
        builder: { query: '$tale .tale, tale.body=$body', to: modelToolEid() },
        staged: {},
      }]),
    },
  ],
})
let told = await publisher.tool('app_deploy', { app: 'tales' })
  .catch((e: Error) => e.message)
await publisher.tool('app_publish', { app: 'tales', name: tales })
await reviewed(k, tales)
await installer.tool('app_install', { name: tales })
let builders = (as: typeof publisher) =>
  as.tool('graph_query', { app: 'tales', q: '.builder&.using' })
    .then(JSON.parse)
let usings = [await builders(publisher), await builders(installer)]
await k.stop()

let titles = (rows: { notebook: { title: string } }[]) =>
  rows.map((r) => r.notebook.title).sort()

test('installing beside the source leaves mixed seed rows whole in the source', () => {
  assertStringIncludes(beside, 'uses: notebook from notes')
  assertEquals(sourceAfter, source)
  assertEquals(halves, [])
})

test('an install in another space seeds both components of each row', () => {
  assertEquals(
    crossSpace.map((
      { doc, notebook }: { doc: unknown; notebook: unknown },
    ) => ({
      doc,
      notebook,
    })),
    [sample, fixedSample].map((row) => ({ doc: row, notebook: row })),
  )
})

test('a second install seeds nothing into the app whose words it uses', () => {
  assertStringIncludes(second, 'seed left 2 entities to notes')
  assertEquals(second.includes('\nseeded '), false)
  assertEquals(home, before)
  assertEquals(titles(seeded), ['My fixed notebook', 'My notebook'])
})

test('shared rows are writable through either copy and a redeploy seeds none', () => {
  assertEquals(after, again)
  assertEquals(titles(after), [
    'Edited through second copy',
    'My fixed notebook',
  ])
})

test('a seed of embedded text deploys', () => {
  assertStringIncludes(diary, 'deployed')
})

test('a seed naming its model and provider by name deploys and installs', () => {
  assertStringIncludes(told, 'seeded 1 entity')
  for (let rows of usings) {
    assertEquals(rows.map((r: { using: unknown }) => r.using), [{
      provider: identityEid('provider', [using.provider]),
      model: identityEid('model', [using.model]),
    }])
  }
})
