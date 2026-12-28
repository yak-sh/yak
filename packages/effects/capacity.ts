// A slot is the run's own claim. There is nothing else to release, renew or
// recover. The snapshot keeps a saturated queue out of discovery. A shared
// worker checks the same limit in the claim transaction to settle a race.
import type { Access, Below } from '@yaks/graph'
import { and, eq, fields, gt, limit } from '@yaks/query'
import type { Slot } from './registry.ts'
import type { Run } from './pool.ts'

type Capacity = { key: string; left: number; expiry: number; below?: Below }

export let capacity = async (
  g: Access,
  handlers: Slot[],
  now: number,
  local?: Iterable<Run>,
): Promise<Map<string, Capacity>> => {
  let keys = new Map<string, Capacity>()
  let byName = new Map<string, Capacity>()
  for (let { id, effect } of handlers) {
    if (!effect?.resource) continue
    let { key, slots } = effect.resource
    let room = keys.get(key)
    if (!room) {
      room = { key, left: slots, expiry: Infinity }
      keys.set(key, room)
      if (!local) {
        let query = and(
          eq('effect.resource', key),
          eq('effect.state', 'pending'),
          gt('effect.lease_expiry', new Date(now).toISOString()),
        )
        room.below = { query, count: slots }
        let claims = await g.rows(
          and(...query.clauses, limit(slots), fields('effect.lease_expiry')),
          { unordered: true, keyed: true },
        )
        room.left -= claims.length
        for (let claim of claims) {
          room.expiry = Math.min(
            room.expiry,
            Date.parse(String(claim['effect.lease_expiry'])),
          )
        }
      }
    }
    byName.set(id, room)
  }
  if (local && keys.size) {
    for (let run of local) {
      let room = byName.get(run.handler)
      if (room) room.left--
    }
  }
  return byName
}
