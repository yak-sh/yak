import { equal, test, throws } from '@yaks/testing'
import { slow } from './slow.ts'

test('a completed command over a second reports by name and keeps its answer', async () => {
  let sent: unknown[] = []
  let tell = (name: string, ms: number) => {
    sent.push([name, ms])
    return Promise.resolve()
  }
  for (let ms of [999, 1000, 1001]) {
    equal(
      await slow('graph_show', {}, () => Promise.resolve(0), tell, () => ms),
      0,
    )
  }
  equal(sent, [['graph_show', 1001]])
})

test('a reporting failure does not replace the command failure', async () => {
  await throws(
    () =>
      slow(
        'graph_show',
        {},
        () => Promise.reject(new Error('command failed')),
        () => Promise.reject(new Error('report failed')),
        () => 1001,
      ),
    'command failed',
  )
})

test('intentional waits complete without reporting slowness', async () => {
  let sent: string[] = []
  let tell = (name: string) => Promise.resolve(void sent.push(name))
  for (
    let [name, args] of [
      ['session_listen', { once: true }],
      ['session_wait', {}],
      ['session_peek', { follow: true }],
      ['session_peek', { follow: false }],
      ['session_spawn', { wait: true }],
      ['session_new', {}],
      ['session_send', {}],
      ['session_send', { wait: false }],
    ] as const
  ) {
    equal(await slow(name, args, () => Promise.resolve(7), tell, () => 1250), 7)
  }
  equal(sent, ['session_peek', 'session_send'])
})
