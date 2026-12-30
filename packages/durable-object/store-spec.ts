// The Durable Object runtime for a graph store. The host lends its request
// handler, alarm work, socket handlers and reporting. The runtime keeps the
// entry order and avoids opening the graph merely to describe the object.
import type { Clock } from '@yaks/fp'
import type { Opened, Spec } from './object.ts'
import type { profile } from './profile.ts'

type Entry = Required<Pick<Opened, 'serve' | 'live' | 'frame' | 'closed'>>

/** What a store lends its alarm and socket runtime. */
export type StoreSpecHost = Entry & {
  clock: Clock
  keepsNotes: () => boolean
  works: () => Opened['works']
  awake: () => boolean | Promise<boolean>
  now: () => number
  retry: number
  report: Spec['report']
  alarmJob: <T>(job: string, run: () => T | Promise<T>) => Promise<T>
  afterWrite: () => Promise<void>
  profile: () => Pick<ReturnType<typeof profile>, 'run' | 'flush'> | null
  trace: <T>(entry: string, work: () => Promise<T>) => Promise<T>
  frameLabel: (entry: string) => void
  /** the queries that ran between two times (./held.ts) */
  asked: (from: number, to: number) => string[]
}

/** The runtime spec for an object holding a store. */
export let storeSpec = (host: StoreSpecHost): Spec => ({
  socketOpenings: 1,
  // An app's store is put back to a moment by its own notes. The directory
  // is put back only to an exact bookmark.
  noting: { clock: host.clock, keeps: () => host.keepsNotes() },
  open: () =>
    Promise.resolve({
      serve: host.serve,
      works: host.works(),
      // A dormant store hears no socket, and answers no clock probe.
      admit: host.awake,
      live: host.live,
      frame: host.frame,
      closed: host.closed,
    }),
  report: host.report,
  lag: { asked: host.asked },
  alarm: {
    now: host.now,
    retry: host.retry,
    around: host.alarmJob,
  },
  around: <T>(entry: string, run: () => Promise<T>) => {
    // A clock's run and a socket's message may write, as a request may
    // a request reports its own writes.
    let work = entry == 'alarm' || entry.startsWith('socket') ||
        entry.startsWith('ws ')
      ? async () => {
        let out = await run()
        await host.afterWrite()
        return out
      }
      : run
    let profiled = (kind: string) => {
      let profile = host.profile()
      return profile ? profile.run(kind, work) : work()
    }
    let flushed = (traced: string, kind?: string) =>
      host.trace(traced, async () => {
        try {
          return await (kind ? profiled(kind) : work())
        } finally {
          host.profile()?.flush()
        }
      })
    if (entry == 'alarm') return flushed('alarm', 'alarm')
    if (entry == 'socket') return flushed('ws message')
    if (entry == 'socket close') return profiled('ws close')
    if (!entry.startsWith('ws ')) return work()
    // The frame's kind names the message it is (@yaks/durable-object/held).
    host.frameLabel(entry)
    return profiled(entry)
  },
})
