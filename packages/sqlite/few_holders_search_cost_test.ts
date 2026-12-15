// A search among a component's few holders reads them, not every numbered
// entity, and finds only what matches, numbered or not.
import { archetypeDoc } from '@yaks/archetype'
import { equal, ok, test } from '@yaks/testing'
import { loadVocab } from '@yaks/vocab'
import { storage } from './mod.ts'
import { seed, stepping } from './testing.ts'

let vocab = loadVocab([archetypeDoc, {
  $defs: {
    entity: { component: true, properties: { num: { type: 'number' } } },
    note: { component: true, properties: { text: { type: 'string' } } },
    model: { component: true, properties: { name: { type: 'string' } } },
  },
}])

// 100 models among 20,000 notes, the models numbered first or not at all.
let store = (numbered: boolean) => {
  let { driver, steps } = stepping()
  let s = storage(driver, vocab, { number: true, counts: 'lazy' })
  s.install()
  seed(s, [
    ...Array.from({ length: 100 }, (_, i) => ({
      entity: { eid: `model-${i}`, ...numbered ? { num: i + 1 } : {} },
      model: { name: i % 3 ? `gpt-${i}` : `claude-${i}` },
    })),
    ...Array.from({ length: 20_000 }, (_, i) => ({
      entity: { eid: `note-${i}`, ...numbered ? { num: i + 101 } : {} },
      note: { text: 'x' },
    })),
  ])
  return async (line: string) => {
    let start = steps()
    let rows = await s.rows(`${line} .limit=60`)
    return { eids: rows.map((r) => r.eid), steps: steps() - start }
  }
}

for (let numbered of [false, true]) {
  let read = store(numbered)
  let label = numbered ? 'numbered' : 'numberless'
  test(`a search among few ${label} holders finds what matches`, async () => {
    equal((await read('.model.name~=nothing')).eids, [])
    equal((await read('.model.name~=claude-9')).eids, [
      'model-99',
      'model-96',
      'model-93',
      'model-90',
      'model-9',
    ])
    equal((await read('.model.name~=gpt')).eids.length, 60)
  })
  test(`a search among few ${label} holders reads them`, async () => {
    for (let line of ['.model.name~=nothing', '.model.name~=claude-9']) {
      let { steps } = await read(line)
      ok(steps < 5_000, `${steps} VM steps: ${line}`)
    }
  })
}
