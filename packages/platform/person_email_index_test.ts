// Who is at an address seeks the address, not every person: the directory
// read 1,469 people to answer one first preview's `.person&.email.address=`,
// and every sign-in asks the same.
import { archetypeDoc } from '@yaks/archetype'
import { mailDoc } from '@yaks/mail/vocab'
import { equal, ok, test } from '@yaks/testing'
import { storage } from '@yaks/sqlite'
import { seed, stepping } from '@yaks/sqlite/testing'
import { loadVocab, pick } from '@yaks/vocab'

let words = pick(mailDoc, ['email'])
let before = structuredClone(words)
delete before.$defs!.email.properties!.address.index
let person = { $defs: { person: { component: true, type: 'object' } } }
let { driver, steps } = stepping()
let previous = storage(driver, loadVocab([archetypeDoc, person, before]))
previous.install()
seed(
  previous,
  Array.from({ length: 2400 }, (_, i) => ({
    entity: { eid: `person-${i}` },
    person: {},
    email: { address: `${i}@example.com` },
  })),
)

let store = storage(driver, loadVocab([archetypeDoc, person, words]))
store.install()

test('who is at an address seeks it in an existing directory', async () => {
  await store.rows('.person&.email.address=1@example.com')
  let start = steps()
  let rows = await store.rows('.person&.email.address=1200@example.com')
  let cost = steps() - start
  equal(rows.map((row) => row.eid), ['person-1200'])
  ok(cost < 500, `${cost} VM steps for one address among 2,400 people`)
})
