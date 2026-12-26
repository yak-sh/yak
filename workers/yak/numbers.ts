// A number's order and its return (@yaks/phone/number-tools), over this
// Worker's directory, phones and budget.
import { spendLine } from '@yaks/billing/line-spend'
import { left } from '@yaks/billing/meter'
import { ownerSeats } from '@yaks/member/owner-seats'
import type { Keeping } from '@yaks/phone/number-host'
import type { Carrying } from '@yaks/phone/number-tools'
import type { Row } from '@yaks/platform/directory-row'
import { line as q } from '@yaks/query'
import { directoryOf, lineOf, stamp } from './directory.ts'
import { erasure } from '@yaks/store/erasure'
import type { Env } from './env.ts'
import { ledger, settled, spaceNow } from './model-spend.ts'
import { callbackOf } from './number-door.ts'
import { phoneNamed } from './phones.ts'
import { meta } from './speaks.ts'

/** All of {@link carrying} but the directory, for a caller who has one. */
export let carrier = (env: Env): Omit<Carrying, 'directory'> => ({
  clock: env.CLOCK,
  stamp: (body) => stamp(env, body),
  phone: (via) => phoneNamed(env, via),
  settled: (order, dollars) => settled(env, order, dollars),
  erased: (line, now) =>
    erasure('number', line.eid, line.space, now, line.trashed),
})

/** What keeping the numbers takes (@yaks/phone/number-host). */
export let keeping = (env: Env): Keeping => {
  let query: Keeping['query'] = (query) =>
    meta(env).query(query, { live: true })
  let dir = directoryOf(env.STORE)
  return {
    ...carrier(env),
    directory: dir,
    query,
    line: async (eid) => {
      let [row] = await query(q`.entity.eid=${eid}&?phone_line&?trashed`)
      return row?.phone_line ? lineOf(row as Row) : undefined
    },
    seats: (space) => query(ownerSeats(space)),
    ways: async (eid, now) => {
      let space = await spaceNow(env, eid)
      let open = !space.trashed
      return { in: open, out: open && left(space, now) > 0 }
    },
    spendLine: (...charge) => spendLine(ledger(env), ...charge),
    purge: (eids) => dir.purgeTrashEntities(eids),
    callback: (via, own, number) => callbackOf(env, via, own, number),
  }
}
