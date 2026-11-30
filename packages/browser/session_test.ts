import { clock, equal, test } from '@yaks/testing'
import { CONNECT, OPEN, openSession } from './session.ts'

test('a timed-out connection is released and replaced within the opening deadline', async () => {
  let time = clock()
  let entered = Promise.withResolvers<void>()
  let calls: string[] = []
  let reports: unknown[] = []
  let attempts = 0
  let opening = openSession(
    {
      acquire: () => Promise.resolve(String(++attempts)),
      connect: (id, signal) => {
        calls.push('connect ' + id)
        if (id == '2') return Promise.resolve(id)
        entered.resolve()
        return new Promise((_resolve, reject) =>
          signal.addEventListener('abort', () => reject(signal.reason), {
            once: true,
          })
        )
      },
      release: (id) => {
        calls.push('release ' + id)
        return Promise.resolve()
      },
    },
    time.now() + OPEN,
    time,
    {
      hold: () => {},
      report: (error) => reports.push(error),
    },
  )
  await entered.promise
  await time.advance(CONNECT)
  let opened = await opening
  equal(opened.browser, '2')
  await opened.close()
  equal(calls, ['connect 1', 'release 1', 'connect 2', 'release 2'])
  equal(reports, [])
  equal(time.pending(), 0)
})
