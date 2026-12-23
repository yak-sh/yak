// What `aside` puts out of sight, over rows its own queries pick out
// (@yaks/match), as a page's replica answers them.
import { kernelDoc } from '@yaks/kernel'
import type { Bundle } from '@yaks/graph'
import { matcher } from '@yaks/match'
import { equal, test } from '@yaks/testing'
import { loadVocab } from '@yaks/vocab'
import { docs as wake } from '@yaks/wake/vocab'
import { notifyDoc } from './vocab.ts'
import { aside } from './views.ts'

let vocab = loadVocab([kernelDoc, notifyDoc, ...wake])
let day = (n: number) => `2026-01-0${n}T00:00:00.000Z`

let io = (rows: Bundle[]) => ({
  ask: (asks: Record<string, string>) =>
    Object.fromEntries(
      Object.entries(asks).map((
        [name, line],
      ) => [name, { rows: matcher(line, vocab)(rows), ready: true }]),
    ),
})

let row = (eid: string, comps: Omit<Bundle, 'entity'> = {}): Bundle => ({
  entity: { eid },
  created: { at: day(1) },
  ...comps,
})
let mine = (target: string, mark: Omit<Bundle, 'entity'>, actor = 'ada') =>
  row(`${actor}-${target}`, { subscription: { actor, target }, ...mark })
let put = (target: string) => mine(target, { archived: { at: day(3) } })

test('an archived one stays away until something new happens on it', () => {
  let rows = [
    ...['quiet', 'older', 'said', 'nudged', 'stuck', 'woke'].flatMap(
      (eid) => [put(eid)],
    ),
    row('quiet'),
    row('older'),
    row('said'),
    row('nudged'),
    row('stuck', { blocked: { since: day(4) } }),
    row('woke', { resurfaced: { at: day(4) } }),
    row('c1', { comment: { target: 'older' }, created: { at: day(2) } }),
    row('c2', { comment: { target: 'said' }, created: { at: day(4) } }),
    row('k1', { knock: { target: 'nudged' }, created: { at: day(4) } }),
  ]
  equal(
    [...aside.away(io(rows), 'ada', Date.parse(day(5)))!].sort(),
    ['older', 'quiet'],
  )
})

test('a snoozed one is away until its time, for its own person', () => {
  let rows = [
    mine('later', { snoozed: { until: day(6) } }),
    mine('due', { snoozed: { until: day(4) } }),
    mine('theirs', { archived: { at: day(3) } }, 'bo'),
    // Pressed just now: the server has not stamped it.
    mine('fresh', { archived: {} }),
  ]
  equal(
    [...aside.away(io(rows), 'ada', Date.parse(day(5)))!].sort(),
    ['fresh', 'later'],
  )
})

test('a second archive writes a new stamp on the same subscription', () => {
  let rows = [put('note')]
  let had = aside.held(io(rows), 'ada', ['note']).get('note')
  equal(aside.archive('ada', 'note', had), [
    { entity: { eid: 'ada-note' }, archived: null },
    { entity: { eid: 'ada-note' }, archived: {} },
  ])
})
