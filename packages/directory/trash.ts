// Current trash state and its acknowledged dormancy delivery.
import type { ReadTx } from '@yaks/graph'
import type { Children } from '@yaks/host/children'
import { storeOf } from '@yaks/platform/door'
import { spaceOf } from '@yaks/platform/directory-space'
import { storeName } from '@yaks/platform/names'
import { KERNEL } from '@yaks/platform/store-waking'
import { appAbout } from './directory.ts'

/** The trash's calendar cadence; Cron Triggers only supply its heartbeat. */
export let DAILY: string = '20 4 * * *'

/** Where the present is read from: the effect's transaction, or the
 * directory over its door (workers/yak erase.ts `woken`). */
export type Rows = Pick<ReadTx, 'get'>

// Read the present on every attempt, including a restore that overtook a
// failed trash delivery. Space trash never changes an app's own trash mark.
let stateOf = async (tx: Rows, eid: string) => {
  let [row] = await tx.get([eid])
  if (!row?.app || row.tombstone) return null
  let app = appAbout(row as Parameters<typeof appAbout>[0])
  let [parent] = await tx.get([app.space])
  if (!parent?.space || parent.tombstone) return null
  let space = spaceOf(parent as Parameters<typeof spaceOf>[0])
  return {
    name: storeName(space, app),
    asleep: !!(row.trashed || parent.trashed),
  }
}

/** Tell an app's store whether it is in the trash, until what it was told is
 * still so. */
export let delivered = async (
  children: Children,
  tx: Rows,
  eid: string,
): Promise<void> => {
  // A concurrent restore/trash can commit while the external call is in
  // flight. Before settling, deliver any newer state too. If this process
  // dies between delivery and settlement, the durable run reads it afresh.
  for (;;) {
    let state = await stateOf(tx, eid)
    if (!state) return
    let door = storeOf(children, state.name)
    let response = await door(
      state.asleep ? '/dormant' : '/revive',
      { method: 'POST' },
      KERNEL,
    )
    if (!response.ok) {
      throw new Error(`${response.status} ${await response.text()}`)
    }
    await response.body?.cancel()
    let now = await stateOf(tx, eid)
    if (!now || now.name == state.name && now.asleep == state.asleep) return
  }
}
