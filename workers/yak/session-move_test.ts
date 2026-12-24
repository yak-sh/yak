// The mover rewrites a session row from before `sending` on its own eid.
import { equal, test } from '@yaks/testing'
import { sessionMove } from './session-move.ts'

test('the core mover consumes source-only selections without creating empty using', () => {
  let [patch] = sessionMove().move({
    entity: { eid: 'source' },
    using: { instructions: 'base', tools: [] },
  })
  equal(patch.using, null)
  equal(patch.sending, { instructions: 'base', tools: [] })
})
