import { equal, test } from '@yaks/testing'
import { held, page } from './trash_fixture_test.ts'

test('the trash lists apps, domains and numbers with Restore, a number with its price, and the way out of each it holds', () => {
  let at = page(
    held([
      { item: 'a1', kind: 'app', name: 'Notes' },
      { item: 'd1', kind: 'domain', name: 'ada.test' },
      { item: 'n1', kind: 'number', name: '269-555-0142', monthly: '$1.15' },
    ]),
  )
  equal(
    [...at.querySelectorAll('[data-restore]')].map((b) =>
      b.getAttribute('data-restore')
    ),
    ['a1', 'd1', 'n1'],
  )
  equal(
    [...at.querySelectorAll('.Rows_Meta')].map((row) =>
      row.textContent!.split(' · ')[0]
    ),
    ['App', 'Domain', 'Phone number'],
  )
  equal(at.textContent!.includes('$1.15 per month'), true)
  equal(
    [...at.querySelectorAll('a[href*="/confirm/"]')].map((a) =>
      a.getAttribute('href')
    ),
    [
      'https://yaks.app/space/ada/confirm/domainerase/d1',
      'https://yaks.app/space/ada/confirm/numbererase/n1',
    ],
  )
  equal(
    page().textContent!.includes('Trash is empty'),
    true,
  )
})

let phoneTerms = 'Numbers stop taking calls and texts'
test('Trash explains what happens to removed phone numbers only while one is there', () => {
  equal(page().textContent!.includes(phoneTerms), false)
  equal(
    page(held([{ item: 'a1', kind: 'app', name: 'Notes' }])).textContent!
      .includes(phoneTerms),
    false,
  )
  equal(
    page(held([{ item: 'n1', kind: 'number', name: '269-555-0142' }]))
      .textContent!.includes(phoneTerms),
    true,
  )
})
