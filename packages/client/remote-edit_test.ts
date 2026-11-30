import type { Bundle } from '@yaks/graph'
import { clock, equal, test } from '@yaks/testing'
import { loadVocab } from '@yaks/vocab'
import { IDBFactory } from 'fake-indexeddb'
import { remote } from './remote.ts'
import type { Receipt } from './remote-relay.ts'

let vocab = loadVocab({
  $defs: {
    item: {
      component: true,
      properties: {
        title: { type: 'string' },
        done: { type: 'boolean' },
      },
    },
  },
})

let fixture = async (send: Parameters<typeof remote>[0]['send']) => {
  let time = clock()
  let initial: Bundle = { entity: { eid: 'a' }, item: { title: 'Before' } }
  let page = remote({
    url: 'https://edits.test/api/',
    clock: time,
    shape: () => Promise.resolve(vocab),
    words: () => Promise.resolve(vocab.docs[0].$defs ?? {}),
    vocab,
    pacing: vocab,
    readOnce: (q) =>
      Promise.resolve(q.includes('count') ? { count: 1 } : [initial]),
    send,
    identity: () => Promise.resolve('writer'),
    connect: () =>
      Object.assign(new EventTarget(), {
        readyState: 0,
        send() {},
        close() {},
      }),
  })
  await page.prepareEdits()
  let projected = page.subscribe('.item&.fields=item.title', () => {})
  await projected.ready
  await page.outbox.ready
  return { page, time, projected }
}

let receipt = (bundles: Bundle[]): Receipt => ({
  ok: true,
  aliases: {},
  bundles,
})
let titles = (rows: Bundle[]) => rows.map((b) => b.item)

test('edits publish immediately, reconcile receipts, and roll back a refused patch over a newer one', async () => {
  let first = Promise.withResolvers<Receipt>()
  let second = Promise.withResolvers<Receipt>()
  let { page } = await fixture((_, { entities }) =>
    entities[0].entity?.eid === 'b' ? first.promise : second.promise
  )
  try {
    let list = page.watch('.item&.order=item.title')
    let shown = page.watch('.item&.fields=item.title')
    let added = page.edit({
      entity: { eid: 'b' },
      item: { title: 'Added', done: true },
    })
    equal(titles(shown.value), [{ title: 'Before' }, { title: 'Added' }])
    equal(titles(list.value), [{ title: 'Added', done: true }])
    let changed = page.edit({ entity: { eid: 'a' }, item: { title: 'After' } })
    equal(titles(shown.value), [{ title: 'After' }, { title: 'Added' }])
    first.reject(
      Object.assign(new Error('Duplicate item'), { outcome: 'refused' }),
    )
    await added.confirmed.catch(() => {})
    equal(titles(shown.value), [{ title: 'After' }])
    equal(page.issue('b'), 'Duplicate item')
    second.resolve(
      receipt([{ entity: { eid: 'a' }, item: { title: 'Accepted' } }]),
    )
    await changed.confirmed
    equal(titles(shown.value), [{ title: 'Accepted' }])
  } finally {
    page.close()
  }
})

test('an offline edit remains visible and its receipt resolves on retry', async () => {
  let first = Promise.withResolvers<void>()
  let keys: string[] = []
  let { page, time } = await fixture((key) => {
    keys.push(key)
    if (keys.length === 1) {
      first.resolve()
      return Promise.reject(new Error('Offline'))
    }
    return Promise.resolve(receipt([
      { entity: { eid: 'a' }, item: { title: 'After' } },
    ]))
  })
  try {
    let shown = page.watch('.item&.fields=item.title')
    let edit = page.edit({ entity: { eid: 'a' }, item: { title: 'After' } })
    await first.promise
    equal(titles(shown.value), [{ title: 'After' }])
    equal(page.outbox.pending().map((entry) => entry.state), ['pending'])
    await time.advance(1000)
    await edit.confirmed
    equal(keys, [edit.key, edit.key])
    equal(page.outbox.pending(), [])
  } finally {
    page.close()
  }
})

test('a reopened page paints and retries the same durable edit', async () => {
  let original = Object.getOwnPropertyDescriptor(globalThis, 'indexedDB')
  Object.defineProperty(globalThis, 'indexedDB', {
    configurable: true,
    value: new IDBFactory(),
  })
  let tried = Promise.withResolvers<void>()
  let accepted = Promise.withResolvers<Receipt>()
  let first: Awaited<ReturnType<typeof fixture>> | undefined
  let second: Awaited<ReturnType<typeof fixture>> | undefined
  try {
    first = await fixture(() => {
      tried.resolve()
      return Promise.reject(new Error('Offline'))
    })
    let edit = first.page.edit({
      entity: { eid: 'a' },
      item: { title: 'Kept' },
    })
    await tried.promise
    first.page.close()
    let retried = Promise.withResolvers<string>()
    second = await fixture((key) => {
      retried.resolve(key)
      return accepted.promise
    })
    let shown = second.page.watch('.item&.fields=item.title')
    equal(titles(shown.value), [{ title: 'Kept' }])
    equal(await retried.promise, edit.key)
    accepted.resolve(receipt([
      { entity: { eid: 'a' }, item: { title: 'Kept' } },
    ]))
    let settled = Promise.withResolvers<void>()
    let stop = second.page.outbox.onPending(() => {
      if (!second?.page.outbox.syncing()) settled.resolve()
    })
    await settled.promise
    stop()
    equal(titles(shown.value), [{ title: 'Kept' }])
  } finally {
    second?.page.close()
    first?.page.close()
    if (original) Object.defineProperty(globalThis, 'indexedDB', original)
    else Reflect.deleteProperty(globalThis, 'indexedDB')
  }
})
