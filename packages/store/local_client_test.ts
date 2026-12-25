/// <reference lib="deno.ns" />
// A hosted app's page keeps a page-only row (`local{}`) in a component its
// store also holds: nothing of it is sent, and a reload has it back.

import { type Bundle, mint } from '@yaks/graph'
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
  let open = (
    identity = () => Promise.resolve<string | null>(null),
    time = clock(),
  ) => {
    let { client, server } = pair()
    server.emit('open')
    client.emit('open')
    return appClient({
      url: 'https://vale.test/api/',
      clock: time,
      connect: () => client,
      fetch: () => Promise.reject(new Error('Unexpected request')),
      read: () => Promise.reject(new Error('Unexpected read')),
      line: (q) => q,
      vocabulary: () => Promise.resolve(wordsOf(vocab.docs)),
      identity,
      send: (_key, entities) => {
        sent.push(...entities)
        return Promise.resolve({ ok: true, aliases: {}, bundles: entities })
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
    // Who is signed in names the vault, and here the answer is slow.
    let who = Promise.withResolvers<string | null>()
    let time = clock()
    next = open(() => who.promise, time)
    await next.prepareEdits()
    // A row this browser doesn't keep shows at once, whoever is signed in.
    let added = mint()
    let shown = Promise.withResolvers<void>()
    next.watch('.seen').subscribe((rows) => {
      if (rows.some((row) => row.entity.eid == added)) shown.resolve()
    })
    let adding = next.apply({ entity: { eid: added }, seen: { x: 9 } })
    await shown.promise
    // The patch does not repeat the mark: the row this browser kept wears it.
    let patched = next.apply({ entity: { eid: spot }, seen: { x: 2 } })
    await time.advance(60_000)
    who.resolve(null)
    await patched
    await adding
    let rows = await next.query('.seen&.local') as unknown as {
      seen: unknown
    }[]
    equal(rows.map((row) => row.seen), [{ x: 2 }])
    equal((sent as Bundle[]).map((b) => b.entity.eid), [added])
  } finally {
    first.close()
    next?.close()
    if (before) Object.defineProperty(globalThis, 'indexedDB', before)
    else Reflect.deleteProperty(globalThis, 'indexedDB')
  }
})
