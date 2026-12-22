// A disjunction of presences beside disjunctions of substring tests reads only
// the texts of the owners those presences name (bug 93b4a42b). Gathered as
// candidates first, every text that may hold the needle was read:
// `(.memory|.skill)&(.doc.body~=yak|.content.body~=yak)` read 599 MB of the
// box's transcripts in 11 s to page through 5,414 owners.
import '../sqlite/sqlitepath.ts'
import { equal, ok, test } from '@yaks/testing'
import { stepping } from '@yaks/sqlite/testing'
import { type Bundle, graph } from '@yaks/graph'
import { archetypeDoc, archetypes } from '@yaks/archetype'
import { loadVocab } from '@yaks/vocab'
import { storage } from '../sqlite/mod.ts'
import { rows } from '../sqlite/read.ts'
import { adopt, indexed, search } from './mod.ts'
import { FEW_TEXTS } from './compile.ts'

let vocab = loadVocab([archetypeDoc, {
  $defs: {
    entity: { component: true, properties: {} },
    memory: { component: true, properties: {} },
    skill: { component: true, properties: {} },
    doc: {
      component: true,
      properties: { body: { type: 'string', search: true, contains: true } },
    },
    content: {
      component: true,
      properties: { body: { type: 'string', search: true, contains: true } },
    },
  },
}])
let fields = indexed(vocab)

// Two memories and two skills, one of each about both a yak and a graph, among
// `n` docs and `n` contents that say both. Returns a reader of a query: the
// eids it answers and the VM steps it took.
let world = (n: number) => {
  let { driver, steps } = stepping()
  let db = { ...driver, file: true }
  let store = storage(db, vocab)
  store.install()
  let both = 'the yak and the graph'
  let bundles: Bundle[] = [
    { entity: { eid: 'memory' }, memory: {}, doc: { body: both } },
    { entity: { eid: 'yakless' }, memory: {}, doc: { body: 'the graph' } },
    { entity: { eid: 'skill' }, skill: {}, content: { body: both } },
    { entity: { eid: 'graphless' }, skill: {}, content: { body: 'the yak' } },
  ]
  for (let i = 0; i < n; i++) {
    bundles.push(
      { entity: { eid: `doc-${i}` }, doc: { body: `${both} ${i}` } },
      { entity: { eid: `content-${i}` }, content: { body: `${both} ${i}` } },
    )
  }
  graph({ storage: store, vocab, plugins: [archetypes()] }).apply(bundles)
  adopt(db, fields)
  let read = (q: string) => rows(db, vocab, q, { extend: [search(fields, db)] })
  return (q: string) => {
    // The first read asks the indexes and the census what the second knows.
    read(q)
    let before = steps()
    let eids = read(q).map((r) => String(r.eid)).sort()
    return { eids, cost: steps() - before }
  }
}

test('presence alternatives bound the texts broad substring alternatives read', () => {
  let n = FEW_TEXTS + 500
  let small = world(n), large = world(2 * n)
  let q = '(.memory|.skill)&(.doc.body~=yak|.content.body~=yak)' +
    '&(.doc.body~=graph|.content.body~=graph)&.limit=50'
  let a = small(q), b = large(q)
  equal(a.eids, ['memory', 'skill'])
  equal(b.eids, ['memory', 'skill'])
  // Listing each needle's owners costs a few steps apiece. Reading their
  // texts as well costs over 80 for each one added.
  let each = (b.cost - a.cost) / (2 * n)
  ok(each < 25, `${each} VM steps for each text outside the presences`)
})
