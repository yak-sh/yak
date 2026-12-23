// A store's builders keep their provenance once a release brings them, on any
// host that runs yak/app's effects.
import { assert, assertEquals } from '@std/assert'
import { type Comp, type Graph, graph } from '@yaks/graph'
import type { Host } from '@yaks/host'
import { loadVocab, metaDoc } from '@yaks/vocab'
import { ram } from '@yaks/ram'
import { current, preserve, supply } from '@yaks/builders'
import { SHELL, shellTool } from '@yaks/builders/shell'
import { SANDBOX_IMAGE } from './config.ts'
import { keys } from '@yaks/key'
import { edges } from '@yaks/edge'
import { toolEid, toolRow } from '@yaks/tools'
import { equal, test } from '@yaks/testing'
import { workshop } from '../builders/testing.ts'
import { modelTool } from '@yaks/builders/model'
import { effects, metadataBackfill } from './app-effects.ts'
import { kernelDoc } from './app-vocab.ts'
import { effects as pool } from '@yaks/effects'
import { effectDoc } from '@yaks/effects/vocab'
import { addressOf, memoryBlobs } from '@yaks/blob'
import { faults } from '@yaks/api'
import { bare } from './lent.ts'

// The host's own graph, as a host that lends the store none writes through.
let install = async (g: Graph) => {
  let handler = effects({ graph: g } as Host, { store: bare('recipes', {}) })
    .builder_install
  await handler(
    { entity: { eid: 'startup' }, name: 'builder_install', kind: 'created' },
    g,
    (bundles) => g.apply(bundles, { trusted: true }),
  )
}

test('builders install succeeds in stores without builder vocabulary', async () => {
  let vocab = loadVocab([metaDoc])
  let g = graph({ storage: ram(vocab), vocab })
  assertEquals(vocab.comp('builder'), undefined)
  await install(g)
  assertEquals(await g.read('.entity'), [])
})

test('builders install preserves legacy provenance in a store declaring builders', async () => {
  let vocab = workshop()
  let g = graph({
    storage: ram(vocab),
    vocab,
    plugins: [keys(vocab), edges(vocab)],
  })
  await g.apply([toolRow(modelTool()), {
    entity: { eid: 'source' },
    doc: { title: 'Source', body: 'Before' },
  }, {
    entity: { eid: 'artifact' },
    artifact: { address: 'existing', media_type: 'audio/wav', size: 4 },
  }, {
    entity: { eid: 'builder' },
    staged: {},
    content: { body: 'Build $source' },
    builder: {
      query: '$source .doc.title=Source',
      to: toolEid('builder_model'),
    },
  }])
  let output = await supply(g, vocab, {
    builder: 'builder',
    for: 'source',
    slot: 'main',
    artifact: 'artifact',
  }, null)
  let [out] = await g.get([output])
  let build = String((out.built as Comp).build)
  await g.apply([{
    entity: { eid: build },
    build: { key: 'legacy', inputs: null, definition: null },
  }, {
    entity: { eid: output },
    built: { key: 'legacy', definition: null },
  }, {
    entity: { eid: 'builder' },
    builder: { definition: null },
  }], { trusted: true })
  let before = await g.get([output, 'builder'])
  let calls = await g.read('.call&*')
  await install(g)
  let [run, builder] = await g.get([build, 'builder'])
  assertEquals((run.build as Comp).key, 'legacy')
  assert(typeof (run.build as Comp).inputs == 'string')
  assert(typeof (builder.builder as Comp).definition == 'string')
  assertEquals(builder.staged, before[1].staged)
  assertEquals(await g.get([output]), [before[0]])
  assertEquals(
    current(run.build as Comp, before[0].built as Comp, !!before[0].chosen),
    true,
  )
  assertEquals(await g.read('.call&*'), calls)
  let after = await g.get([build, 'builder', output])
  await install(g)
  assertEquals(await g.get([build, 'builder', output]), after)
})

test('builders install fingerprints a shell job with the image its store runs', async () => {
  let vocab = workshop()
  let g = graph({
    storage: ram(vocab),
    vocab,
    plugins: [keys(vocab), edges(vocab)],
  })
  let tool = shellTool(() => Promise.reject(new Error('nothing runs')))
  await g.apply([toolRow({ ...tool, name: SHELL }), {
    entity: { eid: 'builder' },
    builder: { query: '$s .doc.title=Source', to: toolEid(SHELL) },
    shell_job: { command: 'make' },
  }])
  await install(g)
  let [builder] = await g.get(['builder'])
  assert(typeof (builder.builder as Comp).definition == 'string')
  let left = (image?: string) =>
    g.storage.tx((tx) => preserve(tx, builder, vocab, image))
  assertEquals(await left(SANDBOX_IMAGE), [])
  assertEquals((await left()).length, 1)
})

// A row written before the scan existed. Replaying backfill after the scan
// should see the completed empty component and skip it. A row naming bytes
// the store lacks settles too, and is reported.
test('backfill scans existing upload bytes through the durable effect pool', async () => {
  let vocab = loadVocab([metaDoc, kernelDoc, effectDoc])
  let storage = ram(vocab)
  let before = graph({ storage, vocab })
  let data = new TextEncoder().encode('A file with no embedded tags')
  let eid = await addressOf(data)
  let gone = await addressOf(new TextEncoder().encode('A missing file'))
  await before.apply([
    { entity: { eid }, blob: { bytes: data.length } },
    { entity: { eid: gone }, blob: { bytes: 14 } },
  ])
  let blobs = memoryBlobs()
  await blobs.put(eid, data)
  let fx = pool(vocab, {
    singleOwner: true,
    defer: true,
    write: (rows) => g.apply(rows, { trusted: true }),
  })
  let g = graph({ storage, vocab, plugins: [fx] })
  let { metadata_extract } = effects({ graph: g, artifacts: blobs } as Host, {
    store: bare('archive', {}),
  })
  fx.handle({ metadata_extract })
  let missing = await g.read(metadataBackfill.find)
  equal(missing.map((row) => row.entity.eid).sort(), [eid, gone].sort())
  await g.apply(missing.flatMap(metadataBackfill.move), { trusted: true })
  let reported: string[] = []
  let quiet = faults((err) => reported.push((err as Error).message))
  await fx.work(g).finally(quiet)
  equal((await g.get([eid, gone], ['metadata'])).map((row) => row.metadata), [
    {},
    {},
  ])
  equal(reported, [`missing blob ${gone}`])
  equal(await g.read(metadataBackfill.find), [])
  await fx.stop()
})
