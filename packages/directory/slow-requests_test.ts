import { held } from '@yaks/durable-object/held'
import type { Bundle, Comp } from '@yaks/graph'
import { fenceActivity, fenceWaits } from '@yaks/store/fencing'
import { confirmations } from '@yaks/store/store-held'
import { clock, equal, test } from '@yaks/testing'
import { resolvers } from '@yaks/fp'
import { within } from '@yaks/workerd/defects'
import { slowRequests } from './slow-requests.ts'

// A write that waits its turn behind one that committed at 100. The turn then
// stands free for `free` ms, the storage confirming for `sync` of them, while
// other work of the object reads `rows`.
let waited = async (
  { free, sync, rows, next = 0 }: {
    free: number
    sync: number
    rows: number
    next?: number
  },
) => {
  let time = clock(), lately = held(), reports: Bundle[] = []
  let confirm = resolvers<void>()
  let confirms = confirmations({
    now: time.now,
    doing: () => undefined,
    sync: () => confirm.promise,
  })
  let doing = lately.begin('POST /apply', time.now())
  let waits = fenceWaits(time.now)
  let watch = slowRequests({
    directory: () => true,
    now: time.now,
    born: () => -1,
    doing: () => doing,
    lately,
    fenceWaits: () => waits,
    confirmed: () => 0,
    syncedIn: confirms.syncedIn,
    beside: (from, to) => [
      {
        object: 'app',
        name: `${from}-${to}`,
        at: from,
        ms: 0,
        rows: 9,
        bytes: 0,
      },
    ],
  })
  await within(
    {
      ERRORS: {
        send: (sent: Bundle[]) => Promise.resolve(void reports.push(...sent)),
      },
    },
    {},
    async () => {
      let answered = watch(
        new Request('http://store/apply', { method: 'POST' }),
      )
      let ahead = fenceActivity('POST /apply', 'apply app', time.now)
      ahead.step('write', 1)
      let turn = waits.observe()
      turn.behind(ahead)
      await time.advance(100)
      ahead.end()
      let durable = confirms.durable()
      let read = lately.begin('GET /query', time.now())
      if (!next) lately.read(read, rows, time.now())
      await time.advance(sync)
      confirm.resolve()
      await durable
      await time.advance(free - sync)
      if (next) {
        let second = fenceActivity('POST /apply', 'apply app', time.now)
        second.step('write', 2)
        turn.behind(second)
        await time.advance(100)
        second.end()
        lately.read(read, rows, time.now())
        await time.advance(next)
      }
      lately.end(read, time.now())
      turn.end()
      answered?.()
    },
    time,
  )
  await time.advance(10_000)
  return reports.flatMap((row) => {
    let error = row.error as Comp | undefined
    if (error?.fault != 'directory stall') return []
    let {
      held_ms,
      sync_ms,
      free_ms,
      free_confirming_ms,
      free_rows,
      free_windows,
      beside,
    } = error.tags as Record<string, string>
    return [{
      held_ms,
      sync_ms,
      free_ms,
      free_confirming_ms,
      free_rows,
      windows: free_windows && JSON.parse(free_windows),
      beside: JSON.parse(beside).map((w: { name: string }) => w.name),
    }]
  })
}

test("a free turn waiting out the storage's confirmation is not the directory's stall", async () => {
  equal(await waited({ free: 2274, sync: 2258, rows: 22_383 }), [])
})

test('a free turn is the stall where the rows read could fill it', async () => {
  equal(await waited({ free: 2274, sync: 2258, rows: 40_000 }), [
    {
      held_ms: '2374',
      sync_ms: '0',
      free_ms: '2274',
      free_confirming_ms: '2258',
      free_rows: '40000',
      windows: [{
        from: 100,
        to: 2374,
        ms: 2274,
        rows: 40_000,
        confirming: 2258,
      }],
      beside: ['100-2374'],
    },
  ])
})

test('a free turn is the stall for as long as nothing was confirming', async () => {
  equal(await waited({ free: 2274, sync: 200, rows: 500 }), [
    {
      held_ms: '2174',
      sync_ms: '200',
      free_ms: '2274',
      free_confirming_ms: '200',
      free_rows: '500',
      windows: [{ from: 100, to: 2374, ms: 2274, rows: 500, confirming: 200 }],
      beside: ['100-2374'],
    },
  ])
})

// Totals alone would put these rows in the same stretch as the confirmation.
test('a stall report separates a busy free turn from a quiet confirmation', async () => {
  let [report] = await waited({ free: 900, sync: 900, rows: 500, next: 1400 })
  equal(report.windows, [
    { from: 1100, to: 2500, ms: 1400, rows: 500, confirming: 0 },
    { from: 100, to: 1000, ms: 900, rows: 0, confirming: 900 },
  ])
  // The isolate's other objects are asked about the longest stretch.
  equal(report.beside, ['1100-2500'])
})
