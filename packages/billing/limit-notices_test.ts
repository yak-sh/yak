import { equal, test } from '@yaks/testing'
import { owed, tellLimits } from './limit-notices.ts'
import { none } from './meter.ts'

let NOW = new Date('2026-12-01T12:00:00Z')
let space = {
  eid: 's',
  slug: 'ada',
  tier: 'plus' as const,
  budget: null,
  meter: {
    ...none(),
    month: '2026-12',
    bytes: 10 * 1024 ** 3,
    emails: 2500,
    models: 0,
    realtime: 0,
    seconds: 0,
    at: NOW.toISOString(),
  },
}

test('owners hear each limit reached once, and again only where telling failed', async () => {
  let heard: string[] = []
  let down = true
  let failed: unknown[] = []
  let reading = (limitsTold?: Record<string, string | null>) =>
    tellLimits([{ space: { ...space, limitsTold }, apps: 1 }], {
      now: NOW,
      owners: () => Promise.resolve(['o']),
      tell: (_, t) => {
        if (down) return Promise.reject(new Error('down'))
        heard.push(t.words)
        return Promise.resolve()
      },
      failed: (e) => failed.push(e),
    })

  equal(await reading(), [])
  equal(failed.length, 1)

  down = false
  let [mark] = await reading()
  equal(Object.keys(mark.limits_told).sort(), ['bytes', 'emails'])
  equal(heard.length, 2)
  equal(
    heard[0].split('. Putting')[0],
    'ada has reached the 10 GB of app data the Plus plan holds. To save more, delete what it no longer needs',
  )
  equal(await reading(mark.limits_told), [])
  equal(heard.length, 2)
})

test('a write refused just under a limit counts as reaching it', () => {
  let near = { ...space, meter: { ...space.meter, bytes: 9.9 * 1024 ** 3 } }
  let at = (bytes: number) =>
    owed({
      space: { ...near, meter: { ...near.meter, bytes, emails: 0 } },
      apps: 1,
      refused: 'bytes',
    }, NOW).notices.map((n) => n.what)
  equal(at(9.9 * 1024 ** 3), ['bytes'])
  // One upload too big for a near-empty space is not the space being full.
  equal(at(1024 ** 3), [])
})
