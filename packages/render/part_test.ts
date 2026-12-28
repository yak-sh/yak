/** Every entity has a Part view, and the view says what it is. */
import { equal, test } from '@yaks/testing'
import { loadVocab } from '@yaks/vocab'
import { described, resolve } from './mod.ts'
import { views } from './views.ts'

let vocab = loadVocab([])

test('every entity has a Part view, which describes itself', () => {
  let b = { entity: { eid: '6f1d2c3a-0000-4000-8000-000000000001' }, Task: {} }
  equal(resolve(views, b, 'Part', vocab)?.view, 'Part')
  equal(resolve(views, b, 'Conversation.Part', vocab)?.view, 'Part')
  equal(described(views, 'Part')[0].description.length > 0, true)
})
