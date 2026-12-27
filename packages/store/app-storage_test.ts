import { assertEquals, assertRejects } from '@std/assert'
import { test } from '@yaks/testing'
import { PLATFORM_STORE } from '@yaks/platform/names'
import { eraseStore } from './app-storage.ts'

let erase = (name: string) => {
  let did: string[] = []
  let page = { close: () => void did.push('page closed') }
  let answer = eraseStore({
    name: () => name,
    kind: () => 'app',
    forget: () => Promise.resolve(did.push('forget')),
    pages: () => [page],
    close: () => void did.push('watches closed'),
    clear: () => Promise.resolve(void did.push('clear')),
    open: () => void did.push('open'),
    write: (key, value) => void did.push(`${key} ${value}`),
    boot: () => (did.push('boot'), null),
  })
  return { answer, did }
}

test('an erased store keeps its name and kind, and is planted again', async () => {
  let { answer, did } = erase('me/app')
  assertEquals(await (await answer).json(), { ok: true })
  assertEquals(did, [
    'forget',
    'watches closed',
    'page closed',
    'clear',
    'open',
    'name me/app',
    'kind app',
    'boot',
  ])
})

test('the directory is never erased, and loses nothing for being asked', async () => {
  let { answer, did } = erase(PLATFORM_STORE)
  await assertRejects(() => answer, Error, 'cannot be erased')
  assertEquals(did, [])
})
