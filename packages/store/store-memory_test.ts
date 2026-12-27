import { assertEquals, assertRejects, assertThrows } from '@std/assert'
import { test } from '@yaks/testing'
import { loadVocab } from '@yaks/vocab'
import { preparedDriver, snapshot } from '../sqlite/testing.ts'
import { storeMemory } from './store-memory.ts'

// A driver that owns its transactions, as a Durable Object's does.
let owning = () => {
  let driver = preparedDriver(snapshot(loadVocab({}))), name = 'owned'
  return Object.assign(driver, {
    tx: <T>(body: () => T): T => {
      driver.query({ t: 'savepoint', name })
      try {
        return body()
      } catch (error) {
        driver.query({ t: 'rollback', to: name })
        throw error
      } finally {
        driver.query({ t: 'release', name })
      }
    },
  })
}

let made = () => {
  let driver = owning()
  let heard: unknown[] = []
  let open = () =>
    storeMemory<string>({
      driver: () => driver,
      free: (body) => body(),
      failed: (error) => void heard.push(error),
    })
  let memory = open()
  memory.slots.raise()
  return { memory, heard, open }
}

test('a failed transaction takes back what the memory was told', () => {
  let { memory, heard } = made(), full = new Error('full')
  memory.write('name', 'me/app')
  memory.atomic(() => {
    memory.write('name', 'me/other')
    throw full
  })
  assertEquals([memory.read('name'), heard], ['me/app', [full]])
  let own: unknown[] = []
  memory.atomic(() => {
    throw full
  }, (error) => own.push(error))
  assertEquals([own.length, heard.length], [1, 1])
})

test('a write that fails is thrown on, and forgets what it held', async () => {
  let { memory } = made()
  memory.write('policy', '1')
  let fail = () => {
    memory.slots.hold('policy', '2')
    throw new Error('refused')
  }
  assertThrows(() => memory.forgetting(fail), Error, 'refused')
  assertEquals(memory.read('policy'), '1')
  await assertRejects(
    () => memory.forgetting(() => Promise.resolve().then(fail)),
    Error,
    'refused',
  )
  assertEquals(memory.read('policy'), '1')
})

test('a held word is read at once, and written when flushed', () => {
  let { memory, open } = made()
  memory.hold('policy', '3')
  assertEquals([memory.read('policy'), memory.owes()], ['3', true])
  assertEquals(open().read('policy'), null)
  memory.flush()
  assertEquals([open().read('policy'), memory.owes()], ['3', false])
})

test('a memory that cannot be read says nothing', () => {
  let memory = storeMemory<string>({
    driver: () => {
      throw new Error('no storage')
    },
    free: (body) => body(),
    failed: () => {},
  })
  assertEquals(memory.said('name'), null)
})
