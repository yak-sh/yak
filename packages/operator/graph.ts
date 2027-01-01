// The `@yaks/operator/graph` facet: the rule that keeps each entity's
// `owner{person}` in the commit that makes or changes what it is read from
// (./operator-owner.ts), the one that keeps what waits on a person's
// answer the system's to write (`answering`), and whom each row is shown to
// (`sighted`).
import type { Bundle, Comp, Plugin } from '@yaks/graph'
import { Refused } from '@yaks/graph/errors'
import { dead } from '@yaks/graph/bundle'
import { after } from '@yaks/fp'
import { absent, and } from '@yaks/query/core'
import { writes } from '@yaks/member'
import type { Options } from '@yaks/host'
import { wanting } from '@yaks/reach/wanted'
import { caught } from '@yaks/workerd/defects'
import { owning } from './operator-owner.ts'
import { sight } from './operator-access.ts'

// What waits on a person's answer: an act waiting for their tap, the asks of
// the others it was routed to, and what a stranger's conversation raised
// with them.
const WAITING = [
  'operator_approval',
  'approval_ask',
  'escalation',
  // Kept until its store has moved it (./operator-escalation-move.ts).
  'operator_escalation',
]

// What answers one of them, spends it, or moves whose it is.
const ANSWERS = [
  'decided',
  'decision',
  'filed',
  'verified',
  'declined',
  'cancelled',
]

// What sends rows out of the store.
const MOVES = ['carry']

// A step of the system's own. A person's acts only as them
// (./operator-stored-step.ts).
let ours = (b: Bundle | undefined) => {
  let step = b?.step as Comp | null | undefined
  return !!step && (!step.author || step.shipped === true)
}

let wants = (b: Bundle | undefined) =>
  (b?.watch as Comp | null | undefined)?.carry === true

/** Only a trusted write changes the system's steps, makes or changes a
 * delivery or a subscription that wants rows themselves (its person may end
 * it), or says a letter's From address was vouched for (`mail.verified`) and
 * what such a letter says: the machine a letter is carried to takes its word
 * for who wrote it. */
export let carrying = (): Plugin => ({
  name: 'operator-carrying',
  authorize: (bundles, tx, _err, context) => {
    if (context?.trusted || !bundles.length) return bundles
    if (bundles.some((b) => wants(b) || MOVES.some((c) => c in b))) {
      throw unmoved()
    }
    let mail = (b: Bundle) => b.mail as Comp | null | undefined
    if (
      bundles.some((b) =>
        'space_letter' in b || (mail(b) && 'verified' in mail(b)!)
      )
    ) throw altered()
    let touched = bundles.filter((b) =>
      dead(b) || ['mail', 'doc', 'wake', 'watch', 'step'].some((c) => c in b)
    )
    if (!touched.length) return bundles
    let says = new Set(
      touched.filter((b) => !dead(b)).map((b) => b.entity.eid),
    )
    return after(
      tx.get(touched.map((b) => b.entity.eid), [
        'step',
        'mail',
        'watch',
        'space_letter',
      ]),
      (rows) => {
        if (
          rows.some((b) => ours(b) || b && says.has(b.entity.eid) && wants(b))
        ) throw unmoved()
        if (
          rows.some((b) =>
            b && says.has(b.entity.eid) &&
            (b.space_letter || mail(b)?.verified === true)
          )
        ) throw altered()
        return bundles
      },
    )
  },
})

let unmoved = () =>
  new Refused(
    'Only the system changes its own steps, or writes a delivery or a ' +
      'subscription that sends rows to a machine, here.',
  )

let altered = () =>
  new Refused(
    'Only the system records the space’s inbound letters and vouches for a letter’s writer.',
  )

/** Only a trusted write (the system's, and a person's own press or own
 * words through it) writes an escalation or changes who can answer or spend
 * an approval. A caller's write, from a turn's graph_apply or a member's
 * tool, is refused whole. An act runs only when the people it was routed to
 * answer it: their press, or their words by chat or email, which yaks.app's
 * decision_relay writes as the system once it has checked they are theirs. */
export let answering = (): Plugin => ({
  name: 'operator-answering',
  authorize: (bundles, tx, _err, context) => {
    if (context?.trusted || !bundles.length) return bundles
    if (bundles.some((b) => WAITING.some((c) => c in b))) throw refused()
    // Whose answer a decision holds (`$decider`, @yaks/kernel) is the system's
    // to say: a turn naming its person would answer for them.
    if (bundles.some((b) => b.$decider != null)) throw unsaid()
    let answers = new Set(
      bundles.filter((b) => dead(b) || ANSWERS.some((c) => c in b))
        .map((b) => b.entity.eid),
    )
    return after(
      tx.get(bundles.map((b) => b.entity.eid), WAITING),
      (rows) => {
        if (
          rows.some((b) =>
            b.escalation || b.operator_escalation ||
            answers.has(b.entity.eid) && (b.operator_approval || b.approval_ask)
          )
        ) throw refused()
        return bundles
      },
    )
  },
})

let refused = () =>
  new Refused(
    'Only the system writes an approval, an ask or an escalation, and ' +
      'only the people it waits on answer it, by pressing it themselves.',
  )

let unsaid = () =>
  new Refused(
    "Only the system records an answer as somebody else's: relay their " +
      'words with decision_relay.',
  )

type Marks = Parameters<typeof sight>[0]['marks']

/** Whom each row is shown to: a read made for a person (@yaks/graph
 * `ReadOpts.person`) sees what is theirs and, where the level it names writes,
 * the space's shared work (`sight`). @yaks/api names the person on every query,
 * socket and write's answer, so none of them carries another's rows. A read
 * naming no person is the store's own. */
export let sighted = (marks?: Marks): Plugin => ({
  name: 'operator-sight',
  scope: ({ opts: { person, level, administrative } }) => {
    if (person === undefined || administrative) return
    // Every entity has an `entity`, so nobody is shown none.
    if (person === null) return { entity: and(absent('entity')) }
    let member = writes((level ?? null) as Parameters<typeof writes>[0])
    return sight({ marks }, { person, member, owner: level == 'owner' })
      .visibility
  },
})

/** `marks` are what the store's file keeps of its moves, lent by its host. */
export let plugins = (_host?: unknown, options: Options = {}): Plugin[] => [
  sighted(options.marks as Marks),
  owning(),
  answering(),
  carrying(),
  wanting(
    (error, wanted) =>
      caught(error, { request: 'operator subscription', wanted }),
    // Only the owner tool (or the system) can write this kind of subscription.
    // The sender verifies the current seat independently before release.
    (g, person) => g.scope({ person, level: 'owner' }),
  ),
]
