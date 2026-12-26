// When an Operator's object starts runs, and when it leaves them to its alarm.
import { RETRY, SLICE } from '@yaks/durable-object/alarm'
import { equal, test } from '@yaks/testing'
import { slices } from './operator-slice.ts'

let made = () => {
  let at = 1000, running: unknown[] = []
  let worked: number[] = [], armed: number[] = [], told: unknown[] = []
  let held: Promise<unknown>[] = []
  let store = {
    g: {},
    fx: {
      running: () => running,
      next: () => Promise.resolve(9000),
      work: (_g: unknown, _on: unknown, o: { until: number }) =>
        Promise.resolve(void worked.push(o.until)),
    },
  } as unknown as Parameters<ReturnType<typeof slices>['drive']>[0]
  let s = slices({
    ready: () => Promise.resolve(),
    arm: (when) => armed.push(when),
    hold: (w) => void held.push(w),
    report: (e) => told.push((e as Error).message),
    now: () => at,
  })
  return {
    s,
    store,
    worked,
    armed,
    told,
    going: (runs: unknown[]) => running = runs,
    move: (to: number) => at = to,
    done: () => Promise.all(held),
  }
}

test('a write opens a slice, and a run going past it leaves more to the alarm', async () => {
  let { s, store, worked, going, move, done } = made()
  s.drive(store)
  going(['step'])
  move(1000 + SLICE)
  s.drive(store)
  await done()
  equal(worked, [1000 + SLICE])
})

test('a run that ends starts what it left ready, then arms for the rest', async () => {
  let { s, store, worked, armed, going, move, done } = made()
  s.open(2000)
  s.beside(store, Promise.resolve())
  await done()
  equal([worked, armed], [[2000], [1000]])
  going(['step'])
  move(2000)
  s.beside(store, Promise.resolve())
  await done()
  equal([worked, armed], [[2000], [1000, 9000]])
})

test('a run that fails is reported and tried again later', async () => {
  let { s, store, armed, told, done } = made()
  s.beside(store, Promise.reject(new Error('no')))
  await done()
  equal([told, armed], [['no'], [1000 + RETRY]])
})
