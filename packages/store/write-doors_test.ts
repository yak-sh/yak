// A store's write doors over a graph in memory, its log on the same connection.
import { type Bundle, graph, mint } from '@yaks/graph'
import { Refused } from '@yaks/graph/errors'
import { vouchOf } from '@yaks/member/app-authority'
import { storage } from '@yaks/sqlite'
import { open } from '@yaks/sqlite/db'
import { writeLog } from '@yaks/sqlite/writes'
import { equal, test } from '@yaks/testing'
import { loadVocab, metaDoc } from '@yaks/vocab'
import { ROUTE_MEMORY } from './route-memory.ts'
import { vouches } from './vouches.ts'
import { writeDoors } from './write-doors.ts'

let vocab = loadVocab([metaDoc, {
  $defs: {
    note: {
      component: true,
      type: 'object',
      properties: { text: { type: 'string' } },
    },
  },
}])

let made = async (learn: () => unknown = () => {}) => {
  let db = open(':memory:'), learned = 0
  let held = vouches(vouchOf)
  let doors = writeDoors({
    name: () => 'recipes',
    app: () => null,
    graph: () => g,
    vocab: () => vocab,
    writes: () => writeLog(db),
    kernel: () => kernel,
    now: () => 0,
    window: { refusal: () => null, free: (body) => body() },
    ready: () => Promise.resolve(null),
    serve: () => Promise.reject(new Error('every write here is kept')),
    learn: () => (learned++, learn()),
    vouches: () => held,
    callers: () => ({ read: () => ({}), vouchOf, passesWrite: () => false }),
    authenticate: () => null,
    write: (_request, rows) => rows,
    tags: () => ({ store: 'recipes' }),
    refused: () => null,
    arm: () => {},
  })
  let g = graph({
    vocab,
    storage: storage(db, vocab, {}),
    plugins: [doors.log.plugin],
  })
  let kernel = { ...g }
  await g.install()
  writeLog(db).raise()
  return { doors, g, kernel, learned: () => learned }
}

let write = (headers: Record<string, string> = {}) => {
  let rows: Bundle[] = [{ entity: { eid: mint() }, note: { text: 'soup' } }]
  return new Request('http://store/apply', {
    method: 'POST',
    headers,
    body: JSON.stringify(rows),
  })
}

let plain = await made()
let told = await made()
let refusing = await made(() => {
  throw new Refused('no such app')
})

test('a write commits, learning only from a request that says something', async () => {
  let answer = await plain.doors.log.write(write())
  equal([answer.status, plain.learned()], [200, 0])
  equal((await plain.g.read('.note')).length, 1)
})

test('a request with news is learned from before its write commits', async () => {
  let answer = await told.doors.log.write(write({ [ROUTE_MEMORY]: '1' }))
  equal([answer.status, told.learned()], [200, 1])
})

test('news the store refuses answers the write, which never commits', async () => {
  let answer = await refusing.doors.log.write(write({ [ROUTE_MEMORY]: '1' }))
  equal(answer.ok, false)
  equal((await refusing.g.read('.note')).length, 0)
})

test('only the kernel writes through the kernel graph', () => {
  let { applying } = plain.doors
  equal(applying.trust!(write()), undefined)
  equal(
    applying.trust!(write({ 'x-yak-kernel': '1' }))?.graph === plain.kernel,
    true,
  )
})
