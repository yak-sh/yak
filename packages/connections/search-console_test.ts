import { test } from '@yaks/testing'
import { assertEquals } from '@std/assert'
import { propertyOf, statsBody } from './search-console.ts'

test('a property and the query Google is asked', () => {
  for (
    let [site, property] of [
      ['yaks.app', 'sc-domain:yaks.app'],
      ['sc-domain:yak.sh', 'sc-domain:yak.sh'],
      ['https://yak.sh/', 'https://yak.sh/'],
    ]
  ) assertEquals(propertyOf(site), property)
  assertEquals(
    statsBody(
      { dims: ['page', 'query'], days: 7, query: 'web apps' },
      10,
      new Date('2026-11-15T12:00:00Z'),
    ),
    {
      startDate: '2026-11-08',
      endDate: '2026-11-15',
      dimensions: ['page', 'query'],
      rowLimit: 10,
      dimensionFilterGroups: [{
        filters: [{
          dimension: 'query',
          operator: 'contains',
          expression: 'web apps',
        }],
      }],
    },
  )
})
