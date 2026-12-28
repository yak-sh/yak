// A person's own machine answering their Operator: who a machine serves and
// through which space's tunnel it is reached ({@link machinesOf}), the legs a
// step is asked of there, with the hosted model it falls to
// ({@link machineLegs}), the turns that wait for the machine instead
// ({@link unasked}), and the line that tells the conversation once that a
// hosted model answers in its place. How a step is sent there and what falls
// is @yaks/model/machine's; the tunnel itself is @yaks/tunnel's. The host
// lends what only it has: its directory, the call through a tunnel, the
// hosted model, and the accounting each leg is asked through.
import { workingAt } from './operator-working.ts'
import { type Comp, type Graph, identityEid, mint } from '@yaks/graph'
import {
  accountEid,
  type Model,
  ModelError,
  type Request,
  windows,
} from '@yaks/model'
import {
  falling,
  type Leg,
  type Lends,
  MACHINE,
  MACHINE_ONLY,
  machineTurns,
  namesFor,
  turnOf,
} from '@yaks/model/machine'
import { accountFrom, forwarding } from '@yaks/model/step'
import { line } from '@yaks/query'
import { type Deps, personWaits, topOf } from '@yaks/session'
import type { Calling } from '@yaks/tunnel/hosted'
import { reached } from '@yaks/workerd/hops'
import type { Seat } from '@yaks/platform/directory-decisions'
import type { Role, Space } from '@yaks/platform/directory-types'
import { personaFor } from './operator-model.ts'
import { payingOf } from './operator-root.ts'
import { cameBy, UNASKED } from './operator-source.ts'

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

// The space whose tunnel goes to a person's machine when `from` has none:
// of the others they own (`seats`), their own, else the only one.
let homeOf = (
  seats: Pick<Seat, 'space' | 'own'>[],
  from: string,
): Space | undefined => {
  let owned = seats.filter(({ space }) =>
    space.eid != from && !space.trashed && space.tunnel && !space.tunnelTrashed
  )
  return (owned.find((s) => s.own) ??
    (owned.length == 1 ? owned[0] : undefined))?.space
}

// Whether a machine is asked for the whole turn a step begins: only words a
// person said to the conversation itself. The machine's agent answers with its
// own tools, so a turn the platform started (`system`), which acts through the
// Operator's, goes there a step at a time.
let wholeTurn = async (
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

let comp = (row: unknown, name: string) =>
  (row as Record<string, Comp | undefined> | undefined)?.[name]

// The session an ask is an entry of.
let sessionOf = async (g: Graph, ask?: string) => {
  let [row] = ask ? await g.get([ask], ['entry']) : []
  let session = comp(row, 'entry')?.session
  return session ? String(session) : undefined
}

/** The machine a session's step is asked of, or none. `only` is explicit
 * machine-only work. */
export type At = (session?: string, only?: boolean) => Reached

/**
 * Which machine a session's step reaches (`at`), whether one serves a person
 * in a space (`serves`), and the model it answers their words with before any
 * other (`first`). `reach` goes to the machine behind a space's tunnel
 * ({@link machineFor}), and `mine` is the model asked of it where the
 * persona names none.
 *
 * ```ts
 * import { identityEid } from '@yaks/graph'
 * import { equal } from '@yaks/testing'
 * import { machinesOf } from './operator-machine.ts'
 * let space = { eid: 'a' } as never
 * let first = (on: boolean, admin: boolean, provider = 'machine') =>
 *   machinesOf({
 *     g: {
 *       get: () =>
 *         Promise.resolve([{ using: { provider: identityEid('provider', [provider]) } }]),
 *     } as never,
 *     own: () => 'a',
 *     dir: () => ({ seat: () => Promise.resolve({ role: 'owner' }) }) as never,
 *     admin: () => Promise.resolve(admin),
 *     reach: () => Promise.resolve(on ? fetch : null),
 *     mine: 'sol',
 *   }).first
 * equal(await first(true, true)(space, 'ada')(), 'sol')
 * equal(await first(true, true, 'openai')(space, 'ada')(), undefined)
 * // A machine that is away is passed over, except by its owner's routine news.
 * equal(await first(false, true)(space, 'ada')(), undefined)
 * equal(await first(false, true)(space, 'ada', true)(), 'sol')
 * equal(await first(false, false)(space, 'ada', true)(), undefined)
 * ```
 */
export let machinesOf = ({ g, own, dir, admin, reach, mine }: {
  g: Graph
  /** the space the store `g` is */
  own: () => string | undefined | Promise<string | undefined>
  dir: () => {
    at: (space: string) => Promise<Space | null>
    seats: (person: string, role: 'owner') => Promise<Seat[]>
    seat: (space: string, person: string) => Promise<{ role?: Role | null }>
  }
  admin: (person: string) => Promise<boolean>
  reach: (space: Space, person: string, via?: Calling['via']) => Reached
  mine: string
}): {
  at: At
  serves: (space: Space, person: string) => (from: string) => Promise<boolean>
  first: (
    space: Space,
    person: string,
    background?: boolean,
  ) => () => Promise<string | undefined>
} => {
  // Only explicit machine-only work may use the caller's personal tunnel
  // from another space. This fetch is used solely by the model step relay.
  let local: typeof reach = async (space, person, via) => {
    let there = await reach(space, person, via)
    if (there) return there
    let home = homeOf(await dir().seats(person, 'owner'), space.eid)
    return home ? reach(home, person, via) : null
  }
  return {
    // The one that serves the person the session works for, read as the step
    // is asked, so a session is never answered by a machine its person has no
    // claim to.
    at: async (session, only = false) => {
      let person = session && (await workingAt(g, session))?.person
      let at = person && await own()
      let space = at ? await dir().at(at) : undefined
      if (!session || !person || !space || space.trashed) return null
      return (only ? local : reach)(space, person, () => topOf(g, session))
    },
    serves: (space, person) => async (from) =>
      !!await (from == MACHINE_ONLY ? local : reach)(space, person),
    // Where the space's persona chose its owner's machine (`using` naming the
    // provider `machine`) and a machine serves them: the model `using` names,
    // else `mine`. No persona chooses it unless its owner sets it, so every
    // Operator answers on the hosted model. An owner's routine news
    // (`background`) names the machine even while it is away, and waits.
    first: (space, person, background = false) => async () => {
      let [row] = await g.get([personaFor(space.eid)], ['using'])
      let using = comp(row, 'using')
      if (using?.provider != identityEid('provider', [MACHINE])) return
      if (
        !await reach(space, person) &&
        !(background && await admin(person) &&
          (await dir().seat(space.eid, person)).role == 'owner')
      ) return
      let [named] = using.model ? await g.get([String(using.model)]) : []
      return String(comp(named, 'model')?.name ?? mine)
    },
  }
}

/** Whether the turn a session takes was started without its person asking at
 * that moment: the newest words of its conversation are routine news
 * (./operator-source.ts `UNASKED`), or it is scheduled work's helper. Such a
 * turn never falls to a hosted model, which would spend the space's money
 * nobody chose to spend: it waits for its person's machine. */
export let unasked = async (g: Graph, session?: string): Promise<boolean> => {
  if (!session) return false
  let top = await topOf(g, session)
  let [[work], [said]] = await Promise.all([
    g.get([top], ['occurrence']),
    g.read(
      line`.entry.session=${top}&.content&.using&!ask&.order=-entry.seq&.limit=1&.fields=channel.name,operator_channel.channel`,
    ),
  ])
  let channel = said && cameBy(said).name
  return !!work?.occurrence || UNASKED.has(String(channel ?? ''))
}

let local = identityEid('provider', [MACHINE_ONLY])

/** The account a `machine-only` step is asked on, which the machine's own
 * router gives (@yaks/harness/routes `/model/account`): work a person waits on
 * runs up to the plan's limit, and the rest waits for weekly pace in this
 * store's queue. The account's row, and that of the model a tier was given,
 * are written here for the step's `using` to point at. Any other provider
 * keeps no account. */
export let machineAccount = (
  { g, at }: { g: Graph; at: At },
): NonNullable<Deps['account']> =>
async (using, step) => {
  let session = step?.session
  if (using?.provider != local || !session) return { using }
  // Work that queues waits for a machine that is away; any other step meets
  // the same silence as it is asked, and says so.
  let away = (why: string) =>
    using.grade || using.only ? { using, spent: why } : { using }
  let fetch = await at(session, true)
  if (!fetch) return away('No machine serves the person this work is for.')
  let realtime = using.realtime === true || await personWaits(g, session)
  let given
  try {
    given = await accountFrom(fetch, {
      using: { ...using, realtime },
      continuing: step?.continuing,
    })
  } catch (error) {
    if (!(error instanceof ModelError)) throw error
    return away(`The machine did not answer: ${error.message}.`)
  }
  if (given.spent) return { using, spent: given.spent }
  let { home, over, model, provider } = given
  let asked = {
    ...using,
    ...model ? { model: identityEid('model', [model.name]) } : {},
    ...home ? { account: accountEid(home) } : {},
  }
  let from = provider && identityEid('provider', [provider])
  let rows = [
    ...from ? [{ entity: { eid: from }, provider: { name: provider } }] : [],
    ...model ? [{ entity: { eid: String(asked.model) }, model }] : [],
    ...home
      ? [{
        entity: { eid: accountEid(home) },
        account: { home, ...from ? { provider: from } : {} },
      }]
      : [],
  ]
  let held = new Set(
    (await g.get(rows.map((b) => b.entity.eid), [
      'provider',
      'model',
      'account',
    ])).filter((b) => b?.provider || b?.model || b?.account)
      .map((b) => b.entity.eid),
  )
  let fresh = rows.filter((b) => !held.has(b.entity.eid))
  if (fresh.length) await g.apply(fresh, { trusted: true })
  if (model) {
    await windows(g, [{ name: model.name, context: model.context }])
  }
  return {
    using: asked,
    ...home ? { home } : {},
    ...over ? { over } : {},
  }
}

/** The providers `machine` and `machine-only`: one model step forwarded to
 * the machine `at` finds, which nothing here charges for. */
export let machineSteps = (
  { g, at, lends }: { g: Graph; at: At; lends: Lends },
): Record<typeof MACHINE | typeof MACHINE_ONLY, Model> => {
  // The windows a machine serves its models with, which the machine,
  // answering only steps, never lists.
  let sized = lends.map(({ model, context }) => ({ name: model, context }))
  let step = (only: boolean): Model => async (req) => {
    let session = only
      ? (await payingOf(g, req.call)).session
      : await sessionOf(g, req.call)
    let fetch = reached('machine', await at(session, only))
    if (!fetch) {
      throw new ModelError(
        'unreachable',
        'No machine serves the person this conversation is with',
      )
    }
    // Its model's row takes that window for the conversation's next step.
    await windows(g, sized)
    return forwarding({ fetch })(req)
  }
  return { [MACHINE]: step(false), [MACHINE_ONLY]: step(true) }
}

/**
 * The models a step asked of `machine` or `machine-only` is answered by
 * (@yaks/model/machine `falling`). On `machine`, the person's own words are
 * asked of the machine as a whole turn, then a step of each provider it lends,
 * then the `hosted` model, which `fell` is told of; a turn nobody asked for
 * ({@link unasked}) has no hosted leg, so it waits for the machine. On
 * `machine-only` there is never a hosted leg, and nothing waits.
 *
 * `free` is the host's accounting for a leg the space is charged nothing for;
 * `hosted` answers a model already charged as any hosted step is. `steps` are
 * the uncharged providers ({@link machineSteps}).
 */
export let machineLegs = (
  { g, at, steps, lends, free, hosted, fell, reads, result, report }: {
    g: Graph
    at: At
    steps: Record<string, Model>
    lends: Lends
    free: (model: Model, from: string) => Model
    hosted: () => Promise<Leg>
    fell: (req: Request, error: ModelError) => Promise<Request>
    reads: Model['reads']
    result: Model['result']
    report: (error: ModelError) => void
  },
): Record<typeof MACHINE | typeof MACHINE_ONLY, Model> => {
  let lent = free(steps[MACHINE], MACHINE)
  let turn = free(
    machineTurns(
      async (req) => reached('machine', await at(await sessionOf(g, req.call))),
      report,
    ),
    MACHINE,
  )
  let locally = free(steps[MACHINE_ONLY], MACHINE_ONLY)
  let each = (model: Model, asked: string): Leg[] =>
    namesFor(asked, lends).map((name) => ({ model, name }))
  return {
    [MACHINE]: Object.assign(
      falling(async (req) => {
        let last = await hosted()
        let session = await sessionOf(g, req.call)
        let own = [
          ...await wholeTurn(g, session, req)
            ? [{ model: turn, name: req.model }]
            : [],
          ...each(lent, req.model),
        ]
        return await unasked(g, session)
          ? own
          : [...own, { ...last, hosted: true }]
      }, fell),
      { result, reads },
    ),
    [MACHINE_ONLY]: Object.assign(
      // A step given an account is asked of the model it was given for, and
      // of no other.
      falling(
        (req) =>
          req.account
            ? [{ model: locally, name: req.model }]
            : each(locally, req.model),
        undefined,
        { wait: false },
      ),
      { reads },
    ),
  }
}

// What a conversation is told when its person's own machine could not answer
// a step and a hosted model answers instead.
const HOSTED =
  "The person's own machine did not answer this request, so a hosted model is answering instead of their subscription, and the space pays for it. Tell them so in one short sentence in your reply, once. Carry on with what they asked."

/** The line that tells a conversation a hosted model is answering it
 * (`hosted_fallback`): `fell` says it once (@yaks/model/machine `falling`),
 * and `returned` marks it completed when the machine answers again, after
 * which it can be said anew. A helper's step says nothing of its own; its
 * conversation's next step meets the same machine. */
export let hostedLine = (
  g: Graph,
): {
  fell: (req: Request, error: ModelError) => Promise<Request>
  returned: (session: string) => Promise<void>
} => {
  let standing = async (session: string) => {
    let [row] = await g.read(
      line`.entry.session=${session}&.hosted_fallback&!completed&.limit=1&.fields=entity.eid`,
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
      let session = await sessionOf(g, req.call)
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
        hosted_fallback: { code: error.code },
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
