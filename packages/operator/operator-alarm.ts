// The Operator's half of the directory's hourly alarm check.
import { alarmTelling, CHECK_ALARM } from '@yaks/directory/store-alarm'
import { late, soonest } from '@yaks/wake'
import { LOST } from '@yaks/wake/cloudflare'
import type { Alarms, Clock } from '@yaks/durable-object/alarm'
import type { Kv } from '@yaks/durable-object/ceiling'
import { apart } from '@yaks/workerd/hops'
import { kernelOnly } from './operator-seat.ts'
import type { OperatorStore } from './operator-store.ts'

type Work = {
  g: OperatorStore['g']
  fx: Pick<OperatorStore['fx'], 'next'>
}

/** What an Operator's object keeps of its own alarm, beside its graph: whether
 * one should be set, and the time the directory was last told. */
export type AlarmKept = {
  rings: ReturnType<typeof alarmTelling>
  /** whether the alarm was last set, not cleared */
  expected: () => boolean
  /** the alarm was set for `at`, or cleared */
  changed: (at: number | null) => void
}

export let alarmKept = ({ kv, space, tell, hold, report, now = Date.now }: {
  /** the object's synchronous storage, where it has one */
  kv: () => Kv | undefined
  /** the space the object is, where that is known without opening its store */
  space: () => Promise<string | undefined>
  /** tells the directory when the space's alarm is due */
  tell: (space: string, at: string | null) => Promise<boolean>
  hold: (work: Promise<unknown>) => void
  report: (error: unknown) => void
  now?: () => number
}): AlarmKept => {
  let expected = () => kv()?.get('alarm-expected') === true
  let rings = alarmTelling({
    mark: {
      get: () => kv()?.get('alarm-told') as string ?? null,
      put: (at) => kv()?.put('alarm-told', at),
    },
    tell: async (at) => {
      let eid = await space()
      return eid ? await tell(eid, at) : true
    },
    now,
  })
  return {
    rings,
    expected,
    changed: (at) => {
      if (expected() != (at != null)) kv()?.put('alarm-expected', at != null)
      if (at != null) hold(apart(() => rings.arms(at)).catch(report))
    },
  }
}

/** Re-arm a missing alarm for one normal slice, which also checks upkeep and
 * workers. The directory’s last reported time alone may be left over from
 * completed work, so check the clock’s own mark as well as recorded work. */
export let checkOperatorAlarm = async (request: Request, {
  storage,
  ringing,
  stands,
  open,
  clock,
  rings,
  expected,
  report,
  now = Date.now,
}: {
  storage: Alarms
  ringing: () => boolean
  stands: () => Promise<boolean | undefined>
  open: () => Promise<Work>
  clock: Pick<Clock, 'arm'>
  rings: Pick<ReturnType<typeof alarmTelling>, 'says'>
  expected: () => boolean
  report: (error: Error, evidence: {
    alarm: number | null
    work: 'expected' | 'late' | 'scheduled' | 'effect'
  }) => void
  now?: () => number
}): Promise<Response> => {
  let shut = kernelOnly(request, [CHECK_ALARM])
  if (shut) return shut
  let probe = async () => {
    let at = now()
    if (ringing()) return { held: at, alarm: null }
    let alarm = await storage.getAlarm()
    return { held: alarm != null && alarm < at - LOST ? null : alarm, alarm }
  }
  if ((await probe()).held == null) {
    let standing = await stands()
    if (standing == null) return new Response(null, { status: 503 })
    let owes = async () => {
      if (expected()) return 'expected' as const
      let { g, fx } = await open()
      let at = now()
      if (await late(g, at)) return 'late' as const
      if (await soonest(g, at) != null) return 'scheduled' as const
      if (await fx.next(g, at) != null) return 'effect' as const
    }
    let work = standing && await owes()
    if (work) {
      let { held, alarm } = await probe()
      if (held == null) {
        await clock.arm(now())
        report(new Error('an Operator owed work and had lost its alarm'), {
          alarm,
          work,
        })
      }
    }
  }
  await rings.says(async () => (await probe()).held)
  return new Response(null, { status: 204 })
}
