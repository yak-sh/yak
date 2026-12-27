import { equal, test } from '@yaks/testing'
import { allowance, includedOf, monthSpan, quote } from './pace.ts'

let MIN = 60_000
// A month of 100 minutes, so the arithmetic reads plainly: 100 included, 75 of
// it paced (a 25% reserve left alone), rising evenly.
let span = { start: 0, end: 100 * MIN }
let pace = (spent = 0, held = 0) => ({ included: 100, spent, held, ...span })
let mid = 50 * MIN

test('the pace rises evenly through the month, from nothing to its full share', () => {
  equal(allowance(pace(), 0), 0)
  equal(allowance(pace(), mid), 37.5)
  equal(allowance(pace(), span.end - 1), 75 * (1 - 1 / (100 * MIN)))
  equal(allowance(pace(), span.end), 75)
  equal(allowance(pace(), span.end + MIN), 75)
})

test('a quote fits while spent and held stay within the pace, exact boundary included', () => {
  equal(quote(pace(), 37.5, mid), { fits: true, at: mid })
  equal(quote(pace(), 74.999, span.end - 1).fits, true)
  equal(quote(pace(), 75, span.end), { fits: false, at: null })
  equal(quote(pace(20), 17.5, mid), { fits: true, at: mid })
})

test('a quote that does not fit says the first instant it could', () => {
  equal(quote(pace(20), 18, mid), { fits: false, at: 3_040_000 })
  equal(quote(pace(0, 10), 27.6, mid).fits, false)
  equal(quote(pace(0, 0), 1, 0), { fits: false, at: 80_000 })
})

test('a quote the whole month cannot carry is never fitting this month', () => {
  equal(quote(pace(80), 1, mid), { fits: false, at: null })
  equal(quote(pace(), 76, span.end - 1), { fits: false, at: null })
})

test('a disabled pace or one with nothing included fits nothing', () => {
  equal(quote({ ...pace(), reduction: 'off' }, 1, mid), {
    fits: false,
    at: null,
  })
  equal(quote({ ...pace(), included: 0 }, 1, mid), { fits: false, at: null })
})

test('an owner reduction takes its share off the pace', () => {
  equal(allowance({ ...pace(), reduction: 0.5 }, span.end), 37.5)
  equal(quote({ ...pace(), reduction: 0.5 }, 38, span.end), {
    fits: false,
    at: null,
  })
})

test('the month is UTC and rolls over at its first instant', () => {
  equal(monthSpan(new Date('2026-12-01T00:00:00Z')), {
    start: Date.parse('2026-12-01T00:00:00Z'),
    end: Date.parse('2027-01-01T00:00:00Z'),
  })
  equal(
    monthSpan(new Date('2026-12-31T23:59:59.999Z')).start,
    Date.parse('2026-12-01T00:00:00Z'),
  )
  equal(monthSpan(new Date('2027-01-01T00:00:00Z')), {
    start: Date.parse('2027-01-01T00:00:00Z'),
    end: Date.parse('2027-02-01T00:00:00Z'),
  })
})

test('included dollars come from the plan, a set budget, a trial or a newcomer', () => {
  let at = new Date('2026-12-15T00:00:00Z')
  equal(
    includedOf({
      budget: 200,
      trialing: false,
      newcomer: false,
      tier: 'plus',
      freeMonthly: null,
    }, at),
    200,
  )
  equal(
    includedOf({
      budget: null,
      trialing: true,
      newcomer: false,
      tier: 'plus',
      freeMonthly: null,
    }, at),
    0,
  )
  equal(
    includedOf({
      budget: 50,
      trialing: false,
      newcomer: true,
      tier: null,
      freeMonthly: null,
    }, at),
    0,
  )
  equal(
    includedOf({
      budget: null,
      trialing: false,
      newcomer: false,
      tier: 'free',
      freeMonthly: 15,
    }, at),
    15,
  )
})
