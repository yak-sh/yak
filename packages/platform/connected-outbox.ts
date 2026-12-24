// The Wire's private queue. Pending observations never go to the activity feed.
import { deadline, locks } from '@yaks/fp'
import type { Clock } from '@yaks/durable-object/alarm'
import type { Keys } from '@yaks/durable-object/keys'
import { ACTIVITY_AGE, ACTIVITY_LIMIT } from './connected-activity.ts'
import type { Delivery, DeliveryResult } from './connected-work.ts'

let PREFIX = 'connected activity pending:'
let ERASED = 'connected activity erased delivery'
type Pending = {
  delivery: Delivery
  until: number
  next: number
  tries: number
}
let backoff = (tries: number) => Math.min(300_000, 5_000 * 2 ** tries)

export let connectedOutbox = (
  keys: Keys,
  clock: Pick<Clock, 'arm'>,
  send: (delivery: Delivery, signal: AbortSignal) => Promise<DeliveryResult>,
  failed: () => void,
  now = Date.now,
) => {
  let lock = locks()
  let change = <T>(run: () => Promise<T>) => lock(PREFIX, run)
  let read = () => keys.list<Pending>({ prefix: PREFIX, limit: ACTIVITY_LIMIT })
  let sending = new Map<string, AbortController>()
  let prune = async (rows: Map<string, Pending>, at: number) => {
    for (let [key, row] of rows) {
      if (row.until > at) continue
      await keys.delete(key)
      rows.delete(key)
    }
  }
  let attempt = async (key: string) => {
    let claimed = await change(async () => {
      if (sending.has(key) || await keys.get(ERASED)) return
      let row = await keys.get<Pending>(key)
      if (!row || row.until <= now() || row.next > now()) return
      let abort = new AbortController()
      sending.set(key, abort)
      return { row, abort }
    })
    if (!claimed) return
    let { row, abort } = claimed
    try {
      let result = await deadline<DeliveryResult>(
        send(row.delivery, abort.signal),
        {
          wait: Math.min(5_000, Math.max(0, row.until - now())),
          failed: () => abort.abort(),
        },
        'retry',
        'Activity delivery',
      ).catch(() => {
        if (!row.tries) failed()
        return 'retry' as const
      })
      await change(async () => {
        if (!await keys.get(key) || await keys.get(ERASED)) return
        if (result != 'retry' || row.until <= now()) await keys.delete(key)
        else {await keys.put(key, {
            ...row,
            tries: row.tries + 1,
            next: now() + backoff(row.tries),
          })}
      })
    } finally {
      sending.delete(key)
    }
  }
  return {
    offer: async (delivery: Delivery) => {
      let key = `${PREFIX}${delivery.work.id}`
      let kept = await change(async () => {
        let until = Date.parse(delivery.work.started) + ACTIVITY_AGE
        let at = now()
        if (!(until > at) || await keys.get(ERASED)) return false
        if (sending.has(key)) return false
        if (await keys.get(key)) return true
        // Arm before storing: an interruption can leave an empty wake, never
        // an observation without one. Keep the same cap as the account feed.
        await clock.arm(at)
        let rows = await read()
        await prune(rows, at)
        if (rows.size >= ACTIVITY_LIMIT) {
          let [oldest] = [...rows].sort(([, a], [, b]) => a.until - b.until)
          if (oldest[1].until >= until) return false
          sending.get(oldest[0])?.abort()
          await keys.delete(oldest[0])
        }
        await keys.put(key, { delivery, until, next: at, tries: 0 })
        return true
      })
      if (kept) await attempt(key)
    },
    work: async (): Promise<number | null> => {
      let due = await change(async () => {
        let rows = await read()
        if (await keys.get(ERASED)) {
          for (let key of rows.keys()) await keys.delete(key)
          return []
        }
        let at = now()
        await prune(rows, at)
        return [...rows].filter(([key, row]) =>
          row.next <= at && !sending.has(key)
        )
          .sort(([, a], [, b]) => a.next - b.next).slice(0, 8)
      })
      await Promise.all(due.map(([key]) => attempt(key)))
      let rows = await read()
      return rows.size
        ? Math.min(
          ...[...rows].map(([key, row]) =>
            Math.min(row.until, sending.has(key) ? now() + 5_000 : row.next)
          ),
        )
        : null
    },
    erase: () =>
      change(async () => {
        await clock.arm(now())
        await keys.put(ERASED, true)
        for (let abort of sending.values()) abort.abort()
        for (let key of (await read()).keys()) await keys.delete(key)
      }),
  }
}
