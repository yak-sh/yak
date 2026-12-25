// When a store's alarm is due, as it tells the directory (store-alarm.ts).
import { equal, test } from '@yaks/testing'
import { alarmTelling, takeAlarm } from './store-alarm.ts'

let HOUR = 3_600_000
let T0 = Date.parse('2026-12-25T12:00:00Z')
let iso = (at: number) => new Date(at).toISOString()

let store = (takes = true) => {
  let kept: string | null = null, now = T0, told: (string | null)[] = []
  let rings = alarmTelling({
    mark: { get: () => kept, put: (at) => void (kept = at) },
    tell: (at) => (told.push(at), Promise.resolve(takes)),
    now: () => now,
  })
  return { rings, told, pass: (ms: number) => void (now += ms) }
}

test('a store tells only an alarm sooner than the one it last told', async () => {
  let { rings, told, pass } = store()
  await rings.arms(T0 + HOUR)
  await rings.arms(T0 + 2 * HOUR)
  await rings.arms(T0 + 1000)
  // Past, it stands until the hourly check asks.
  pass(60_000)
  await rings.arms(T0 + 90_000)
  equal(told, [iso(T0 + HOUR), iso(T0 + 1000)])
  await rings.says(() => Promise.resolve(null))
  await rings.arms(T0 + 2 * HOUR)
  equal(told.slice(2), [null, iso(T0 + 2 * HOUR)])
})

test('a time no check ever asked about is told again', async () => {
  let { rings, told, pass } = store()
  await rings.arms(T0)
  pass(4 * HOUR)
  await rings.arms(T0 + 5 * HOUR)
  equal(told, [iso(T0), iso(T0 + 5 * HOUR)])
})

test('a store its app does not name stops telling', async () => {
  let { rings, told } = store(false)
  await rings.arms(T0 + HOUR)
  await rings.arms(T0 + 1000)
  equal(told, [iso(T0 + HOUR)])
})

test('the directory takes a time only from the store its app names', async () => {
  let wrote: unknown[] = []
  let send = async (store: string) => {
    let res = await takeAlarm(
      new Request('http://store/alarm-at', {
        method: 'POST',
        body: JSON.stringify({ eid: 'app', store, at: iso(T0) }),
      }),
      {
        read: () => [{ entity: { eid: 'app' }, app: { store: 'ada/notes' } }],
        write: (rows) => void wrote.push(...rows),
      },
    )
    return [res.status, await res.json()]
  }
  equal(await send('ada/copy'), [200, { taken: false }])
  equal(wrote, [])
  equal(await send('ada/notes'), [200, { taken: true }])
  equal(wrote, [{ entity: { eid: 'app' }, store_alarm: { at: iso(T0) } }])
})
