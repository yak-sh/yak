import { after } from '@yaks/fp'
import type { Bundle, Tx } from '@yaks/graph'
import { derivedEid } from '@yaks/graph/identity'

export type BuildSlot = { at: number; interval: number }

export let BOOK_BUILD = '$bookBuild'
// Three starts per minute leave room on the 4M TPM project when first
// builds use about 1M input tokens apiece.
let BUILD_INTERVAL = 20_000
let BURST = 4
let tail = derivedEid('yaks.app|build-queue')

/** Spread the start of new spaces' builds across the shared model account.
 * The tail carries unspent burst capacity as time behind the present. */
let scheduleBuild = (
  previous: number,
  now: number,
  interval: number,
) => {
  let next = Math.max(previous, now - (BURST - 1) * interval) + interval
  return { tail: next, slot: { at: Math.max(now, next - interval), interval } }
}

/** Book once for each space. The directory reads and advances the schedule
 * in one transaction across all of the spaces' independent Builders. */
export let bookBuild = (
  tx: Pick<Tx, 'get'>,
  space: string,
  now: number,
  interval = BUILD_INTERVAL,
): Bundle[] | Promise<Bundle[]> =>
  after(tx.get([space, tail], ['build_slot']), (rows): Bundle[] => {
    let held = rows.find((row) => row.entity.eid == space)
    if (held?.build_slot) {
      return [{ entity: held.entity, build_slot: held.build_slot }]
    }
    let clock = rows.find((row) => row.entity.eid == tail)?.build_slot as
      | Pick<BuildSlot, 'at'>
      | undefined
    let booked = scheduleBuild(clock?.at ?? -Infinity, now, interval)
    return [
      { entity: { eid: space }, build_slot: booked.slot },
      { entity: { eid: tail }, build_slot: { at: booked.tail } },
    ]
  })

/** The waiting places in a continuous run of scheduled starts, including
 * this one. Once due, show that the Operator is about to start. */
export let buildPosition = ({ at, interval }: BuildSlot, now: number): number =>
  Math.max(0, Math.ceil((at - now) / interval))

export let buildWait = (position: number): string =>
  position
    ? `Position ${position} in the build queue.`
    : 'Your build is starting.'
