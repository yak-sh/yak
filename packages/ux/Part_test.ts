/** An unstored part is kept under the eid its entry and name derive. */
import { equal, test } from '@yaks/testing'
import { partEid } from './Part.ts'

test('an unstored part is kept under the eid its entry and name derive', () => {
  let a = partEid({ bundle: { Task: { title: 'x' } }, name: 'draft' })
  equal(a, partEid({ bundle: { Task: { title: 'x' } }, name: 'draft' }))
  equal(
    a == partEid({ bundle: { Task: { title: 'x' } }, name: 'other' }),
    false,
  )
  equal(
    /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/.test(a),
    true,
  )
})
