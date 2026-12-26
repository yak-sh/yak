// How one run carries a night's backup, step by step (effects.ts `run_backup`).
import type { Attempt, Handler } from '@yaks/effects'
import { equal, test } from '@yaks/testing'
import { ended } from '@yaks/workerd/ended'
import { effects } from './effects.ts'

let START = Date.parse('2026-03-01T00:00:00Z')

// One claim of the run: what it asked of the pool, or how it failed.
let claimed = async (step: () => Promise<{ more: boolean }>, after = 0) => {
  let waits: number[] = []
  let { run_backup } = effects(null, {
    backup: {
      step: () => ended(step),
      clock: { now: () => START + after },
    },
  })
  try {
    await (run_backup as Handler)(
      ...[
        {
          kind: 'changed',
          entity: { eid: 'w' },
          name: 'fired',
          at: new Date(START).toISOString(),
        },
        null,
        null,
        {
          progressed: () => Promise.resolve(),
          defer: (ms: number) => Promise.resolve(void waits.push(ms)),
        } as unknown as Attempt,
      ] as unknown as Parameters<Handler>,
    )
    return { waits }
  } catch (error) {
    let { message, retry } = error as Error & { retry?: unknown }
    return { message, retry }
  }
}

test('a night with more to copy keeps its run, and a finished one lets go', async () => {
  equal(await claimed(() => Promise.resolve({ more: true })), { waits: [1] })
  equal(await claimed(() => Promise.resolve({ more: false })), { waits: [] })
})

test('a failed step is tried again for a day, then left to fail', async () => {
  let cut = () => Promise.reject(new Error('cut'))
  equal(await claimed(cut), { message: 'cut', retry: { after: 300_000 } })
  equal(await claimed(cut, 25 * 3_600_000), {
    message: 'cut',
    retry: undefined,
  })
})
