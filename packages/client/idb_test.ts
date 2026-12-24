import { assertEquals, assertRejects } from '@std/assert'
import { stub } from '@std/testing/mock'
import { test } from '@yaks/testing'
import { idb, wireIdb } from './idb.ts'
import { ask } from './idb-requests.ts'
import { fakeDb } from './testing.ts'
import type { Saved } from './vault.ts'

let draft = (eid: string): Saved => ({ eid, comps: { doc: { title: eid } } })

for (let denial of ['SecurityError', 'NotAllowedError']) {
  test(`draft vault keeps rows and trash in memory after ${denial}`, async () => {
    let error = new DOMException('Storage refused', denial)
    let disk = fakeDb()
    using open = stub(disk, 'open', () => {
      throw error
    })
    using warn = stub(console, 'warn')
    let vault = idb({ indexedDB: disk })
    let a = draft('a'), b = draft('b')
    await Promise.all([vault.save([a]), vault.save([b])])
    assertEquals(await vault.load(), [a, b])
    await vault.drop(['a'])
    let [entry] = await vault.trash!()
    assertEquals(await vault.restore!(entry.id), a)
    assertEquals(warn.calls.length, 1)
    assertEquals(warn.calls[0].args[1] === error, true)
    assertEquals(open.calls.length, 1)
  })
}

test('wire vault keeps its epoch checks when IndexedDB is denied', async () => {
  let error = new DOMException('Sandboxed origin', 'SecurityError')
  let disk = fakeDb()
  using open = stub(disk, 'open', () => {
    throw error
  })
  using warn = stub(console, 'warn')
  let vault = wireIdb({ indexedDB: disk })
  await vault.claim('old')
  await vault.save('old', [draft('a')], 10)
  assertEquals(await vault.peek('old', 'a'), draft('a'))
  await vault.claim('new')
  await vault.save('old', [draft('b')], 10)
  assertEquals(await vault.load('new', 10), [])
  assertEquals(warn.calls.length, 1)
  assertEquals(warn.calls[0].args[1] === error, true)
  assertEquals(open.calls.length, 1)
})

test('a vault adds a missing trash store without losing saved drafts', async () => {
  let factory = fakeDb()
  let request = factory.open('drafts', 2)
  request.onupgradeneeded = () => {
    request.result.createObjectStore('local', { keyPath: 'eid' }).put(
      draft('a'),
    )
  }
  ;(await ask(request)).close()
  let vault = idb({ indexedDB: factory, name: 'drafts' })
  await vault.save([draft('b')])
  let reopened = idb({ indexedDB: factory, name: 'drafts' })
  assertEquals(await reopened.load(), [draft('a'), draft('b')])
  await reopened.drop(['a'])
  assertEquals((await reopened.trash!()).map((entry) => entry.row), [
    draft('a'),
  ])
})

test('a failed open other than access denial does not switch to memory', async () => {
  let disk = fakeDb()
  using warn = stub(console, 'warn')
  let vault = idb({ indexedDB: disk })
  {
    using _open = stub(disk, 'open', () => {
      throw new DOMException('I/O failed', 'UnknownError')
    })
    await assertRejects(
      () => vault.save([draft('a')]),
      DOMException,
      'I/O failed',
    )
    assertEquals(warn.calls.length, 0)
  }
  await vault.save([draft('a')])
  assertEquals(await vault.load(), [draft('a')])
})
