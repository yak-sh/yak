import { test } from '@yaks/testing'
import { assert, assertEquals, assertThrows } from '@std/assert'
import { lending } from './lent.ts'

// A runtime that refuses randomness outside a request, as a Worker does.
let runtime = () => {
  let at = { request: true }
  let within = <T>(make: () => T) => {
    if (at.request) return make()
    throw new Error('Disallowed operation called within global scope.')
  }
  let random = {
    getRandomValues:
      ((into: Uint8Array<ArrayBuffer>) =>
        within(() => crypto.getRandomValues(into))) as Crypto[
          'getRandomValues'
        ],
    randomUUID: () => within(() => crypto.randomUUID()),
  }
  return { at, random, lend: lending(random) }
}

test('a module that asks for randomness as it loads is given what its request drew', () => {
  let { at, random, lend } = runtime()
  lend()
  at.request = false
  let ids = [random.randomUUID(), random.randomUUID()]
  for (let id of ids) {
    assert(
      /^[\da-f]{8}-[\da-f]{4}-4[\da-f]{3}-[89ab][\da-f]{3}-[\da-f]{12}$/
        .test(id),
      id,
    )
  }
  assert(ids[0] != ids[1])
  let bytes = random.getRandomValues(new Uint8Array(32))
  assert(bytes.some((b) => b))
  // An import() made while a module loads draws nothing and still opens it.
  lend()
  assertEquals(random.randomUUID().length, 36)
})

test('bytes are lent once: with none left the runtime refuses, until a request draws more', () => {
  let { at, random, lend } = runtime()
  at.request = false
  assertThrows(() => random.randomUUID(), Error, 'global scope')
  at.request = true
  lend()
  at.request = false
  for (let i = 0; i < 256; i++) random.randomUUID()
  assertThrows(() => random.randomUUID(), Error, 'global scope')
  at.request = true
  lend()
  at.request = false
  assertEquals(random.randomUUID().length, 36)
})
