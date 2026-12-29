import { equal, test } from '@yaks/testing'
import { workFor } from './feature-work.ts'

let slugs = (say: string) => workFor(say).map((w) => w.slug)

test('a request about an app sits beside that app', () => {
  equal(
    slugs('Remove the old bookkeeper permission from the budget app.'),
    ['budget'],
  )
  equal(slugs('Let the back office change the shop app’s current orders.'), [
    'office',
    'shop',
  ])
})

test('a request to make an app finds none already made', () => {
  equal(slugs('Make a budget app for our office. Hide the salary rows.'), [])
  equal(slugs('Our church needs a ministry hub with a retreat page.'), [])
})

test('a request about a page it does not name still has one', () => {
  equal(slugs('Make a compact trash-symbol control.').length, 1)
})
