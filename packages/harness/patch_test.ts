// A session's saves run one at a time, so two tool calls that end together
// never stage the checkout at once; a save that failed lets the next run.
import { equal, test } from '@yaks/testing'
import { serial } from './patch.ts'

test('a session’s saves never overlap, and a failed one lets the next run', async () => {
  let running = 0, most = 0
  let save = (fail = false) =>
    serial('session', async () => {
      most = Math.max(most, ++running)
      await new Promise((r) => setTimeout(r, 5))
      running--
      if (fail) throw new Error('git add failed')
      return 'saved'
    })
  let answers = await Promise.allSettled([save(), save(true), save()])
  equal(most, 1)
  equal(answers.map((a) => a.status), ['fulfilled', 'rejected', 'fulfilled'])
})

test('two sessions save at once', async () => {
  let running = 0, most = 0
  let save = (session: string) =>
    serial(session, async () => {
      most = Math.max(most, ++running)
      await new Promise((r) => setTimeout(r, 5))
      running--
    })
  await Promise.all([save('one'), save('two')])
  equal(most, 2)
})
