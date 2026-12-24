import { equal, test, throws } from '@yaks/testing'
import { vocabsOf } from './vocabs.ts'

let facets = { shelf: { docs: [] } }

test('a plugin listed whole that declares no words is passed over', () => {
  let taken = vocabsOf({ plugins: ['shelf', 'rules'] }, facets)
  equal(taken.map(([, , plugin]) => plugin), ['shelf'])
})

test('a plugin asked for words it does not have is refused', async () => {
  await throws(() =>
    vocabsOf({ plugins: [{ use: 'rules', words: ['a'] }] }, facets)
  )
  await throws(() =>
    vocabsOf({ plugins: [{ use: 'rules', facets: ['vocab'] }] }, facets)
  )
})
