/// <reference lib="deno.ns" />
// A hosted app's page keeps a page-only row (`local{}`) in a component its
// store also holds: nothing of it is sent, and a reload has it back.

import { mint } from '@yaks/graph'
import { clock, equal, test } from '@yaks/testing'
import { loadVocab } from '@yaks/vocab'
import { fakeDb } from '../client/testing.ts'
import { pair } from '../sync/testing.ts'
import * as engine from './_client-replica.js'
import { appClient } from './app-client.ts'
import { wordsOf } from './client-words.ts'

let vocab = loadVocab({
  $defs: {
    seen: { component: true, properties: { x: { type: 'number' } } },
  },
})

test('a page-only row is kept across a reload and never sent', async () => {
  let before = Object.getOwnPropertyDescriptor(globalThis, 'indexedDB')
  Object.defineProperty(globalThis, 'indexedDB', {
    configurable: true,
    value: fakeDb(),
  })
  let sent: unknown[] = []
  let open = () => {
    let { client, server } = pair()
    server.emit('open')
    client.emit('open')
    return appClient({
      url: 'https://vale.test/api/',
      clock: clock(),
      connect: () => client,
      fetch: () => Promise.reject(new Error('Unexpected request')),
      read: () => Promise.reject(new Error('Unexpected read')),
      line: (q) => q,
      vocabulary: () => Promise.resolve(wordsOf(vocab.docs)),
      identity: () => Promise.resolve(null),
      send: (_key, entities) => {
        sent.push(...entities)
        return Promise.reject(new Error('Unexpected write'))
      },
      recover: false,
      engine: () => Promise.resolve(engine),
    })
  }
  let spot = mint()
  let first = open()
  let next: ReturnType<typeof open> | undefined
  try {
    await first.apply({ entity: { eid: spot }, local: {}, seen: { x: 1 } })
    first.close()
    next = open()
    // The patch does not repeat the mark: the row this browser kept wears it.
    await next.apply({ entity: { eid: spot }, seen: { x: 2 } })
    let rows = await next.query('.seen&.local') as unknown as {
      seen: unknown
    }[]
    equal(rows.map((row) => row.seen), [{ x: 2 }])
    equal(sent, [])
  } finally {
    first.close()
    next?.close()
    if (before) Object.defineProperty(globalThis, 'indexedDB', before)
    else Reflect.deleteProperty(globalThis, 'indexedDB')
  }
})
