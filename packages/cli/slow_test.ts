import { measure, measured } from '@yaks/tools/measurements'
import { equal, test, throws } from '@yaks/testing'
import { shortLived, slow } from './slow.ts'

test('only short-lived graph tools use completion-time telemetry', () => {
  equal(shortLived({}), true)
  equal(shortLived({ roles: ['graph'] }), true)
  equal(shortLived({ roles: ['web'] }), false)
  equal(shortLived({ longRunning: true }), false)
})

// A clock that reads each value in turn: the start, then the end.
let ticks = (...at: number[]) => () => at.shift()!

test('a completed command over a second reports by name and keeps its answer', async () => {
  let sent: unknown[] = []
  let tell = (name: string, ms: number) => {
    sent.push([name, ms])
    return Promise.resolve()
  }
  for (let ms of [999, 1000, 1001]) {
    equal(
      await slow(
        'graph_show',
        {},
        () => Promise.resolve(0),
        tell,
        ticks(5000, 5000 + ms),
      ),
      0,
    )
  }
  equal(sent, [['graph_show', 1001]])
})

test('slow reports carry only their own command measurements', async () => {
  let sent: unknown[] = []
  let run = (entries: number) =>
    slow(
      'session_manage',
      { args: { summary: 'private transcript text' } },
      async () => {
        await measured('caught_ms', () => Promise.resolve(), ticks(0, 125))
        await measured('context_call_ms', async () => {
          await Promise.resolve()
          measure('transcript_entries', entries)
        }, ticks(125, 900))
        return entries
      },
      (name, ms, measurements) =>
        Promise.resolve(
          void sent.push({
            ...measurements,
            command: name,
            ms,
          }),
        ),
      ticks(0, 1100),
    )
  equal(await Promise.all([run(0), run(42)]), [0, 42])
  equal(
    sent,
    [0, 42].map((transcript_entries) => ({
      command: 'session_manage',
      ms: 1100,
      caught_ms: 125,
      context_call_ms: 775,
      transcript_entries,
    })),
  )
})

test('a command is timed from its own start, not from process start', async () => {
  let sent: unknown[] = []
  let tell = (name: string, ms: number) => {
    sent.push([name, ms])
    return Promise.resolve()
  }
  // The process has run for 60 s; the command takes 200 ms.
  equal(
    await slow(
      'graph_show',
      {},
      () => Promise.resolve(0),
      tell,
      ticks(60_000, 60_200),
    ),
    0,
  )
  equal(sent, [])
})

test('a reporting failure does not replace the command failure', async () => {
  await throws(
    () =>
      slow(
        'graph_show',
        {},
        () => Promise.reject(new Error('command failed')),
        () => Promise.reject(new Error('report failed')),
        ticks(0, 1001),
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
      ['admin_support', { thread: 'support-thread' }],
      ['admin_logs', { since: '10m', match: '/api' }],
      ['admin_errors', {}],
      ['image_draw', { prompt: 'a picture', out: '/tmp/picture.png' }],
    ] as const
  ) {
    equal(
      await slow(name, args, () => Promise.resolve(7), tell, ticks(0, 1250)),
      7,
    )
  }
  equal(sent, ['session_peek', 'session_send'])
})

test('a deploy check polling for a commit to go live may wait', async () => {
  let sent: unknown[] = []
  let tell = (name: string, ms: number) => {
    sent.push([name, ms])
    return Promise.resolve()
  }
  equal(
    await slow(
      'admin_deploys',
      { live: 'de343e7b01433ffd9cbd56e92249718a5f37d5ae' },
      () => Promise.resolve(0),
      tell,
      ticks(0, 205_000),
    ),
    0,
  )
  equal(sent, [])
})

test('a deploy history read over a second still reports', async () => {
  let sent: unknown[] = []
  let tell = (name: string, ms: number) => {
    sent.push([name, ms])
    return Promise.resolve()
  }
  equal(
    await slow(
      'admin_deploys',
      {},
      () => Promise.resolve(0),
      tell,
      ticks(0, 5000),
    ),
    0,
  )
  equal(sent, [['admin_deploys', 5000]])
})

test('a remote store query is not reported as a slow command', async () => {
  let sent: unknown[] = []
  let tell = (name: string, ms: number) => {
    sent.push([name, ms])
    return Promise.resolve()
  }
  equal(
    await slow(
      'admin_query',
      { where: 'app' },
      () => Promise.resolve(0),
      tell,
      ticks(0, 5000),
    ),
    0,
  )
  equal(sent, [])
})

test('a fast tool still reports when launcher and discovery take it over a second', async () => {
  let elapsed: number[] = []
  await slow(
    'graph_show',
    {},
    () => Promise.resolve(0),
    (_, ms) => Promise.resolve(void elapsed.push(ms)),
    ticks(600, 1200),
    0,
  )
  equal(elapsed, [1200])
})
