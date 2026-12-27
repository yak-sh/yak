import type { Comp } from '@yaks/graph'
import { mint } from '@yaks/graph/mint'
import { flag, refuse, text } from '@yaks/tools/arguments'
import type { Answer } from '@yaks/platform/app-answer'
import type { Directory } from '@yaks/platform/directory-client'
import type { Restorable } from './store-recovery.ts'
import type { Bundle } from '@yaks/graph'
import type { App, Space } from '@yaks/platform/directory-types'
import { mark, moment, oldest, putBack, recorded } from './store-recovery.ts'
import { owner, type Reach } from '@yaks/platform/tool-reach'

type RestoreWork = {
  person: string
  directory: Pick<Directory, 'restores'>
  operatorRecovery: (space: string) => Restorable
  recordRestore: (rows: Bundle[]) => Promise<void>
  refreshServing: (app: string) => Promise<unknown>
}

let restorable = async (
  reach: Reach,
  work: RestoreWork,
  args: Comp,
  operator: boolean,
) => {
  if (operator) {
    let { space } = owner(await reach.space(args, true))
    return {
      space,
      of: space as App | Space,
      name: `${space.slug}'s Operator`,
      store: work.operatorRecovery(space.eid),
      again: 'store_restore(operator: true',
    }
  }
  if (args.app == null) {
    throw refuse('arguments', 'app: the app whose store to put back')
  }
  let { space, app, store } = await reach.app(args, true)
  return {
    space,
    of: app as App | Space,
    name: `${space.slug}/${app.slug}'s store`,
    store,
    again: `store_restore(app: '${app.slug}'`,
  }
}

/** Restore an app's store or a space's Operator while recording the way back. */
export let restore = async (
  reach: Reach,
  work: RestoreWork,
  args: Comp,
): Promise<Answer> => {
  let operator = args.operator != null && flag(args.operator, 'operator')
  let { space, of, name, store, again } = await restorable(
    reach,
    work,
    args,
    operator,
  )
  let past = await work.directory.restores(of, operator)
  // What has been done to this store already, newest first — read before
  // and said after, so the answer to "what happened here" is the same
  // whether or not this call is the thing that happens.
  let story = past.length
    ? '\n\nPut back before:\n' +
      past.map((r) => `- ${r.at}: requested ${r.to}`).join('\n')
    : ''
  if (args.at == null) {
    // Where it stands is asked even though the answer does not say the
    // bookmark: it is the one question that proves the back end offers
    // recovery at all, and a person told "any moment in 30 days" by a
    // store that cannot do it has been told a comfortable lie.
    await mark(store)
    return {
      text: `${name} can be put back to a moment after its first write ` +
        `since ${oldest().toISOString()} — the last 30 days. ` +
        'The answer says which writes it holds. ' +
        `${again}, at: '<moment>') does it, and nothing moves until you name one.` +
        story,
      space,
    }
  }
  let at = moment(text(args.at, 'at'))
  // The moment of an earlier restore undoes it, from the bookmark it kept.
  let undoes = past.find((r) => r.from && Date.parse(r.at) == at.getTime())
  let receipt = operator ? undefined : mint()
  let done = await putBack(
    store,
    async (r) => {
      await work.recordRestore(recorded(
        operator ? { space: of.eid } : { app: of.eid },
        r,
        receipt,
      ))
    },
    at,
    work.person,
    new Date(),
    !operator,
    undoes?.from,
    receipt,
    past,
  )
  // Uploads made after `at` are named by no row now, though nothing
  // deleted them.
  if (!operator) await work.refreshServing(of.eid)
  let { holds } = done
  let when = undoes
    ? `the saved state before the restore requested at ${at.toISOString()}`
    : holds
    ? at.toISOString()
    : `a recovery point selected using the requested time ${at.toISOString()}`
  let precision = undoes
    ? ''
    : holds?.lacks
    ? ` It holds every row written up to ${holds.last}. The requested time ` +
      `came during a burst of writes: rows written from ${holds.lacks} on ` +
      'are missing.'
    : holds
    ? ' It holds every row written by then and none written after.'
    : ' The store kept no recovery point of its own for that time, so ' +
      'Cloudflare chose one, which may be a minute early. ' +
      'Cloudflare did not report the actual recovery time. ' +
      'Verify the restored rows: writes made before the requested time can be missing.'
  return {
    text:
      (operator
        ? `${name} is being put back to ${when}. It restarts to pick it up.`
        : `${name} was put back to ${when}. Kept ${done.orders} ` +
          `order${
            done.orders == 1 ? '' : 's'
          } along with payment records and buyer access.`) +
      precision + ` To undo this restore, ${again}, at: '${done.at}').` + story,
    space,
  }
}
