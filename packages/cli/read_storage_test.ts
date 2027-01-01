import { equal, test } from '@yaks/testing'
import { detached } from '@yaks/graph/storage'
import { docDoc } from '@yaks/doc'
import { compose } from './host.ts'
import type { Facets, Load } from '@yaks/host'

let load: Load = <F extends keyof Facets>(_plugin: string, facet: F) =>
  Promise.resolve(
    (facet == 'vocab' ? { docs: [docDoc] } : null) as Facets[F] | null,
  )

let reads = await (async () => {
  let host = await compose(
    { db: ':memory:', plugins: ['fixture'] },
    ['graph'],
    load,
    {
      process: false,
      reader: {
        read: () => [],
        rows: () => [],
        get: () => [],
        storage: {
          read: () => [],
          rows: () => [],
          get: () => [{
            entity: { eid: 'x' },
            doc: { title: 'committed reader' },
          }],
        },
      },
    },
  )
  try {
    return {
      outside: await detached(host.storage).get(['x']),
      transaction: await host.storage.tx((tx) => tx.get(['x'])),
    }
  } finally {
    await host.close()
  }
})()

test('direct host storage reads use the committed reader while transactions retain their owner', () => {
  equal(reads.outside, [{
    entity: { eid: 'x' },
    doc: { title: 'committed reader' },
  }])
  equal(reads.transaction, [])
})

// A read worker starts cold beside its host, and composing its graph took it
// 12 s on a busy box, while the process it served looked absent (bug cc4c10d4).
let entered = await (async () => {
  let asked: string[] = []
  let ask = <T>(op: string, out: T) => () => {
    asked.push(op)
    return out
  }
  let host = await compose(
    {
      db: ':memory:',
      plugins: ['@yaks/kernel', '@yaks/id', '@yaks/alias', '@yaks/process'],
    },
    ['graph'],
    undefined,
    {
      reader: {
        read: ask('read', []),
        rows: ask('rows', []),
        get: ask('get', []),
        storage: {
          read: ask('storage.read', []),
          rows: ask('storage.rows', []),
          get: ask('storage.get', []),
          revision: ask('storage.revision', 0),
        },
      },
    },
  )
  try {
    let entering = asked.splice(0)
    let rows = await host.storage.tx((tx) => tx.get([host.me]))
    await host.graph.get([host.me])
    return { entering, rows, after: asked.splice(0) }
  } finally {
    await host.close()
  }
})()

test('a process writes itself in without asking its read workers, which answer what follows', () => {
  equal(entered.entering, [])
  equal(entered.rows.map((row) => !!row.process), [true])
  equal(entered.after.includes('get'), true)
})
