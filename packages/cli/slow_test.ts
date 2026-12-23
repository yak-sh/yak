import { equal, test, throws } from '@yaks/testing'
import { slow } from './slow.ts'

test('a completed command over a second reports by name and keeps its answer', async () => {
  let sent: unknown[] = []
  let tell = (name: string, ms: number) => {
    sent.push([name, ms])
    return Promise.resolve()
  }
  for (let ms of [999, 1000, 1001]) {
    equal(await slow('graph_show', () => Promise.resolve(0), tell, () => ms), 0)
  }
  equal(sent, [['graph_show', 1001]])
})

test('a reporting failure does not replace the command failure', async () => {
  await throws(
    () =>
      slow(
        'graph_show',
        () => Promise.reject(new Error('command failed')),
        () => Promise.reject(new Error('report failed')),
        () => 1001,
      ),
    'command failed',
  )
})
