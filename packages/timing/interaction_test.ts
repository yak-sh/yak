import { equal, test } from '@yaks/testing'
import type { Bundle } from '@yaks/graph'
import {
  type Batch,
  interactionRows,
  interactionSummary,
  type Open,
  type Point,
} from './interaction.ts'

let at = Date.parse('2026-12-08T12:00:30Z')
let open: Open = {
  source: 'cold',
  picture: false,
  device: 'desktop',
  installed: false,
  paint: 500,
  usable: 700,
  settled: 2500,
  moved: 2,
  server: 100,
  estimated: false,
}
let press = (target: string, ms: number, settled?: number, moved?: number) =>
  ({
    page: 'dashboard',
    target,
    ms,
    input: 0,
    server: 0,
    script: ms,
    render: 0,
    ...settled == null ? {} : { settled },
    ...moved ? { moved } : {},
  }) as Point
let rows = (batch: Omit<Batch, 'id' | 'at'>) =>
  interactionRows(
    { id: crypto.randomUUID(), at, ...batch },
    undefined,
    { page: 'operator' },
  ) as unknown as Bundle[]

test('an open nobody was looking at is counted apart from every milestone', () => {
  let unseen = rows({ points: [], open: { ...open, unseen: true } })
  equal(
    unseen.map((r) => (r.timing as { name: string }).name),
    ['operator → open cold desktop unseen'],
  )
  equal(interactionSummary(unseen).layout.n, 0)
})

test('a day’s summary counts page loads and switches to their final layout, apart from presses', () => {
  let summary = interactionSummary([
    ...rows({ points: [], open }),
    ...rows({
      points: [
        press('open-operator', 25, 1100, 4),
        press('open-tasks', 30, 30),
        press('menu', 12),
      ],
    }),
  ])
  equal(summary.layout, { n: 3, still: 1, total: 2500 + 1100 + 30 })
  equal([summary.n, summary.under16], [3, 1])
  equal(
    summary.kinds.map((k) => k.name).sort(),
    ['dashboard → menu', 'dashboard → open-operator', 'dashboard → open-tasks'],
  )
})
