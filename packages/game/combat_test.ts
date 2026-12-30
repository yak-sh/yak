// Critical hits, armour and life ledgers compute from a game's values.
import { equal, test } from '@yaks/testing'
import { blow, countered, fallOf, hpOf, through } from './combat.ts'
import { spent, type Token } from './status.ts'

test('blows and armour use the supplied game tuning', () => {
  let rules = {
    sure: false,
    luck: 0,
    greatAt: .88,
    greatScale: 1.8,
    spread: .2,
  }
  equal(blow(20, .05, rules), { dmg: 20, great: false })
  equal(blow(20, .05, { ...rules, sure: true }), { dmg: 36, great: true })
  equal(blow(20, .85, { ...rules, luck: .1 }).great, true)
  equal(blow(20, .5, { ...rules, spread: 0, greatAt: .4, greatScale: 3 }), {
    dmg: 60,
    great: true,
  })
  equal([0, 10, 30].map((n) => through(20, n, 5, 1)), [20, 13, 8])
  equal(through(20, 10, 10, 0), 10)
  equal(through(0, 10, 10, 0), 0)
  equal(through(0, 10, 5, 1), 1)
})

test('duplicate falls collapse until the next life, including dynamic respawns', () => {
  let rows = [{ at: 4000 }, { at: 1000 }, { at: 1200 }]
  equal(fallOf(rows, 20, 10000), { down: true, fell: 1000 })
  equal(rows[0].at, 4000)
  equal(fallOf(rows, 20, 21000), { down: false, fell: 1000 })
  equal(fallOf([...rows, { at: 21000 }], 20, 21000), {
    down: true,
    fell: 21000,
  })
  equal(fallOf([], 20, 0), { down: false, fell: 0 })
  equal(fallOf(rows, () => 30, 30000).down, true)
  equal(fallOf(rows, () => 30, 31000).down, false)
})

test('health counts all damage only in the target life and floors at zero', () => {
  let dealt = [
    { foe: 'a', life: 5, dmg: 10 },
    { foe: 'a', life: 5, dmg: 4 },
    { foe: 'b', life: 5, dmg: 100 },
    { foe: 'a', life: 4, dmg: 100 },
  ]
  equal(hpOf('a', 32, 5, dealt), 18)
  equal(hpOf('a', 32, 6, dealt), 32)
  equal(hpOf('a', 10, 5, dealt), 0)
})

let brace = { id: 'brace-1', holder: 'ana', life: 0, from: 1000, until: 1500 }
let bitten = (held: Token[], at: number, guard = brace) =>
  countered(held, guard, { holder: 'ana', life: 0, at }, 'counter', 1600)
let ring = (held: Token[], cast: string, at: number) =>
  spent(held, { holder: 'ana', life: 0, kind: 'counter', cast, at })

test('only a bite landing while the guard is up earns a counter', () => {
  equal([999, 1000, 1499, 1500].map((at) => bitten([], at).length), [
    0,
    1,
    1,
    0,
  ])
  let bite = { holder: 'ana', life: 0, at: 1200 }
  equal(countered([], brace, { ...bite, holder: 'bo' }, 'counter', 1600), [])
  equal(countered([], brace, { ...bite, life: 1 }, 'counter', 1600), [])
})

test('simultaneous and later bites in one guard earn one counter, in any order', () => {
  let one = bitten([], 1100)
  equal(bitten(bitten(one, 1100), 1400), one)
  equal(bitten(bitten([], 1400), 1100), one)
  let used = ring(one, 'bell-1', 1200).held
  equal(ring(bitten(used, 1300), 'bell-2', 1350).token, undefined)
})

test('one cast spends the counter once for every victim', () => {
  let first = ring(bitten([], 1100), 'bell-1', 2600)
  equal(first.token?.cast, 'bell-1')
  // The same cast reaches a farther victim after the token would have expired.
  equal(ring(first.held, 'bell-1', 2800).token, first.token)
  equal(ring(first.held, 'bell-2', 2600).token, undefined)
})

test('a counter answers only hits after its bite and before it expires', () => {
  let held = bitten([], 1100)
  equal(
    [1099, 1100, 2699, 2700].map((at) => !!ring(held, 'bell-1', at).token),
    [false, true, true, false],
  )
  let hit = { holder: 'ana', life: 0, kind: 'counter', cast: 'b', at: 1200 }
  for (let other of [{ holder: 'bo' }, { life: 1 }, { kind: 'bleed' }]) {
    equal(spent(held, { ...hit, ...other }), { held })
  }
})

test('a second guard renews the counter without stacking or feeding an old cast', () => {
  let again = { ...brace, id: 'brace-2', from: 2000, until: 2500 }
  let renewed = bitten(bitten([], 1100), 2100, again)
  equal(renewed.map((t) => t.id), ['brace-2'])
  let first = ring(bitten([], 1100), 'bell-1', 1200)
  let both = bitten(first.held, 2100, again)
  equal(ring(both, 'bell-1', 2200).token?.id, 'brace-1')
  equal(ring(both, 'bell-2', 2200).token?.id, 'brace-2')
})
