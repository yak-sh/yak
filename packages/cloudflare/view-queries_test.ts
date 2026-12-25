import { analytics } from '@yaks/sql/analytics'
import { test } from '@yaks/testing'
import { assertEquals } from '@std/assert'
import { trailOf } from './view-queries.ts'

test('a browser trail sorts by its projected time before taking the first 200 pages', () => {
  assertEquals(
    analytics(trailOf('app', 'visitor')),
    'SELECT timestamp AS at, blob3 AS path, blob5 AS site, ' +
      'blob11 AS source, blob4 AS country FROM yak_views ' +
      "WHERE index1 IN ('app') AND timestamp >= NOW() - INTERVAL '90' DAY " +
      "AND blob6 = 'person' AND blob10 = 'visitor' ORDER BY at LIMIT 200",
  )
})
