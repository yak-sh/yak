// Restore a Store's alarm from recorded work, including when a listing opens
// without starting the full graph or ringing any workers.
import { earliest } from '@yaks/durable-object/alarm'
import { once } from '@yaks/durable-object/stage'
import type { Graph } from '@yaks/graph'
import { late, soonest } from '@yaks/wake'

type At = number | null

type Host = {
  graph: () => Graph
  now: () => number
  yield: () => Promise<void>
  armed: (now: number) => Promise<At>
  ringing: () => boolean
  dormant: () => boolean
  starting: () => boolean
  work: (now: number) => Promise<At>
  owed: (now: number, work: At) => Promise<At>
  arm: (at: At, reason: string) => Promise<void>
  apart: <T>(run: () => T) => T
  keep: (run: Promise<void>) => void
  report: (error: unknown, request: string) => void
}

type Recovery = {
  /** A copy or a restore intentionally started without an alarm. */
  unrung: (value: boolean) => void
  full: () => Promise<At>
  listing: (graph: Graph, lexicon: () => At, eids: () => At) => void
}

export let alarmRecovery = (host: Host): Recovery => {
  let listing = once(), recovering: Promise<At> | null = null
  let unrung = false, unarmed = false
  let inactive = () => host.starting() || host.dormant()

  // Let a committing write arm its alarm before checking; look before ringing
  // the workers, which can themselves write and arm it. Report a loss once.
  let full = async (): Promise<At> => {
    await host.yield()
    let now = host.now()
    let lost = !unrung && (unarmed ||
      !host.ringing() && await host.armed(now) == null)
    unarmed = unrung = false
    let work = await late(host.graph(), now) ? now : null
    work = earliest(work, await host.work(now))
    let owed = await host.owed(now, work)
    await host.arm(owed, 'recovery')
    if (work != null && lost && !host.dormant()) {
      host.report(
        new Error('a store owed work and had lost its alarm'),
        'lost alarm',
      )
    }
    return owed
  }

  let light = async (
    g: Graph,
    lexicon: () => At,
    eids: () => At,
  ): Promise<void> => {
    await host.yield()
    if (inactive()) return
    let now = host.now()
    let next = await soonest(g, now)
    // The listing only opens the storage graph. Arm the alarm so a full boot
    // can ring the workers for these runs.
    let unset = await host.armed(now) == null
    let effect = unset && (await late(g, now) ||
        g.vocab.comp('effect') &&
          (await g.read('.effect.state=pending&.limit=1', { unordered: true }))
            .length)
      ? now
      : null
    unarmed = unset && (next ?? effect) != null
    let unread = lexicon()
    if (!inactive()) {
      await host.arm(earliest(next, effect, unread, eids()), 'listing recovery')
    }
  }
  return {
    unrung: (value) => {
      unrung = value
    },
    full: () => recovering ??= full().finally(() => recovering = null),
    listing: (g, lexicon, eids) =>
      host.keep(
        listing.run(() => host.apart(() => light(g, lexicon, eids)))
          .catch((error) => host.report(error, 'owed alarm')),
      ),
  }
}
