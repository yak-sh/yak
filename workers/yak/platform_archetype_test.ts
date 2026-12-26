import { KIND } from '@yaks/durable-object/kind'
import { test } from '@yaks/testing'
import { assert, assertEquals } from '@std/assert'
import type { Bundle } from '@yaks/graph'
import { durable } from './testing.ts'
import { GIT_STORE } from '@yaks/store/door'
import { PLATFORM_STORE } from '@yaks/platform/names'
import { Store } from './graph.ts'
import { slot, unclassified } from './testing.ts'
import { tablesOf } from '@yaks/archetype/sets'
import { storeWords } from './vocab.ts'

for (const name of [PLATFORM_STORE, GIT_STORE]) {
  test(`${name}: classification, legacy backfill, and immutable metadata`, async () => {
    const storage = durable(name)
    const ctx = { storage, getWebSockets: () => [], acceptWebSocket: () => {} }
    let store = new Store(ctx)
    const request = (path: string, body?: unknown) =>
      store.fetch(
        new Request(
          'http://store' + path,
          {
            headers: {
              'x-store': name,
              'x-yak-kernel': '1',
              [KIND]: name == PLATFORM_STORE ? 'directory' : 'git',
            },
            ...(body === undefined
              ? {}
              : { method: 'POST', body: JSON.stringify(body) }),
          },
        ),
      )
    const eid = 'a0000000-0000-4000-8000-000000000099'
    const seed = name == PLATFORM_STORE
      ? { person: {} }
      : { blob: { sha: 'a'.repeat(64) } }
    let component = name == PLATFORM_STORE ? 'doc' : 'gitobj'
    let addition = name == PLATFORM_STORE
      ? { title: 'classified-test' }
      : { type: 'blob', size: 3 }
    let res = await request('/apply', [{ entity: { eid }, ...seed }])
    assertEquals(res.status, 200, await res.clone().text())
    const read = async () =>
      await (await request('/query?q=.entity.eid=' + eid)).json() as Bundle[]
    const original = (await read())[0]
    assert(original.entity.archetype)
    const descriptors = await (await request('/query?q=.archetype'))
      .json() as Bundle[]
    assert(descriptors.some((b) => b.entity.eid == original.entity.archetype))
    const forged = await request('/apply', [{
      entity: { eid: 'forged-descriptor' },
      archetype: { tables: '["person"]' },
    }])
    assertEquals(forged.status, 400)
    assertEquals(
      await (await request('/query?q=.entity.eid=forged-descriptor&.archetype'))
        .json(),
      [],
    )
    // Simulate the previous schema with physical data but no classification.
    unclassified(ctx, 'pre-archetypes')
    store = new Store(ctx)
    assertEquals((await read())[0], original)
    const stamp = slot(ctx, 'schema')
    store = new Store(ctx)
    assertEquals((await read())[0], original)
    assertEquals(slot(ctx, 'schema'), stamp)
    // A stored component changes the entity's shape; alias{name} is a key
    // on another entity and leaves this shape alone.
    res = await request('/apply', [{
      entity: { eid },
      [component]: addition,
    }])
    assertEquals(res.status, 200, await res.clone().text())
    assert((await read())[0].entity.archetype != original.entity.archetype)
    res = await request('/apply', [{ entity: { eid }, [component]: null }])
    assertEquals(res.status, 200)
    assertEquals((await read())[0][component], undefined)
    const final = (await read())[0]
    const shape =
      (await (await request('/query?q=.entity.eid=' + final.entity.archetype))
        .json())[
          0
        ]
    // A descriptor keeps each component by its identity (@yaks/archetype).
    let vocab = storeWords(name == PLATFORM_STORE ? 'directory' : 'git').vocab
    let held = tablesOf(shape.archetype.tables, vocab)
    assert(held.includes(Object.keys(seed)[0]))
    assert(!held.includes(component))
    storage[Symbol.dispose]()
  })
}
