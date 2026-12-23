// A person's own machine answering their Operator: who a machine serves and
// through which space's tunnel it is reached, which of a conversation's turns
// it is asked for whole, and the line that tells the conversation once that a
// hosted model answers in its place. How a step is sent there and what it
// falls to is @yaks/model/machine's; the tunnel itself is @yaks/tunnel's. The
// host lends what only it has: its directory and the call through a tunnel.
import { type Graph, mint } from '@yaks/graph'
import type { ModelError, Request } from '@yaks/model'
import { turnOf } from '@yaks/model/machine'
import { line } from '@yaks/query'
import { topOf } from '@yaks/session'
import type { Seat } from './directory-decisions.ts'
import type { Space } from './directory-types.ts'

type Tunneled = Pick<Space, 'eid' | 'tunnel' | 'tunnelTrashed'>

/** A machine as the `fetch` that reaches it, or null where none serves. */
export type Reached = Promise<typeof fetch | null>

/**
 * The machine that answers an Operator's model steps for `person` in `space`,
 * or null: the space has a tunnel, `reach` finds the person its owner, and
 * they are a platform admin (`admin`). This is the one place that says only an
 * admin's Operator is served by a machine (D-153799). Everyone else's turn in
 * the same space is answered by a hosted model: an Operator has the
 * permissions of the person it is talking with, and a subscription is its
 * owner's alone.
 *
 * ```ts
 * import { equal } from '@yaks/testing'
 * import { machineFor } from './operator-machine.ts'
 * let tunnel = { id: 't', service: 's', adopted: false }
 * let serves = async (space: object, admin: boolean, person = 'ada') =>
 *   !!await machineFor(space as never, person, {
 *     admin: () => Promise.resolve(admin),
 *     reach: () => Promise.resolve(fetch),
 *   })
 * equal(await serves({ eid: 'a', tunnel }, true), true)
 * equal(await serves({ eid: 'a', tunnel }, false), false)
 * equal(await serves({ eid: 'a', tunnel }, true, ''), false)
 * equal(await serves({ eid: 'a', tunnel: null }, true), false)
 * equal(await serves({ eid: 'a', tunnel, tunnelTrashed: 'then' }, true), false)
 * ```
 */
export let machineFor = async (
  space: Tunneled,
  person: string,
  lent: { admin: () => Promise<boolean>; reach: () => Reached },
): Reached => {
  if (!space.tunnel || space.tunnelTrashed || !person) return null
  // Neither needs the other's answer, so both are asked at once.
  let [chief, fetch] = await Promise.all([lent.admin(), lent.reach()])
  return chief ? fetch : null
}

/** The space whose tunnel goes to a person's machine when `from` has none:
 * of the others they own (`seats`), their own, else the only one. */
export let homeOf = (
  seats: Pick<Seat, 'space' | 'own'>[],
  from: string,
): Space | undefined => {
  let owned = seats.filter(({ space }) =>
    space.eid != from && !space.trashed && space.tunnel && !space.tunnelTrashed
  )
  return (owned.find((s) => s.own) ??
    (owned.length == 1 ? owned[0] : undefined))?.space
}

/** Whether a machine is asked for the whole turn a step begins: only words a
 * person said to the conversation itself. The machine's agent answers with its
 * own tools, so a turn the platform started (`system`), which acts through the
 * Operator's, goes there a step at a time. */
export let wholeTurn = async (
  g: Graph,
  session: string | undefined,
  req: Request,
): Promise<boolean> => {
  if (!session || !turnOf(req) || await topOf(g, session) != session) {
    return false
  }
  let [newest] = await g.read(
    line`.entry.session=${session}&.intake&!notice&?system&.order=-entry.seq&.limit=1`,
  )
  return !newest?.system
}

// What a conversation is told when its person's own machine could not answer
// a step and a hosted model answers instead.
const HOSTED =
  "The person's own machine did not answer this request, so a hosted model is answering instead of their subscription, and the space pays for it. Tell them so in one short sentence in your reply, once. Carry on with what they asked."

/** The line that tells a conversation a hosted model is answering it
 * (`operator_hosted`): `fell` says it once (@yaks/model/machine `falling`),
 * and `returned` marks it completed when the machine answers again, after
 * which it can be said anew. A helper's step says nothing of its own; its
 * conversation's next step meets the same machine. */
export let hostedLine = (
  g: Graph,
  sessionOf: (ask?: string) => Promise<string | undefined>,
): {
  fell: (req: Request, error: ModelError) => Promise<Request>
  returned: (session: string) => Promise<void>
} => {
  let standing = async (session: string) => {
    let [row] = await g.read(
      line`.entry.session=${session}&.operator_hosted&!completed&.limit=1&.fields=entity.eid`,
    )
    return row?.entity.eid
  }
  // The sessions read this wake with no such line standing.
  let clear = new Set<string>()
  return {
    returned: async (session) => {
      if (clear.has(session)) return
      let eid = await standing(session)
      if (eid) {
        await g.apply([{ entity: { eid }, completed: {} }], { trusted: true })
      }
      clear.add(session)
    },
    fell: async (req, error) => {
      let session = await sessionOf(req.call)
      if (
        !session || await topOf(g, session) != session ||
        await standing(session)
      ) return req
      clear.delete(session)
      await g.apply([{
        entity: { eid: mint() },
        entry: { session, from: 'the system' },
        notice: {},
        content: { body: HOSTED },
        operator_hosted: { code: error.code },
      }], { trusted: true })
      return {
        ...req,
        items: [...req.items, {
          kind: 'user',
          text: 'From the system:\n' + HOSTED,
        }],
      }
    },
  }
}
