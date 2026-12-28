// A relayed effect: the worker's half asks, the host's half runs the handler,
// and what the handler asked of its attempt reaches the worker's own.
import type { Attempt, Event, Handler } from '@yaks/effects'
import type { Bundle, ReadTx } from '@yaks/graph'
import { equal, test } from '@yaks/testing'
import { waits } from './maintenance.ts'
import { readied, relayed, relayFor, relaying } from './relay.ts'

let event: Event = {
  kind: 'created',
  entity: { eid: 'e1' },
  name: '',
  at: new Date().toISOString(),
}

// Run `run` through both halves: what it wrote, what its attempt heard and
// what the worker's run threw.
let ran = async (run: Handler, last = false) => {
  let wrote: Bundle[] = [], heard: unknown[] = [], reported: unknown[] = []
  let host = relaying({
    handlers: { work: run },
    tx: {} as ReadTx,
    write: (rows) => {
      wrote.push(...rows)
      return Promise.resolve(rows)
    },
    report: (error) => void reported.push((error as Error).message),
  })
  let attempt: Attempt = {
    last: () => last,
    progressed: () => Promise.resolve(void heard.push('progressed')),
    defer: (ms, reason) => Promise.resolve(void heard.push([ms, reason])),
  }
  let threw: unknown
  try {
    await relayed(host, ['work']).work(
      event,
      {} as ReadTx,
      () => {
        throw new Error('the worker writes nothing itself')
      },
      attempt,
    )
  } catch (error) {
    let { message, retry } = error as Error & { retry?: unknown }
    threw = { message, retry }
  }
  return { wrote, heard, reported, threw }
}

test('what a relayed handler writes lands on the host', async () => {
  let row = { entity: { eid: 'e1' }, doc: { title: 'Done' } }
  let { wrote, threw } = await ran(async (_event, _tx, write) => {
    await write([row])
  })
  equal(wrote, [row])
  equal(threw, undefined)
})

test("a relayed handler's wait is the run's", async () => {
  let { heard } = await ran(async (_event, _tx, _write, attempt) => {
    await attempt!.defer!(5000, 'Waiting')
  })
  equal(heard, [[5000, 'Waiting']])
})

test('a relayed failure keeps its retry, and its progress is counted', async () => {
  let { heard, threw } = await ran(async (_event, _tx, _write, attempt) => {
    await attempt!.progressed()
    throw Object.assign(new Error('down'), { retry: { after: 60000 } })
  })
  equal(heard, ['progressed'])
  equal(threw, { message: 'down', retry: { after: 60000 } })
})

test('a relayed handler knows its last try', async () => {
  let saw: boolean[] = []
  let run: Handler = (_event, _tx, _write, attempt) => {
    saw.push(attempt!.last())
  }
  await ran(run)
  await ran(run, true)
  equal(saw, [false, true])
})

test('an operation a relayed handler performs records its retry and waits', async () => {
  let { wrote, heard, threw } = await ran(
    async (_event, _tx, _write, attempt) => {
      await attempt!.perform!({
        previous: undefined,
        backoff: { baseMs: 5000, capMs: 5000 },
        run: () =>
          Promise.reject(Object.assign(new Error('busy'), { retry: {} })),
        record: ({ state, attempt: { count } }) => ({
          tried: { state, count },
        }),
      })
    },
  )
  equal(wrote, [{ entity: { eid: 'e1' }, tried: { state: 'retry', count: 1 } }])
  equal(heard.length, 1)
  equal(threw, undefined)
})

test("a relayed handler writes under the worker's claim", async () => {
  let claim = { run: 'r1', token: 't1' }
  let row = { entity: { eid: 'e1' }, $actor: { by: 'ada' } }
  let landed: unknown[] = []
  let host = relaying({
    handlers: {
      work: async (_event, _tx, write, attempt) => {
        await attempt!.land!([row])
        await write([row])
      },
    },
    tx: {} as ReadTx,
    write: () => {
      throw new Error('written outside its claim')
    },
    land: (held, rows) => {
      landed.push([held, rows])
      return Promise.resolve(rows)
    },
    report: () => {},
  })
  await relayed(host, ['work']).work(event, {} as ReadTx, () => [], {
    claim,
    last: () => false,
    progressed: () => Promise.resolve(),
  })
  equal(landed, [[claim, [row]], [claim, [row]]])
})

test('a store that times out before the handler is had leaves the run waiting, and any other failure is thrown', async () => {
  let failing = async (name: string) => {
    let error = Object.assign(new Error('no answer'), { name })
    let relay = relayFor(
      readied<null>(waits, { effectFor: () => Promise.reject(error) }),
      null,
    )
    try {
      await relayed(relay, ['work']).work(event, {} as ReadTx, () => [])
    } catch (e) {
      return [(e as Error).name, (e as { retry?: unknown }).retry]
    }
  }
  equal(await failing('StoreTimeout'), [
    'Unsent',
    { defer: true, after: 60_000 },
  ])
  equal(await failing('TypeError'), ['TypeError', undefined])
})
