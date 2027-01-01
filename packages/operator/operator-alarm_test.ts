import { clock } from '@yaks/durable-object/alarm'
import {
  alarmTelling,
  checkStores,
  GRACE,
  takeAlarm,
} from '@yaks/directory/store-alarm'
import { equal, test } from '@yaks/testing'
import { tick } from '@yaks/wake'
import { LOST } from '@yaks/wake/cloudflare'
import { HOUR, store, T0, woken } from '../wake/testing.ts'
import type { Bundle } from '@yaks/graph'
import { loadVocab, type VocabDoc } from '@yaks/vocab'
import { ram } from '@yaks/ram'
import { graph } from '@yaks/graph'
import { alarmKept, checkOperatorAlarm } from './operator-alarm.ts'

let iso = (at: number) => new Date(at).toISOString()
let directoryWords: VocabDoc = {
  $defs: {
    entity: { component: true, type: 'object' },
    space: { component: true, type: 'object' },
    app: {
      component: true,
      type: 'object',
      properties: {
        store: { type: 'string' },
        space: { type: 'string', ref: 'space' },
      },
    },
    trashed: { component: true, type: 'object' },
    store_alarm: {
      component: true,
      type: 'object',
      properties: {
        at: { type: 'string', format: 'date-time' },
      },
    },
  },
}
let directoryVocab = loadVocab([directoryWords])

let fixture = (expected = false) => {
  let directory = graph({ vocab: directoryVocab, storage: ram(directoryVocab) })
  let s = store(), g = woken(s)
  let now = T0, alarm: number | null = null, mark: string | null = null
  let reports: string[] = [], asked: string[] = [], opens = 0
  let evidence: unknown[] = []
  let telling: Promise<void> = Promise.resolve()
  let storage = {
    getAlarm: () => Promise.resolve(alarm),
    setAlarm: (at: number) => Promise.resolve(void (alarm = at)),
    deleteAlarm: () => Promise.resolve(void (alarm = null)),
  }
  let rings = alarmTelling({
    mark: { get: () => mark, put: (at) => void (mark = at) },
    now: () => now,
    tell: async (at) => {
      let got = await takeAlarm(
        new Request('https://directory/alarm-at', {
          method: 'POST',
          body: JSON.stringify({ eid: 'space', store: 'space', at }),
        }),
        { read: directory.read, write: (rows) => directory.apply(rows) },
      )
      return (await got.json()).taken
    },
  })
  let timer = clock(storage, {
    wakes: async () => {
      await tick(g, now)
      return null
    },
  }, {
    now: () => now,
    changed: (at) => {
      if (at != null) telling = rings.arms(at)
    },
  })
  let ask = (request: Request) =>
    checkOperatorAlarm(request, {
      storage,
      clock: timer,
      rings,
      now: () => now,
      ringing: () => false,
      stands: () => Promise.resolve(true),
      open: () => {
        opens++
        return Promise.resolve({ g, fx: { next: () => Promise.resolve(null) } })
      },
      expected: () => expected,
      report: (error, detail) => {
        reports.push(error.message)
        evidence.push(detail)
      },
    })
  let sweep = () =>
    checkStores({
      children: {
        child: (kind, name) => ({
          fetch: (request) => {
            asked.push(`${kind}/${name}`)
            return ask(request)
          },
        }),
      },
      read: directory.read,
      now,
      report: (error) => reports.push(String(error)),
    })
  return {
    directory,
    g,
    s,
    timer,
    ask,
    sweep,
    asked,
    reports,
    evidence,
    told: () => telling,
    opens: () => opens,
    held: () => alarm,
    lose: () => {
      alarm = null
    },
    pass: (ms: number) => {
      now += ms
    },
  }
}

let f = fixture()
await f.directory.apply([
  { entity: { eid: 'space' }, space: {} },
  {
    entity: { eid: 'future' },
    space: {},
    store_alarm: { at: iso(T0 + 2 * HOUR) },
  },
  {
    entity: { eid: 'trash' },
    space: {},
    trashed: {},
    store_alarm: { at: iso(T0) },
  },
  { entity: { eid: 'idle' }, space: {} },
])
await f.g.apply([{ entity: { eid: 'schedule' }, wake: { at: iso(T0 + HOUR) } }])
await f.timer.arm(T0 + HOUR)
await f.told()

test('the sweep recovers and reports a lost Operator alarm without a visitor', async () => {
  f.pass(HOUR + GRACE)
  f.lose()
  equal(await f.sweep(), 1)
  equal(f.asked, ['space/space'])
  equal(f.reports, ['an Operator owed work and had lost its alarm'])
  equal(f.evidence, [{ alarm: null, work: 'late' }])
  equal(f.held(), T0 + HOUR + GRACE)
  await f.timer.ring()
  let [fired] = await f.s.read('.wake&.fired.at') as Bundle[]
  equal(fired?.entity.eid, 'schedule')
})

test('the sweep keeps the stale runtime alarm in its report when only its mark owes work', async () => {
  let marked = fixture(true)
  await marked.directory.apply([{ entity: { eid: 'space' }, space: {} }])
  await marked.timer.arm(T0)
  await marked.told()
  marked.pass(LOST + 1)
  equal(await marked.sweep(), 1)
  equal(marked.evidence, [{ alarm: T0, work: 'expected' }])
  equal(marked.opens(), 0)
  equal(marked.held(), T0 + LOST + 1)
})

let healthy = fixture()
await healthy.directory.apply([{ entity: { eid: 'space' }, space: {} }])
await healthy.timer.arm(T0)
await healthy.told()
healthy.pass(GRACE)

test('a healthy checked Operator does not open its graph or report a loss', async () => {
  equal(await healthy.sweep(), 1)
  equal(healthy.opens(), 0)
  equal(healthy.reports, [])
})

test('an Operator alarm check needs the kernel mark', async () => {
  let res = await healthy.ask(
    new Request('https://space/alarm/check', { method: 'POST' }),
  )
  equal(res.status, 403)
  equal(healthy.opens(), 0)
})

test('an object keeps whether its alarm is set, and tells its space when one is', async () => {
  let kept = new Map<string, unknown>()
  let told: unknown[] = [], work: Promise<unknown>[] = []
  let named: string | undefined
  let alarm = alarmKept({
    kv: () =>
      ({
        get: (key: string) => kept.get(key),
        put: (key: string, value: unknown) => void kept.set(key, value),
      }) as never,
    space: () => Promise.resolve(named),
    tell: (space, at) => Promise.resolve(!!told.push([space, at])),
    hold: (w) => void work.push(w),
    report: (e) => told.push(e),
    now: () => T0,
  })
  equal(alarm.expected(), false)
  named = 'sp'
  alarm.changed(T0 + HOUR)
  await Promise.all(work)
  equal([alarm.expected(), told], [true, [['sp', iso(T0 + HOUR)]]])
  // A later time is no news: the directory asks by the sooner one.
  alarm.changed(T0 + 2 * HOUR)
  alarm.changed(null)
  await Promise.all(work)
  equal([alarm.expected(), told.length], [false, 1])
})
