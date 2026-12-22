import { assertEquals } from '@std/assert'
import { graph, type Row, type Storage } from '@yaks/graph'
import { batch } from '@yaks/query'
import { loadVocab } from '@yaks/vocab'
import { graphTests } from './testing.ts'

let vocab = loadVocab({
  $defs: {
    name: {
      component: true,
      type: 'object',
      properties: { text: { type: 'string' } },
    },
    note: {
      component: true,
      type: 'object',
      properties: {
        by: { type: 'string', ref: 'entity' },
        text: { type: 'string' },
      },
    },
    pref: {
      component: true,
      type: 'object',
      properties: { value: { type: 'string' } },
    },
    link: {
      component: true,
      type: 'object',
      properties: { to: { type: 'string', ref: 'entity' } },
    },
  },
})
let visibility = {
  entity: '!note | .note.by=alice',
  components: { pref: '.entity.eid=alice' },
}
let fixture = async (storage: Storage) => {
  await storage.tx((tx) =>
    tx.patch([
      {
        entity: { eid: 'alice' },
        name: { text: 'Alice' },
        pref: { value: 'blue' },
      },
      {
        entity: { eid: 'bob' },
        name: { text: 'Bob' },
        pref: { value: 'secret' },
      },
      { entity: { eid: 'a' }, note: { by: 'alice', text: 'mine' } },
      { entity: { eid: 'b' }, note: { by: 'bob', text: 'hidden' } },
      { entity: { eid: 'public' }, link: { to: 'bob' } },
      { entity: { eid: 'private-link' }, link: { to: 'b' } },
      { entity: { eid: 'gone' }, name: { text: 'Gone' } },
      { entity: { eid: 'to-gone' }, link: { to: 'gone' } },
    ])
  )
  await storage.tx((tx) => tx.remove([{ eid: 'gone' }]))
  return graph({
    storage,
    vocab,
    plugins: [{ name: 'visibility', scope: () => visibility }],
  })
}
let ids = async (rows: Row[] | Promise<Row[]>) =>
  (await rows).map((r) => r.eid).sort()
let reads = [
  ['entity selection', '.note', ['a']],
  ['private component presence', '.pref', ['alice']],
  ['private component absence', '.name !pref', ['bob']],
  ['private value predicate', '.name .pref.value=secret', []],
  ['private value dereference', '.link .link.to.pref.value=secret', []],
  ['hidden target backlinks', '.refs=b', []],
  ['private child association', '.name .notes>=1', ['alice']],
  ['hidden target walk', '.link.to<-private-link', []],
] as const
// Each bundle's answer: a join holds only through what the reader sees.
let batches = [
  ['a hidden target', '$n .note; .link.to=$n', [[], []]],
  ['a visible author', '$p .name; .note.by=$p', [['alice'], ['a']]],
  ['two references to it', '.link.to=$x; .link.to=$x', [
    ['public'],
    ['public'],
  ]],
  ['a private value', '.pref.value=$v; .pref.value=$v', [
    ['alice'],
    ['alice'],
  ]],
  [
    'a third, hidden bundle',
    '$p .name; .note.by=$p .note.text=$t; .note.text=$t',
    [
      ['alice'],
      ['a'],
      ['a'],
    ],
  ],
] as const
let aggregates = [
  ['entity count', '.note .count', [{ value: '', n: 1 }]],
  ['private value distinct', '.pref .distinct=pref.value', [{ value: 'blue' }]],
  ['private value tally', '.pref .tally=pref.value', [{ value: 'blue', n: 1 }]],
] as const

await graphTests(async ({ store, test }) => {
  let g = await fixture(await store(vocab, { number: false }))
  for (let [name, query, expected] of reads) {
    test(`visibility scopes ${name}`, async () =>
      assertEquals(await ids(g.rows(query)), [...expected]))
  }
  for (let [name, line, expected] of batches) {
    test(`visibility scopes a batch joined through ${name}`, async () => {
      for (let [i, query] of batch(line).entries()) {
        assertEquals(await ids(g.rows(query)), [...expected[i]], line)
        assertEquals(
          (await g.read(query)).map((b) => b.entity.eid).sort(),
          [...expected[i]],
        )
      }
    })
  }
  for (let [name, query, expected] of aggregates) {
    test(`visibility scopes ${name}`, async () =>
      assertEquals<unknown>(await g.rows(query), expected))
  }
  test('visibility preserves public aspects in direct lookup', async () => {
    let [person] = await g.get(['bob'])
    assertEquals(person.name, { text: 'Bob' })
    assertEquals(person.pref, undefined)
  })
  test('visibility hides direct lookup of private entities', async () =>
    assertEquals(await g.get(['b']), []))
  test('native reads preserve relational visibility', async () =>
    assertEquals(await ids(g.rows('.note', { native: true })), ['a']))
  test('visibility hides reference values naming private entities', async () => {
    assertEquals(await g.rows('.entity.eid=private-link .fields=link.to'), [{
      eid: 'private-link',
      'link.to': null,
    }])
    let [fromRead] = await g.read('.entity.eid=private-link & *')
    let [fromGet] = await g.get(['private-link'])
    for (let row of [fromRead, fromGet]) {
      assertEquals((row.link as { to?: string }).to ?? null, null)
    }
  })
  test('visibility hides projected private aspects', async () => {
    assertEquals(await g.rows('.name .fields=pref.value .order=name.text'), [
      { eid: 'alice', 'pref.value': 'blue' },
      { eid: 'bob', 'pref.value': null },
    ])
    let [bob] = await g.read('.entity.eid=bob & *')
    assertEquals(bob.pref, undefined)
  })
  // The visibility of a deleted entity depends on its history. None of these
  // fixtures keep history, so the entity, backlinks and references are hidden.
  test('visibility sees no deleted entity it keeps no history of', async () => {
    assertEquals(await g.get(['gone']), [])
    assertEquals(await g.rows('.entity.eid=to-gone .fields=link.to'), [{
      eid: 'to-gone',
      'link.to': null,
    }])
    assertEquals(await ids(g.rows('.link.to=gone')), [])
    assertEquals(await ids(g.rows('.entity.eid=gone')), [])
    assertEquals(await ids(g.rows('.entity.eid=gone', { graves: true })), [])
  })

  // Warm the shared query and projection machinery outside individual budgets.
  for (let [, q] of reads) await g.read(q)
  for (let [, q] of aggregates) await g.rows(q)
  await g.get(['bob', 'b'])
  await g.rows('.name .fields=pref.value .order=name.text')
  await g.rows('.entity.eid=private-link .fields=link.to')
})
