import { equal, test } from '@yaks/testing'
import { assertRejects } from '@std/assert'
import { portLink } from '@yaks/sync/port'
import { encodeError } from '@yaks/threads/graph'
import { upkeepThread } from './upkeep_thread.ts'

let draining = await (async () => {
  let { port1, port2 } = new MessageChannel()
  let entered = Promise.withResolvers<unknown>()
  let finished = Promise.withResolvers<void>()
  let stopping = new AbortController()
  let ended = 0
  let errors: unknown[] = []
  let peer = portLink(port2, {
    receive: (method, value) => {
      if (method == 'stop') return finished.resolve()
      entered.resolve(value)
      return finished.promise
    },
  })
  let config = { db: 'graph.db', plugins: ['@yaks/journal'] }
  try {
    let running = upkeepThread(
      config,
      stopping.signal,
      (...e) => errors.push(e),
      () => Object.assign(port1, { terminate: () => ended++ }),
    )
    let sent = await entered.promise
    let before = ended
    let thrown = Object.assign(new Error('disk failure'), {
      statement: 'begin immediate',
    })
    await peer.request('analyze', encodeError(thrown))
    let [error, work] = errors[0] as [typeof thrown, string]
    stopping.abort()
    await running
    return {
      sent,
      config,
      before,
      ended,
      failure: [error.message, error.statement, error.stack == thrown.stack],
      work,
    }
  } finally {
    peer.close()
    port1.close()
    port2.close()
  }
})()

test('file upkeep runs beside its caller and drains its write before ending', () => {
  equal(draining.sent, draining.config)
  equal([draining.before, draining.ended], [0, 1])
  equal(draining.work, 'analyze')
  equal(draining.failure, ['disk failure', 'begin immediate', true])
})

let failing = await (async () => {
  let { port1, port2 } = new MessageChannel()
  let peer = portLink(port2, {
    receive: () => {
      throw new Error('cannot open')
    },
  })
  let ended = 0
  try {
    await assertRejects(
      () =>
        upkeepThread(
          {},
          new AbortController().signal,
          () => {},
          () =>
            Object.assign(port1, {
              terminate: () => ended++,
            }),
        ),
      Error,
      'cannot open',
    )
    return ended
  } finally {
    peer.close()
    port1.close()
    port2.close()
  }
})()

test('a failed upkeep thread rejects its duty and releases its transport', () => {
  equal(failing, 1)
})

test('stopped upkeep opens no connection', async () => {
  await upkeepThread({}, AbortSignal.abort(), () => {}, () => {
    throw new Error('opened after stop')
  })
})
