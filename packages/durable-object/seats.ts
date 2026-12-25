/**
 * Sockets that stand by their person's seat: the level the host's directory
 * gives them, which can be taken away while a socket is open.
 *
 * A socket holds the level its handshake read, checked on every frame in and
 * every delivery out without asking the directory. It is read again when the
 * host says a seat moved (`reseat`), once more for a socket accepted just
 * after one moved, and on a frame or delivery once the held read is older than
 * {@link FRESH}, so a notice that was lost costs that long. One whose level is
 * no longer admitted hears nothing more, and closes.
 *
 * What each person reads is the graph's to say: a socket's read carries its
 * `person` and `level`, and @yaks/api sends it only the rows the graph's
 * plugins scope to them (@yaks/graph `Plugin.scope`).
 *
 * @module
 */
import type { ReadOpts } from '@yaks/graph'
import { after, type Clock, system } from '@yaks/fp'
import { type Hibernation, sockets } from './sockets.ts'

/** How long a socket's held level stands unread, in milliseconds. */
export let FRESH = 30_000

/** How long a held level stands that the directory could not confirm: a read
 * that fails keeps the hold and is tried again a FRESH later, and once the
 * level was last read longer ago than this, the socket closes. */
export let LAPSE = 10 * 60_000

type Level = string | null
// A socket's read as it is held: `seated` is when its `level` was read.
type Held = ReadOpts & { seated?: number }

type Plumbing = NonNullable<Parameters<typeof sockets>[3]>

/** What {@link seated} asks of its host, beside what `sockets` takes. */
export type Seats = Omit<Plumbing, 'authorize'> & {
  /** The level the reader has now, or null for none. It is given the read
   * the socket was accepted with, less its level. */
  seat: (read: ReadOpts) => Promise<Level>
  /** Whether a level may hold a socket. */
  admits: (level: Level) => boolean
  clock?: Clock
}

/** The sockets of {@link seated}. */
export type Seated = ReturnType<typeof sockets> & {
  /** A seat moved: each reader with a socket here has their level read again,
   * once, and one no longer admitted is closed. A level that could not be
   * read is left as it was, and the failure thrown, so the host tells again. */
  reseat: () => Promise<void>
}

// Who a held read is for: all of it but the level and when that was read.
let reader = (
  { level: _level, seated: _seated, ...who }: Held,
): [string, ReadOpts] => [JSON.stringify(who), who]

/** `sockets(subs, ctx)`, each standing by its person's seat. A read accepted
 * with a `level` holds it; one without has it read on its first frame. */
export let seated = (
  subs: Parameters<typeof sockets>[0],
  ctx: Hibernation,
  report: ((error: Error) => void) | undefined,
  { seat, admits, clock = system, ...opts }: Seats,
): Seated => {
  // When a seat last moved, as the host said.
  let moved = -Infinity
  // Each reader's level as it is being read, and when a read of it last
  // failed.
  let confirming = new Map<string, Promise<Level>>()
  let missed = new Map<string, number>()
  // A reader's level read again, and each of their sockets holding it. A read
  // under way is shared unless `again` (a seat moved since it began), and only
  // the last one begun is held.
  let confirm = (held: Held, again = false): Promise<Level> => {
    let [at, who] = reader(held)
    let under = confirming.get(at)
    if (under && !again) return under
    let asked = clock.now()
    let reading: Promise<Level> = seat(who).then(
      async (level) => {
        if (confirming.get(at) !== reading) return level
        missed.delete(at)
        await live.restand((read) =>
          read && reader(read)[0] == at
            ? { ...read, level, seated: asked } as Held
            : read
        )
        return level
      },
      (e) => {
        missed.set(at, clock.now())
        if (!again) report?.(e)
        throw e
      },
    ).finally(() => {
      if (confirming.get(at) === reading) confirming.delete(at)
    })
    confirming.set(at, reading)
    return reading
  }
  let levelOf = (held: Held): Level | Promise<Level> => {
    let { level = null, seated } = held, now = clock.now()
    let age = seated == undefined ? Infinity : now - seated
    if (age < FRESH) return level
    // A level never dated has nothing to stand on while it can't be read.
    let kept = age > LAPSE ? null : level
    let failed = missed.get(reader(held)[0]) ?? -Infinity
    return now - failed < FRESH ? kept : confirm(held).catch(() => kept)
  }
  let live = sockets(subs, ctx, report, {
    ...opts,
    authorize: (_read, _writer, held) =>
      !!held?.person && after(levelOf(held), admits),
  })
  return {
    ...live,
    accept: (request, read, writer, socket) => {
      let holds = read?.level !== undefined
      let held: Held | undefined = holds
        ? { ...read, seated: clock.now() } as Held
        : read
      let answer = live.accept(request, held, writer, socket)
      // The handshake read this level before the socket reached here, so a
      // notice that came in the meantime found no socket of theirs.
      if (held && holds && clock.now() - moved < FRESH) {
        ctx.waitUntil?.(confirm(held).then(() => {}, () => {}))
      }
      return answer
    },
    reseat: async () => {
      moved = clock.now()
      let readers = new Map<string, Held>()
      for (let ws of ctx.getWebSockets()) {
        let read = (ws.deserializeAttachment() as { read?: Held } | null)?.read
        if (read?.person) readers.set(reader(read)[0], read)
      }
      let read = await Promise.allSettled(
        [...readers.values()].map((held) => confirm(held, true)),
      )
      let failed = read.find((r) => r.status == 'rejected')
      if (failed) throw failed.reason
    },
  }
}
