import { equal, test } from '@yaks/testing'
import { caught } from '@yaks/client/caught'

test('a partial failure reaches the affected page tracker with its context', () => {
  let reports: unknown[][] = []
  let page = {
    [Symbol.for('yaks.report-caught')]: (...args: unknown[]) =>
      reports.push(args),
  }
  let cause = Error('file missing')
  caught(cause, 'folder drop', { kind: 'file' }, page)
  equal(reports, [[cause, 'folder drop', { kind: 'file' }]])
})
