/** A check that ran on the run machine answers as it did there, and the box's
 * load decides only for one that ran on the box. */
import { equal, test } from '@yaks/testing'
import { answer, away, placed, type Send } from './away.ts'
import type { Outcome } from './monitor.ts'

let machine =
  (code: number | undefined, ...chunks: string[]): Send => async (_, write) => {
    for (let chunk of chunks) await write(new TextEncoder().encode(chunk))
    return code
  }
let ask = (send: Send) => away('s', send, () => Promise.resolve())

test('the outcome is read from what the machine printed, however it arrives', async () => {
  let line = answer({ verdict: 'inconclusive' })
  equal(
    await ask(machine(0, 'round 1\n' + line.slice(0, 9), line.slice(9) + '\n')),
    { verdict: 'inconclusive' },
  )
})

test('a run that answered nothing is a failure; one that ran nowhere or was interrupted is not', async () => {
  equal(await ask(machine(1, 'error: no such suite\n')), {
    verdict: 'failed',
    error: 'error: no such suite',
  })
  equal(await ask(machine(0)), { verdict: 'failed', error: 'exit 0' })
  equal(await ask(machine(undefined)), undefined)
  equal(await ask(machine(130)), { verdict: 'deferred' })
})

test('a busy box stops only the checks that would run on it', async () => {
  let ran: string[] = []
  let monitor = (there: Outcome | undefined, busy: boolean) =>
    placed({
      away: () => Promise.resolve(there),
      here: (suite) => {
        ran.push(suite)
        return Promise.resolve({ verdict: 'inconclusive' })
      },
      loaded: () => Promise.resolve(busy),
    })
  let remote = monitor({ verdict: 'failed', error: 'broken' }, true)
  equal(await remote.check('a'), { verdict: 'failed', error: 'broken' })
  equal(await remote.loaded(), false)
  let crowded = monitor(undefined, true)
  equal(await crowded.check('b'), { verdict: 'loaded' })
  equal(await crowded.loaded(), true)
  equal(await monitor(undefined, false).check('c'), {
    verdict: 'inconclusive',
  })
  equal(ran, ['c'])
})
