// A turn that met a silent store is taken again, past a five-minute outage.
import { backoff } from '@yaks/fp'
import { answeredBody } from '@yaks/store/meta'
import { equal, test } from '@yaks/testing'
import { missed } from '../effects/run.ts'
import session from '../session/vocab.json' with { type: 'json' }
import { passing } from './operator-passing.ts'

// As the Store's door answers it (@yaks/store/door).
let silent = () => {
  let body = { error: 'StoreTimeout', message: 'The Store is taking longer.' }
  return answeredBody(
    Response.json(body, { status: 504 }),
    JSON.stringify(body),
  )
}

test('a turn whose store stays silent is taken again for over five minutes, then ends', () => {
  let limit = (session as unknown as {
    $defs: Record<string, { tries: number }>
  }).$defs.session_run.tries
  let now = 0, tries = 1
  for (;; tries++) {
    let { last, patch } = missed({
      tries,
      limit,
      error: 'silent',
      hint: passing(silent(), () => 0)!.retry,
      now,
      wait: backoff,
    })
    if (last) break
    now = Date.parse(String(patch.next))
  }
  equal([tries, now > 5 * 60_000], [limit, true])
})

test('an overloaded store is asked again soon, and a defect stands', () => {
  let busy = Object.assign(new Error('busy'), { overloaded: true })
  equal(passing(busy, () => 0)?.retry, { after: 1000 })
  equal(passing(new TypeError('no such thing')), undefined)
})
