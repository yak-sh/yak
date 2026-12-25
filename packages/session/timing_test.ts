import { test } from '@yaks/testing'
import { assertEquals } from '@std/assert'
import { duration, took, toolTiming } from './timing.ts'
import { project } from './project.ts'

test('wall-clock formats quick and slow calls alike', () => {
  assertEquals(duration(12.3), '12ms')
  assertEquals(duration(999), '999ms')
  assertEquals(took('', 850), 'took 850ms')
  assertEquals(duration(90_000), '1m30s')
  assertEquals(duration(60_000), '1m0s')
  assertEquals(duration(252_000), '4m12s')
  assertEquals(took('', 60_000), 'took 1m0s')
  assertEquals(took('failed', 61_000), 'failed\ntook 1m1s')
  assertEquals(
    took('', 12_000, { waited: 20_000, locked: 999, late: 8_000 }),
    'took 12s (20s waiting to start before that, 8s of it while its thread was busy)',
  )
})

test('tool account sums measured calls once, ranks three, and ignores old results', () => {
  let calls = [90_000, 78_000, 551_000, 113_000].flatMap((ms, i) => [
    { eid: `c${i}`, comps: { bash: { command: `gate ${i}` } } },
    { eid: `r${i}`, comps: { result: { call: `c${i}`, ms } } },
  ])
  assertEquals(
    toolTiming([...calls, calls[1], {
      eid: 'old',
      comps: { result: { call: 'unmeasured' } },
    }]),
    [
      'Tool wall-clock: 13m52s (sum of 4 measured calls; parallel waits add).',
      'Slowest commands/tools:',
      '- 9m11s — gate 2',
      '- 1m53s — gate 3',
      '- 1m30s — gate 0',
    ].join('\n'),
  )
  assertEquals(toolTiming([]), '')
})

test('portable timing survives result bounding without changing raw JSON', () => {
  let entries = [
    { entity: { eid: 'call' }, call: { id: 'provider-call', to: 'tool' } },
    {
      entity: { eid: 'result' },
      result: { call: 'call', ms: 252_000 },
      content: { body: '{"ok":true}' },
    },
  ]
  let items = project(
    entries,
    entries,
    new Map(),
    { results: new Map([['result', 'bounded preview']]) },
  )
  assertEquals(items.at(-1), {
    kind: 'result',
    id: 'provider-call',
    output: 'From the tool (call provider-call):\nbounded preview\ntook 4m12s',
  })
  assertEquals(entries[1].content?.body, '{"ok":true}')
})
