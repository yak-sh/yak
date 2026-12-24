import { graphTests } from './testing.ts'
// Trash snapshots retain the read policy of their original components.
import { equal } from '@yaks/testing'
import { graph } from './graph.ts'
import type { Bundle } from './bundle.ts'
import { readTrash } from './trash-read.ts'
import { loadVocab } from '@yaks/vocab'
import { absent, and, eq, or } from '@yaks/query/core'
import { assertRejects } from '@std/assert'
import { Refused } from './errors.ts'

let vocab = loadVocab({
  $defs: {
    note: {
      component: true,
      properties: {
        by: { type: 'string', ref: 'entity', death: 'keep' },
        body: { type: 'string' },
        source: { type: 'string', ref: 'entity', death: 'keep' },
      },
    },
    private: { component: true },
  },
})
let row = (eid: string, by: string): Bundle => ({
  entity: { eid, archetype: 'stored-shape' },
  note: { by, body: eid },
  private: {},
})
await graphTests(async ({ test, store }) => {
  let saved = [row('mine', 'alice'), row('theirs', 'bob')]
  let base = await store(vocab)
  let g = graph({
    vocab,
    storage: {
      ...base,
      trash: (ids?: string[]) =>
        ids?.length === 0 ? [] : [{
          id: 'deletion',
          at: '2026-11-18T00:00:00.000Z',
          bundles: saved,
        }],
    },
    plugins: [{
      name: 'visibility',
      scope: () => ({
        entity: and(eq('note.by', 'alice')),
        components: { private: and(eq('entity.eid', 'alice')) },
      }),
    }],
  })

  test('trash reads hide foreign snapshots and restricted components', async () => {
    let [entry] = await readTrash(g)
    equal(entry.id, 'deletion')
    equal(entry.bundles, [{
      entity: { eid: 'mine' },
      note: { by: 'alice', body: 'mine' },
    }])
    equal(saved[0].private, {})
    equal(saved[0].entity.archetype, 'stored-shape')
  })

  // A partial copy leaves out what the scope asks about.
  let standing = await store(vocab)
  await standing.tx((tx) =>
    tx.patch([row('open', 'alice'), row('shut', 'bob')])
  )
  let partial = graph({
    vocab,
    storage: {
      ...standing,
      trash: () => [{
        id: 'clear',
        at: '2026-11-18T00:00:00.000Z',
        bundles: ['open', 'shut', 'erased'].map((eid) => ({
          entity: { eid },
          $partial: true,
          private: {},
        })),
      }],
    },
    plugins: [{
      name: 'not-bobs',
      scope: () => ({
        entity: and(or(absent('note.by'), eq('note.by', 'alice'))),
      }),
    }],
  })
  test('a partial copy is judged by the row that stands, and hidden without one', async () => {
    let [entry] = await readTrash(partial)
    equal(entry.bundles, [{
      entity: { eid: 'open' },
      $partial: true,
      private: {},
    }])
  })

  test('an explicit empty trash selection reads nothing', async () => {
    equal(await readTrash(g, []), [])
  })

  let linkedStore = await store(vocab)
  await linkedStore.tx((tx) => tx.patch([row('source', 'bob')]))
  let linked = graph({
    vocab,
    storage: {
      ...linkedStore,
      trash: () => [{
        id: 'linked-deletion',
        at: '2026-11-18T00:00:00.000Z',
        bundles: [{ entity: { eid: 'linked' }, note: { source: 'source' } }],
      }],
    },
    plugins: [{
      name: 'source-visibility',
      scope: () => ({
        entity: and(
          or(absent('note.source'), eq('note.source.note.by', 'alice')),
        ),
      }),
    }],
  })

  test('trash reference scopes consult the live source ownership', async () => {
    equal(await readTrash(linked), [])
  })

  let noTrash = graph({
    vocab,
    storage: { ...await store(vocab), trash: undefined },
  })
  test('a graph without trash refuses a trash read', async () => {
    await assertRejects(() => readTrash(noTrash), Refused, 'keeps no trash')
  })

  let crowded = Array.from({ length: 21 }, (_, i) => ({
    id: `deletion-${i}`,
    at: '2026-11-18T00:00:00.000Z',
    bundles: [row(`note-${i}`, i == 20 ? 'alice' : 'bob')],
  }))
  let crowdedGraph = graph({
    vocab,
    storage: {
      ...await store(vocab),
      trash: (_ids, page = {}) => {
        let start = page.after
          ? crowded.findIndex((x) => x.id == page.after) + 1
          : 0
        return crowded.slice(start, start + (page.limit ?? 20))
      },
    },
    plugins: [{
      name: 'crowded-visibility',
      scope: () => ({ entity: and(eq('note.by', 'alice')) }),
    }],
  })

  test('hidden trash pages do not conceal older visible deletions', async () => {
    let entries = await readTrash(crowdedGraph)
    equal(entries.map((x) => x.id), ['deletion-20'])
  })
})
