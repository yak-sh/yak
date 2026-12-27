import { assertEquals } from '@std/assert'
import { system } from '@yaks/fp'
import { test } from '@yaks/testing'
import { storeEids, type StoreEidsHost } from './store-eids.ts'

let made = (
  words: Record<string, string>,
  lent: Partial<StoreEidsHost> = {},
) =>
  storeEids({
    able: () => true,
    paused: () => false,
    sql: () => {
      throw new Error('the file is gone')
    },
    read: (key) => words[key] ?? null,
    write: (key, value) => void (words[key] = value),
    bucket: () => {
      throw new Error('no bucket')
    },
    directory: () => {
      throw new Error('no directory')
    },
    arm: () => Promise.resolve(),
    clock: () => system,
    keep: () => {},
    report: () => {},
    ...lent,
  })

let app = { app: 'a', name: 'demo/app' }

test('only the settled store an app names keeps an eid filter', () => {
  assertEquals(made(app).keeps(), true)
  assertEquals(made({ name: 'demo/app' }).keeps(), false)
  assertEquals(made({ ...app, name: 'preview/app' }).keeps(), false)
  assertEquals(made({ ...app, copied: '1' }).keeps(), false)
  assertEquals(made(app, { able: () => false }).keeps(), false)
  assertEquals(made(app, { paused: () => true }).keeps(), false)
})

test('a planned filter is owed only while the store keeps one', () => {
  let words = { ...app, 'eids-remake': '{"at":7,"failures":0}' }
  assertEquals(made(words).owed(), 7)
  assertEquals(made(words, { paused: () => true }).owed(), null)
  assertEquals(made(app).owed(), null)
})

test('a filter that fails is reported and never thrown', async () => {
  let said: string[] = []
  let words = { ...app, eids: '{"filter":"f","at":1,"told":true}' }
  await made(words, { report: (_, request) => void said.push(request) })
    .after(true)
  assertEquals(said, ['eid filter'])
})
