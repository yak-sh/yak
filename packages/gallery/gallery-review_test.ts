// A review decides only the submission and version that was shown.
import { equal, test } from '@yaks/testing'
import { decision, pending, submission, unlike } from './gallery-review.ts'

let at = new Date('2026-09-22T00:00:00Z')
let shared = pending(
  { eid: 'a1', published: { version: 1 } } as Parameters<typeof pending>[0],
  at,
)
let shown = submission(shared)!
let now = (published: number, asked = shown.asked, eid = 'a1') =>
  ({
    eid,
    published: { version: published },
    gallery: { askedAt: asked, listedAt: '' },
  }) as typeof shared

test('a decision stands only on the submission that was shown', () => {
  equal(unlike(shared, shown), null)
  equal(
    [
      unlike(now(2), shown),
      unlike(now(1, '2026-09-23T00:00:00Z'), shown),
      unlike(now(1, ''), shown),
      unlike(now(1, shown.asked, 'b2'), shown),
    ].map((why) => !!why),
    [true, true, true, true],
  )
})

test('approving lists the app and declining clears the ask, by who decided', () => {
  let word = (approve: boolean) =>
    decision(shared, approve, { by: 'jeff', via: 's1' }, 'r', at)
      .gallery as Record<string, unknown>
  let { listed_at, decision: said, by, via, reason } = word(true)
  equal([!!listed_at, said, by, via, reason], [
    true,
    'approved',
    'jeff',
    's1',
    'r',
  ])
  let no = word(false)
  equal([no.listed_at, no.asked_at, no.decision], [null, null, 'declined'])
})
