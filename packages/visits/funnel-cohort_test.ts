// A cohort only admits linked events after a recorded visit, once per visitor.
import { equal, test } from '@yaks/testing'
import { cohortCounts, type CohortEvent } from './funnel-cohort.ts'

let visit = (browser: string, at: number): CohortEvent => ({
  step: 'home_loaded',
  browser,
  at,
})
let did = (person: string, step: string, at: number): CohortEvent => ({
  person,
  step,
  at,
})
let span = { previous: 0, since: 10, until: 20, covered: 0 }

test('each bar counts only new visitors who also reached every earlier milestone', () => {
  let got = cohortCounts(
    [
      visit('browser-a', 10),
      visit('browser-a', 11),
      visit('second-browser-a', 12),
      { step: 'click', browser: 'browser-a', at: 11 },
      did('a', 'signup', 12),
      did('a', 'first_app', 13),
      did('a', 'plan_payment', 14),
      did('a', 'plan_payment', 15),
      visit('browser-b', 16),
      did('b', 'first_app', 17),
      did('b', 'signup', 18),
      did('b', 'started', 19),
      did('b', 'plan_payment', 9),
      visit('browser-c', 16),
      did('c', 'first_app', 17),
      did('no-visit', 'started', 14),
      did('no-visit', 'first_app', 16),
      did('a', 'returned', 19),
    ],
    new Map([
      ['browser-a', 'a'],
      ['second-browser-a', 'a'],
      ['browser-b', 'b'],
      ['browser-c', 'c'],
    ]),
    span,
  )
  equal(got.current, {
    home_loaded: 3,
    started: 2,
    first_app: 2,
    signup: 2,
    plan_payment: 1,
  })
  equal(got.returning, 0)
})

test('the comparison belongs to its own window and older visitors count separately', () => {
  let got = cohortCounts(
    [
      visit('b', 2),
      visit('b', 11),
      visit('b', 12),
      did('a', 'started', 9),
      did('a', 'first_app', 11),
      did('older-account', 'returned', 12),
      did('older-account', 'returned', 13),
      visit('later', 20),
    ],
    new Map([['b', 'a']]),
    span,
  )
  equal(got.previous, {
    home_loaded: 1,
    started: 1,
    first_app: 0,
    signup: 0,
    plan_payment: 0,
  })
  equal(got.returning, 2)
  equal(got.current.home_loaded, 0)
  let partial = cohortCounts([], new Map(), { ...span, covered: 11 })
  equal([partial.partial, partial.previous], [true, undefined])
})
