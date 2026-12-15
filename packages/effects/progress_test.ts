import { equal, test } from '@yaks/testing'
import { part, progress } from '@yaks/effects/progress'

let words = {
  kept: 'Draft saved.',
  pending: 'Sending.',
  waiting: 'Waiting for mail access.',
  retrying: 'We’ll try sending again.',
  failed: 'Check your sent folder before trying again.',
  done: 'Sent.',
}
let error = 'Provider details with account information'
let next = new Date(1000).toISOString()

test('a deferred run names the dependency without exposing the worker record', () => {
  let run = {
    next,
    error,
    waiting: 'private account',
    before: { address: 'private' },
  }
  equal(progress(run, words), {
    state: 'waiting',
    message: 'Draft saved. Waiting for mail access.',
    next,
  })
})

test('a retry promise ends when claimed and never survives a terminal result', () => {
  equal(progress({ error, next }, words), {
    state: 'retrying',
    message: 'Draft saved. We’ll try sending again.',
    next,
  })
  equal(progress({ error, state: 'pending', attempts: 2 }, words), {
    state: 'pending',
    message: 'Draft saved. Sending.',
  })
  equal(progress({ state: 'failed', next, error }, words), {
    state: 'failed',
    message: 'Draft saved. Check your sent folder before trying again.',
  })
  equal(progress({ state: 'done', next, error }, words), {
    state: 'done',
    message: 'Sent.',
  })
})

test('a failed part reports locally and leaves successful empty reads intact', async () => {
  let reports: unknown[] = []
  let report = (cause: unknown) => reports.push(cause)
  equal(
    await Promise.all([
      part(() => Promise.resolve([]), report),
      part(() => Promise.reject(error), report),
      part(() => {
        throw error
      }, report),
    ]),
    [{ ok: true, value: [] }, { ok: false }, { ok: false }],
  )
  equal(reports, [error, error])
})
