// A pass asks the graph each thing once, and says what the graph says.

import { equal, test } from '@yaks/testing'
import type { Bundle, Eid } from '@yaks/graph'
import { personaFiles } from './files.ts'
import { pass, type Source } from './pass.ts'
import { nested, voiced } from './testing.ts'

let g = nested('/r')
g.apply([
  { ...voiced('n8', 'Writer', 'for prose'), persona: { home: 'p1' } },
  { ...voiced('n9', 'Tester', 'for tests'), persona: { home: 'p1' } },
])

// The graph, noting every query and every whole entity asked of its storage.
let noted = () => {
  let asked: string[] = []
  let source: Source = {
    vocab: g.vocab,
    get: g.get,
    storage: {
      read: (query, ...more) => {
        asked.push(JSON.stringify(query))
        return g.storage.read(query, ...more)
      },
      get: (eids, ...more) => {
        asked.push(...eids)
        return g.storage.get(eids, ...more)
      },
    },
  }
  return { asked, source }
}

let files = noted()
await personaFiles(files.source)

test('writing every persona file asks the store nothing twice', () => {
  let twice = files.asked.filter((q, i) => files.asked.indexOf(q) != i)
  equal(twice, [])
})

let some = noted()
let once = pass(some.source)
let ids = (found: Bundle[]): Eid[] => found.map((b) => b.entity.eid)

test('a pass answers what it holds and reads only the rest', async () => {
  equal(ids(await once.storage.get(['n8', 'gone'])), ['n8'])
  equal(ids(await once.storage.get(['n9', 'gone', 'n8'])), ['n9', 'n8'])
  equal(some.asked, ['n8', 'gone', 'n9'])
})
