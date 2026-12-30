// A schema pass (@yaks/sqlite `follow`) runs as a writer opens its file, before
// the main thread is watched (./stall.ts), and holds the write lock for much of
// it. One that is slow says here which statements took the time.
import { channel, context, type Event } from '@yaks/trace'

let TOP = 5

let secs = (ms: number) => `${(ms / 1000).toFixed(1)} s`

/** Runs `pass`, and tells `report` of one that took `after` ms or more: how
 * long it ran, how much of that was statements on `db`, and the statements
 * that took the most, each with its time and how often it ran. Their values
 * are masked (@yaks/trace). */
export let timedPass = <T>(
  db: object,
  pass: () => T,
  report: (error: Error) => void,
  { after = 5000, now = () => performance.now() }: {
    after?: number
    now?: () => number
  } = {},
): T => {
  let spent = new Map<string, { ms: number; n: number }>()
  let hear = (e: Event) => {
    if (e.kind != 'sql' || e.stage != 'end') return
    let sql = e.sql ?? e.name
    let held = spent.get(sql) ?? { ms: 0, n: 0 }
    spent.set(sql, { ms: held.ms + (e.duration ?? 0), n: held.n + 1 })
  }
  // A statement is told to the channel of the work it runs in, where that is
  // traced, and to its database's otherwise.
  let stop = (context()?.channel ?? channel(db))
    .subscribe(hear, { history: false })
  let start = now()
  try {
    return pass()
  } finally {
    stop()
    let ms = now() - start
    if (ms >= after) {
      let all = [...spent].sort(([, a], [, b]) => b.ms - a.ms)
      let sql = all.reduce((sum, [, s]) => sum + s.ms, 0)
      report(Object.assign(
        new Error(`the schema pass took ${secs(ms)}`, {
          cause: new Error([
            `${secs(sql)} of it in statements; the slowest:`,
            ...all.slice(0, TOP).map(([text, s]) =>
              `${secs(s.ms)} over ${s.n}: ${text}`
            ),
          ].join('\n')),
        }),
        { name: 'SlowSchema' },
      ))
    }
  }
}
