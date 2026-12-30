// A worker leaves its current operation in shared memory before entering it.
// Its owner can read it while the worker is blocked in a synchronous call,
// without waiting for that worker's event loop or a queued message.
import { channel, type Event } from '@yaks/trace'

/** A worker's current operation, when it entered it, and what the read it is
 * in had done before, by `clock` (ms since the epoch, the one clock both
 * threads share). */
export let readActivity = (
  buffer = new SharedArrayBuffer(16_432),
  clock = Date.now,
) => {
  let head = new Int32Array(buffer, 0, 2)
  let since = new Float64Array(buffer, 8, 1)
  let posted = new Int32Array(buffer, 16, 1)
  let taken = new Int32Array(buffer, 20, 1)
  let began = new Float64Array(buffer, 24, 1)
  let before = new Int32Array(buffer, 32, 1)
  let replied = new Float64Array(buffer, 40, 1)
  let bytes = new Uint8Array(buffer, 48)
  let encoder = new TextEncoder(), decoder = new TextDecoder()
  return {
    buffer,
    /** The reply posted for this job, even while its message awaits delivery. */
    done: (id: number) => {
      replied[0] = clock()
      Atomics.store(posted, 0, id)
    },
    completed: (id: number) => Atomics.load(posted, 0) == id,
    /** when this job's reply was posted, or undefined while it has not been */
    replied: (id: number): number | undefined =>
      Atomics.load(posted, 0) == id ? replied[0] : undefined,
    /** The worker took up this job: a read posted while it was busy with
     * something else waits until then. */
    begin: (id: number) => {
      began[0] = clock()
      Atomics.store(taken, 0, id)
    },
    /** when the worker took up this job, or undefined while it has not */
    begun: (id: number): number | undefined =>
      Atomics.load(taken, 0) == id ? began[0] : undefined,
    say: (text: string, past = '') => {
      Atomics.add(head, 0, 1)
      let { written } = encoder.encodeInto(text, bytes)
      Atomics.store(head, 1, written)
      Atomics.store(
        before,
        0,
        encoder.encodeInto(past, bytes.subarray(written)).written,
      )
      since[0] = clock()
      Atomics.add(head, 0, 1)
    },
    /** the operation, how long the worker has been in it, and what its read
     * had finished before it */
    read: (): { text: string; ms: number; past?: string } | undefined => {
      // A concurrent update is retried a bounded number of times.
      for (let i = 0; i < 3; i++) {
        let version = Atomics.load(head, 0)
        if (version % 2) continue
        let end = Atomics.load(head, 1), at = since[0]
        let value = bytes.slice(0, end)
        let past = bytes.slice(end, end + Atomics.load(before, 0))
        if (version == Atomics.load(head, 0)) {
          return {
            text: decoder.decode(value),
            ms: clock() - at,
            ...past.length ? { past: decoder.decode(past) } : {},
          }
        }
      }
    },
  }
}

// How many of a read's longest finished statements are named, and how much of
// each one's text.
let LONGEST = 2
let TEXT = 300

/** Keep the open operations and a tally of the statements finished before
 * them, with every SQL value masked by its producer. */
export let readOperations = (
  graph: object,
  say: (text: string, past?: string) => void,
): () => void => {
  let open = new Map<string, string>()
  let count = 0, total = 0, past = ''
  let longest: { ms: number; sql: string }[] = []
  let finished = (event: Event) => {
    let ms = event.duration ?? 0
    count++
    total += ms
    if (longest.length < LONGEST || ms > longest.at(-1)!.ms) {
      let sql = (event.sql ?? event.name).slice(0, TEXT)
      longest = [...longest, { ms, sql }].sort((a, b) => b.ms - a.ms)
        .slice(0, LONGEST)
    }
    past = `${count} statements in ${Math.round(total)} ms, the longest ` +
      longest.map((s) => `${Math.round(s.ms)} ms: ${s.sql}`).join(', then ')
  }
  return channel(graph).subscribe((event: Event) => {
    if (event.stage == 'instant') return
    if (event.stage == 'start') {
      open.set(
        event.id,
        `${event.kind} ${event.name}${event.sql ? `: ${event.sql}` : ''}`,
      )
    } else {
      open.delete(event.id)
      if (event.kind == 'sql') finished(event)
    }
    let operation = [...open.values()].at(-1)
    say(operation ?? 'query returned; preparing its reply', past)
  }, { history: false })
}
