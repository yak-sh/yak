// A person's search of the Operator's store (@yaks/operator/operator-runtime `textSearch(self)`)
// under workerd's limits, once the store holds every component that says
// whose a thing is: each index's arm reads the person's whole scope.
import { equal, test } from '@yaks/testing'
import type { Bundle } from '@yaks/graph'
import { textSearch } from '@yaks/graph/tools'
import { line } from '@yaks/query'
import { operatorStore } from './operator-store.ts'
import { durable } from '../../packages/durable-object/testing.ts'
import { seenBy } from '@yaks/operator/operator-access'
import { rootOf } from '@yaks/operator/operator-root'

let space = crypto.randomUUID()
let [person, other] = [crypto.randomUUID(), crypto.randomUUID()]
let store = await operatorStore(durable())
let [root, theirs] = [rootOf(space, person), rootOf(space, other)]
let one = (b: Omit<Bundle, 'entity'>): Bundle => ({
  entity: { eid: crypto.randomUUID() },
  ...b,
})
await store.g.apply([
  ...[[root, person], [theirs, other]].map(([eid, who]) => ({
    entity: { eid },
    session: {},
    operator_session: { space, person: who },
  })),
  one({ session: {}, spawned: { parent: root } }),
  one({
    doc: { title: 'Pruning the roses' },
    operator_request: { person, space, channel: 'chat', session: root },
  }),
  one({
    entry: { session: root },
    operator_files: { files: [{ name: 'a.png', mime: 'image/png', key: 'k' }] },
  }),
  one({ entry: { session: root }, content: { body: 'Pruning canary' } }),
  one({ entry: { session: theirs }, content: { body: 'Pruning secret' } }),
  one({ memory: {}, doc: { title: 'Pruning memory' } }),
  ...[
    ['wake', 'for'],
    ['operator_letter', 'person'],
    ['operator_text', 'person'],
    ['deliver', 'to'],
    ['draft', 'by'],
  ].map(([comp, by]) => one({ [comp]: { [by]: person } })),
], { trusted: true })

// What a hit says: its title, or an entry's words.
let said = (b: Bundle) =>
  (b.doc as { title?: string })?.title ??
    (b.content as { body: string }).body

test('a person’s search of the Operator’s store finds their words and what nobody owns, not another person’s', async () => {
  let found = await textSearch(seenBy(store, { person, member: true }))(
    'Pruning',
  )
  equal(found.map(said).sort(), [
    'Pruning canary',
    'Pruning memory',
    'Pruning the roses',
  ])
})

test('a person finds their own conversation by what was said in it', async () => {
  let found = await seenBy(store, { person, member: true })
    .read('.session (canary|secret)')
  equal(found.map((b) => b.entity.eid), [root])
})

test('a person’s search for words beside the id of a task they have answers', async () => {
  let g = seenBy(store, { person, member: true })
  let task = one({ task: {}, doc: { title: 'Roses' } })
  await store.g.apply([task], { trusted: true })
  let [{ entity }] = await store.g.read(line`.entity.eid=${task.entity.eid}`)
  let id = `${entity.prefix}-${entity.num}`
  let body = `Please report and investigate ${id}`
  await store.g.apply([
    one({ entry: { session: root }, content: { body } }),
    one({ task: {}, decision: { question: 'Which roses?' } }),
  ], { trusted: true })
  let found = await textSearch(g)(`report investigate ${id}`, { limit: 10 })
  equal(found.map(said), [body])
})
