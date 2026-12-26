// The Operator's half of the directory's hourly alarm check.
import { type alarmTelling, CHECK_ALARM } from '@yaks/directory/store-alarm'
import { late, soonest } from '@yaks/wake'
import { armed } from '@yaks/wake/cloudflare'
import type { Alarms, Clock } from '@yaks/durable-object/alarm'
import { kernelOnly } from './operator-seat.ts'
import type { OperatorStore } from './operator-store.ts'

type Work = {
  g: OperatorStore['g']
  fx: Pick<OperatorStore['fx'], 'next'>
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
  report: (error: Error) => void
  now?: () => number
}): Promise<Response> => {
  let shut = kernelOnly(request, [CHECK_ALARM])
  if (shut) return shut
  let held = () => ringing() ? Promise.resolve(now()) : armed(storage, now())
  if (await held() == null) {
    let standing = await stands()
    if (standing == null) return new Response(null, { status: 503 })
    let owes = async () => {
      if (expected()) return true
      let { g, fx } = await open()
      let at = now()
      return await late(g, at) || await soonest(g, at) != null ||
        await fx.next(g, at) != null
    }
    let owed = standing && await owes()
    if (owed && await held() == null) {
      await clock.arm(now())
      report(new Error('an Operator owed work and had lost its alarm'))
    }
  }
  await rings.says(held)
  return new Response(null, { status: 204 })
}
