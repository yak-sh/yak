import { test } from '@yaks/testing'
import { assertEquals } from '@std/assert'
import type { Bundle, Tx } from '@yaks/graph'
import { human } from './id.ts'
import { loadVocab, type VocabDoc } from '@yaks/vocab'
import { ids } from './ids.ts'
import { idDoc } from './vocab.ts'

let doc: VocabDoc = {
  $defs: {
    entity: { component: true, type: 'object', wire: false },
    doc: { component: true, type: 'object', kind: true },
    task: { component: true, type: 'object', kind: true, prefix: 'T' },
    memory: { component: true, type: 'object', kind: true, prefix: 'M' },
  },
}
let vocab = loadVocab([doc, idDoc])

// The store, as far as addressing is concerned: the entities numbered so far.
let rows: Bundle[] = [
  { entity: { eid: 'a', num: 7, prefix: 'T' }, task: {}, doc: {} },
  { entity: { eid: 'b', num: 9, prefix: 'M' }, memory: {} },
  // A number stored without a letter, as a mirror told one holds it.
  { entity: { eid: 'bare', num: 11 } },
  // T-20 and M-20 are two entities, and T-21 shares its number with the
  // unlettered row.
  { entity: { eid: 't20', num: 20, prefix: 'T' }, task: {} },
  { entity: { eid: 'm20', num: 20, prefix: 'M' }, memory: {} },
  { entity: { eid: 't21', num: 21, prefix: 'T' }, task: {} },
  { entity: { eid: 'old21', num: 21 }, memory: {} },
  // Not numbered yet: known by their short handles. The two uuids share their
  // first ten hex characters; the last eid is content-addressed, no dashes.
  { entity: { eid: '47e9678b-df12-4000-8000-000000000001' }, task: {} },
  { entity: { eid: '47e9678b-df99-4000-8000-000000000002' }, memory: {} },
  { entity: { eid: 'c0ffee0123456789' }, doc: {} },
  // Deleted: one alone with its handle, one sharing it with a live task.
  { entity: { eid: '0810bfec-8d00-4000-8000-000000000003' }, tombstone: true },
  { entity: { eid: '47e9678b-df12-4000-8000-000000000004' }, tombstone: true },
]
let asked: string[] = []
let tx = {
  read: (q: string, _opts?: unknown, comps?: string[]) => {
    asked.push(String(q))
    // As a store refuses a read of an entity holding more than one read may.
    if (!comps || comps.includes('doc')) throw new Error('read whole')
    let range = String(q).match(/^\.entity\.eid=(.+)\.\.(.+)$/)
    if (range) {
      let [, lo, hi] = range
      return rows.filter((r) => r.entity.eid >= lo && r.entity.eid <= hi)
    }
    let want = String(q).slice('.entity.num='.length).split(',').map(Number)
    return rows.filter((r) => want.includes(Number(r.entity.num)))
  },
} as unknown as Tx

let at = async (...said: string[]) =>
  Object.fromEntries(await ids(vocab).address!(tx, said))

test('a human id is the entity wearing that number', async () => {
  assertEquals(await at('T-7'), { 'T-7': 'a' })
  assertEquals(await at('M-9'), { 'M-9': 'b' })
})

test('an id names only the letter it was printed with; a bare number, its holder', async () => {
  assertEquals(await at('7', 't-7', 'D-7', 'M-7'), {
    '7': 'a',
    't-7': 'a',
    'D-7': null,
    'M-7': null,
  })
  assertEquals(await at('11', 'E-11'), { '11': 'bare', 'E-11': null })
  assertEquals(human(vocab)(rows[2]), '#bare')
  assertEquals(await at('T-12', '12'), { 'T-12': null, '12': null })
})

test('a lettered id names the entity holding its pair', async () => {
  assertEquals(await at('T-20', 'm-20', 'V-20'), {
    'T-20': 't20',
    'm-20': 'm20',
    'V-20': null,
  })
  assertEquals(human(vocab)(rows[3]), 'T-20')
})

test('a row stored without a letter answers under none', async () => {
  assertEquals(await at('T-21', 'M-21', '21'), {
    'T-21': 't21',
    'M-21': null,
    '21': ['t21', 'old21'],
  })
})

test('a bare number several entities hold names them all', async () => {
  assertEquals(await at('20'), { '20': ['t20', 'm20'] })
})

test("an eid and a name are not this plugin's to answer", async () => {
  asked = []
  assertEquals(await at('a', 'some-name'), {})
  assertEquals(asked, [])
})

test('a human id nobody wears names nothing, and says so', async () => {
  assertEquals(await at('T-404', '404'), { 'T-404': null, '404': null })
})

test('every id on the line costs one read', async () => {
  asked = []
  assertEquals(await at('T-7', 'M-9', '7'), {
    'T-7': 'a',
    'M-9': 'b',
    '7': 'a',
  })
  assertEquals(asked, ['.entity.num=7,9'])
})

test('a short handle is the entity whose eid starts that way', async () => {
  let task = '47e9678b-df12-4000-8000-000000000001'
  assertEquals(await at('#47e9678bdf1'), { '#47e9678bdf1': task })
  assertEquals(await at('#47E9678BDF1'), { '#47E9678BDF1': task })
  assertEquals(await at('#c0ffee01'), { '#c0ffee01': 'c0ffee0123456789' })
})

test('a whole uuid after the # is the entity with that eid', async () => {
  let eid = '47e9678b-df12-4000-8000-000000000001'
  let said = `#${eid.toUpperCase()}`
  assertEquals(await at(said), { [said]: eid })
})

test('a deleted entity keeps its handle, unless a live one shares it', async () => {
  assertEquals(await at('#0810bfec8d'), {
    '#0810bfec8d': '0810bfec-8d00-4000-8000-000000000003',
  })
  assertEquals(await at('#47e9678bdf12'), {
    '#47e9678bdf12': '47e9678b-df12-4000-8000-000000000001',
  })
})

test('naming an entity never reads what it holds', async () => {
  assertEquals(await at('T-7', '#c0ffee01'), {
    'T-7': 'a',
    '#c0ffee01': 'c0ffee0123456789',
  })
})

test('a handle two entities share is answered with both', async () => {
  assertEquals(await at('#47e9678bdf'), {
    '#47e9678bdf': [
      '47e9678b-df12-4000-8000-000000000001',
      '47e9678b-df99-4000-8000-000000000002',
    ],
  })
})

test('a handle with a letter, or one no eid starts, names nothing', async () => {
  assertEquals(await at('T#47e9678bdf1'), { 'T#47e9678bdf1': null })
  assertEquals(await at('#deadbeef00'), { '#deadbeef00': null })
})

test('handles resolve without numbered vocabulary, and numbers do not ask for absent columns', async () => {
  let plain = loadVocab([{
    $defs: { doc: { component: true, properties: {} } },
  }])
  let before = asked.length
  let resolve = (tokens: string[]) => ids(plain).address!(tx, tokens)
  assertEquals(Object.fromEntries(await resolve(['#c0ffee01'])), {
    '#c0ffee01': 'c0ffee0123456789',
  })
  assertEquals(Object.fromEntries(await resolve(['T-7'])), {})
  assertEquals(
    asked.slice(before).some((q) => q.startsWith('.entity.num')),
    false,
  )
})
