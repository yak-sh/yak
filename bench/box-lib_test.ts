import { equal, ok, test } from '@yaks/testing'
import { channel } from '@yaks/trace'
import { boxPlan, collector } from './box-lib.ts'

test('box trace samples keep each span CPU interval across nested work', () => {
  let cpu = 0
  let events = collector(() => {
    let start = cpu
    return () => ({ value: 0, cpu: cpu - start })
  })
  let trace = channel({})
  let stop = trace.subscribe(events.add)
  let outer = trace.begin({ kind: 'phase', name: 'outer' })!
  cpu += 3
  let inner = trace.begin({ kind: 'phase', name: 'inner', parent: outer.id })!
  cpu += 7
  inner.end()
  cpu += 2
  outer.end()
  stop()
  equal(events.take().map(({ name, cpu }) => ({ name, cpu })), [
    { name: 'outer', cpu: 12 },
    { name: 'inner', cpu: 7 },
  ])
  equal(events.take(), [])
})

test('read-only CLI and startup select no write cases or seed', () => {
  let plan = boxPlan(['cli', 'startup'], 'T-1', 'target', false)
  equal(plan.seed, false)
  equal(plan.cliWrites, false)
  ok(plan.commands.some(([, argv]) => argv.join(' ') == 'graph show T-1'))
  equal(
    plan.commands.filter(([, argv]) =>
      argv[0] == 'comment' || argv[1] == 'apply'
    ),
    [],
  )
  ok(plan.probed.some(([name]) => name == 'read'))
  equal(plan.probed.some(([name]) => name == 'write'), false)
})

test('write sections and opted-in cases still seed the comment target', () => {
  let plan = boxPlan(['cli', 'startup'], 'T-1', 'target', true)
  equal(plan.seed, true)
  equal(plan.cliWrites, true)
  ok(plan.commands.some(([, argv]) => argv.includes('@BUNDLES100')))
  ok(
    plan.probed.some(([name, argv]) =>
      name == 'write' && argv.includes('target')
    ),
  )
  for (let section of ['rows', 'graph']) {
    equal(boxPlan([section], 'T-1', 'target', false).seed, true)
  }
  for (let section of ['db', 'door']) {
    equal(boxPlan([section], 'T-1', 'target', false).seed, false)
  }
})
