import { equal, ok, test } from '@yaks/testing'
import { resume, selfEid } from './self.ts'

test('a process resumed from a snapshot is a run of its own', () => {
  let built = selfEid()
  equal(selfEid(), built)
  resume()
  ok(selfEid() != built)
})
