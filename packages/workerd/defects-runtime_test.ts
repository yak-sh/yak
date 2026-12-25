// What a kill's report says the isolate was running.
import { equal, test } from '@yaks/testing'
import { holding } from './defects-runtime.ts'

test('a kill names the work that loaded the most first, and each object once', () => {
  let mib = 1024 * 1024
  equal(
    holding([
      { object: 'ada', name: 'alarm drain', ms: 9000, bytes: 0 },
      { object: 'bob', name: 'frame', ms: 5, bytes: 2 * mib },
      { object: 'ada', name: 'session_run', ms: 40, bytes: 31.5 * mib },
    ]),
    'ada: session_run 40ms 31.5MiB, alarm drain 9000ms 0.0MiB; ' +
      'bob: frame 5ms 2.0MiB',
  )
  equal(holding([]), undefined)
})
