import { equal, ok, test } from '@yaks/testing'
import { noted } from './app-report.ts'
import type { Bundle } from '@yaks/graph'
import { grouped } from './group.ts'
import { comp } from './model.ts'

test('an app report names its platform mirror even when the tracker fault keys differ', async () => {
  let rows: Bundle[] = []
  await noted({
    request: 'page /site/',
    message: 'app returned an error',
    workerStatus: 502,
  }, {
    app: { eid: crypto.randomUUID(), slug: 'site' },
    space: { eid: crypto.randomUUID(), slug: 'ada' },
    deliver: (batch) => {
      rows.push(batch[0])
    },
  })
  equal(rows.length, 2)
  let [, own] = grouped(rows[0], undefined, [])
  let [, mirror] = grouped(rows[1], undefined, [])
  equal(comp(own, 'bug').mirror, mirror.entity.eid)
  ok(comp(own, 'bug').fault != comp(mirror, 'bug').fault)
  equal(comp(mirror, 'bug').mirror, undefined)
})
