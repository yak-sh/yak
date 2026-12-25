// A search by meaning from outside an Operator's store: ranked there, for the
// reader who asked.
import { equal, test } from '@yaks/testing'
import type { OperatorStore } from './operator-store.ts'
import { meaningOver } from './operator-meaning-door.ts'
import { workerDoor } from './operator-worker-door.ts'

let heard: unknown[] = []
let hits = [{ entity: 'e1', similarity: 0.8, excerpt: 'the lake' }]
let meaningFor = ((reader: unknown) => (words: string, opts: unknown) => {
  heard.push([reader, words, opts])
  return Promise.resolve(hits)
}) as unknown as OperatorStore['meaningFor']
let over = (store: object) =>
  meaningOver(async (path, init) => {
    let request = new Request(`http://store${path}`, init)
    try {
      return (await workerDoor(store as never, request))!
    } catch (e) {
      let { name, message } = e as Error
      return Response.json({ error: name, message }, { status: 400 })
    }
  })

test('a search by meaning is ranked in the store, for its own reader', async () => {
  let reader = { person: 'ada', member: false, contentApp: 'a1' }
  let opts = { limit: 3, within: '.entry', excerpts: false }
  let found = await over({ meaningFor })(reader)('the lake', {
    ...opts,
    vector: new Float32Array(2),
  })
  equal(found as unknown, hits)
  equal(heard, [[reader, 'the lake', opts]])
})

test('a search that names no reader is refused, and a store with no vectors finds nothing', async () => {
  let nobody = {} as { person: string; member: boolean }
  let refused = await over({ meaningFor })(nobody)('the lake')
    .then(() => false, () => true)
  equal([refused, heard.length], [true, 1])
  equal(await over({})({ person: 'ada', member: true })('the lake'), [])
})
