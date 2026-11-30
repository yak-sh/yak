// The server owns result membership and projection. A remote watch only
// folds the frames for its query, including payload riders and peer patches.
import type { Bundle, Eid, Reduced } from '@yaks/graph'
import type { Coverage, Frame } from '@yaks/sync'
import { landRelay, type Relay, withRelay } from './remote-relay.ts'

export let reducedOf = (f: Frame): Reduced | undefined =>
  f.count != null
    ? { count: f.count }
    : f.tally
    ? { tally: f.tally }
    : f.distinct
    ? { distinct: f.distinct }
    : undefined

export type Answer = {
  land: (frame: Frame, own: Bundle[]) => void
  relay: (bundles: Bundle[]) => boolean
  rows: () => Bundle[]
  stored: () => Bundle[]
  committed: (next: Bundle[]) => void
}

export let answer = (): Answer => {
  let rows = new Map<Eid, Bundle>()
  let riders = new Map<Eid, Bundle>()
  let coverage = new Map<Eid, Coverage | undefined>()
  let relays = new Map<Eid, Relay>()
  let relay = (bundles: Bundle[]) => {
    let changed = false
    for (let b of bundles) {
      if (landRelay({ rows, coverage, relays }, b)) changed = true
    }
    return changed
  }
  return {
    relay,
    stored: () => [...rows.values()],
    committed: (next) => {
      rows = new Map(next.map((row) => [row.entity.eid, row]))
    },
    land: (f, own) => {
      if (f.reset) {
        rows.clear()
        riders.clear()
        relays.clear()
        coverage.clear()
      }
      for (let row of f.bundles ?? []) {
        let eid = row.entity.eid
        rows.set(eid, row)
        coverage.set(eid, f.coverage?.[eid])
      }
      relay(f.relay ?? [])
      if (f.bundles?.length && own.length) relay(own)
      for (let eid of f.gone ?? []) {
        rows.delete(eid)
        relays.delete(eid)
        coverage.delete(eid)
      }
      for (let eid of f.peerGone ?? []) riders.delete(eid)
      for (let row of f.peers ?? []) riders.set(row.entity.eid, row)
    },
    rows: () => {
      if (!relays.size && !riders.size) return [...rows.values()]
      let out = new Map<Eid, Bundle>()
      for (let [eid, row] of rows) {
        out.set(eid, withRelay(row, relays.get(eid)))
      }
      for (let [eid, rider] of riders) {
        let held = out.get(eid)
        let row = { ...held, ...rider }
        for (let key in held) {
          let a = held[key], b = rider[key]
          if (a && b && typeof a == 'object' && typeof b == 'object') {
            row[key] = { ...a, ...b }
          }
        }
        out.set(eid, row)
      }
      return [...out.values()]
    },
  }
}
