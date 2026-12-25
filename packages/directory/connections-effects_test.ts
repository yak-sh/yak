// The connection effects ask their host, land what it wrote and wait as it says.
import type { Attempt, Event, Handler } from '@yaks/effects'
import type { Bundle } from '@yaks/graph'
import { equal, test } from '@yaks/testing'
import { ended } from '@yaks/workerd/ended'
import { type Done, effects } from './connections-effects.ts'

// Run `connection_hold_lapse` over a host whose work is `work`: what it was
// asked, what it wrote, how long it waits and what it threw.
let ran = async (work: () => Promise<Done>) => {
  let asked: unknown[] = [], wrote: Bundle[] = [], waits: unknown[] = []
  let run = effects(null, {
    connections: {
      connection: (effect, event) => {
        asked.push([effect, event.entity.eid])
        return ended(work)
      },
      bind: () => ended(() => Promise.resolve()),
    },
  }).connection_hold_lapse
  let event: Event = { kind: 'created', entity: { eid: 'c1' }, name: '' }
  let args = [
    event,
    {},
    (rows: Bundle[]) => {
      wrote.push(...rows)
      return rows
    },
    {
      defer: (ms: number, reason?: string) =>
        Promise.resolve(void waits.push([ms, reason])),
    } as unknown as Attempt,
  ] as unknown as Parameters<Handler>
  let threw: unknown
  try {
    await run(...args)
  } catch (error) {
    let { message, retry } = error as Error & { retry?: unknown }
    threw = { message, retry }
  }
  return { asked, wrote, waits, threw }
}

test('what the host wrote is written by the run, and its wait is the run’s', async () => {
  let row = { entity: { eid: 'c1' }, approving: null }
  equal(
    await ran(() =>
      Promise.resolve({ bundles: [row], defer: { ms: 5, reason: 'held' } })
    ),
    {
      asked: [['connection_hold_lapse', 'c1']],
      wrote: [row],
      waits: [[5, 'held']],
      threw: undefined,
    },
  )
})

test('a broker that did not answer writes nothing and is asked again when the host says', async () => {
  equal(
    await ran(() =>
      Promise.reject(
        Object.assign(new Error('down'), { retry: { after: 3_600_000 } }),
      )
    ),
    {
      asked: [['connection_hold_lapse', 'c1']],
      wrote: [],
      waits: [],
      threw: { message: 'down', retry: { after: 3_600_000 } },
    },
  )
})
