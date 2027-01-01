// Read and answer an approval. All channels share the same approver, role,
// digest and compare-and-set checks before an act runs.
import type { Bundle, Comp } from '@yaks/graph'
import { Stale } from '@yaks/graph/errors'
import { answerAs } from '@yaks/task'
import { caught } from '@yaks/workerd/defects'
import { CallError } from '@yaks/tools/errors'
import { line } from '@yaks/query'
import { integrationNamed } from '@yaks/session/conversation-data'
import {
  type Approval,
  approversOf,
  CHOICE,
  digestOf,
  settledWhy,
  type Was,
  wasOf,
} from './operator-approval-card.ts'
import { needOf } from './operator-route.ts'
import { allows, type Role } from '@yaks/platform/directory-types'
import type { OperatorStore as Store } from './operator-store.ts'
import { settledBy } from './operator-updates.ts'
import { settling, unanswered } from './operator-settle.ts'
import { waiting } from './operator-approval-ask.ts'
import type { Needed } from './operator-approval-policy.ts'
import { refuse } from '@yaks/tools/arguments'

export type Approve = (
  eid: string,
  digest: string,
  press?: Press,
) => Promise<Standing>

/** Where an approval stands, and what it does. */
export type Standing = {
  state:
    | 'waiting'
    | 'done'
    | 'used'
    | 'gone'
    | 'failed'
    | 'declined'
    | 'theirs'
    | 'forbidden'
  say?: string
  /** what approving it agrees to */
  terms?: string
  said?: string
  /** how it was answered, where it was already (`used`); where it was
   * settled unanswered, `said` says why */
  was?: Was
  /** where the logo of the integration its act names is drawn from
   * (@yaks/ui `Logo`), `null` for one with none; absent where it names none */
  logo?: string | null
}

// How an approval already answered or settled stands, as a press says it.
let usedOf = (rows: Bundle[]): Pick<Standing, 'was' | 'said'> => {
  let why = rows[0].cancelled ? settledWhy(rows[0]) : undefined
  return { was: wasOf(rows), ...why ? { said: why } : {} }
}

/** What is done with an approval: opened (neither), Approve (`press`) or
 * Decline (`decline`), by `who` signed in, or nobody; `own` where it is
 * pressed on its card in the person's conversation, their Updates
 * (`updates`) or its message in a chat room (`room`) rather than on a
 * link. */
export type Press = {
  press?: boolean
  decline?: boolean
  who?: string | null
  own?: boolean
  updates?: boolean
  /** pressed on its message in a chat room, as the person the presser's
   * account there is linked to (`who`) */
  room?: boolean
}

export let NO_SEAT: string =
  'Your role in this space does not let you answer this approval.'

let canPress = (a: Approval, role: Role | null | undefined, needed: Needed) => {
  let need = needOf(needed(a.tool))
  // A personal act or a first tap establishing identity needs a writer.
  return allows(role, a.then || need == 'self' ? 'editor' : need)
}

let approvalOf = async (store: Store, row: Bundle) => {
  let of = (row.approval_ask as { approval?: string } | undefined)?.approval
  return of ? (await store.g.get([of]))[0] : row
}

let spaceOf = (row: Bundle) =>
  String(
    (row.filed as Comp | undefined)?.project ??
      (row.created as Comp | undefined)?.by ?? '',
  )

/** A decision about an approval checks the seat before writing its answer.
 * Its effect carries out the answer that was accepted at that point. */
export let checkApproval = async (
  store: Store,
  row: Bundle,
  person: string,
  roleAt: (space: string) => Promise<Role | null>,
  needed: Needed,
): Promise<void> => {
  let held = await approvalOf(store, row)
  let a = held?.operator_approval as Approval | undefined
  if (!a) return
  if (
    !approversOf(a).includes(person) ||
    !canPress(a, await roleAt(spaceOf(held)), needed)
  ) {
    throw refuse('access', NO_SEAT)
  }
}

/** An Operator's side of its links and cards: what one's approval says, and
 * its press, which spends it, runs its act with `run`, and says what came of
 * it in the person's conversation. A link the Operator gave in its answer
 * (no `number`), and any card, opens only for `who` signed in as its person,
 * and says nothing of its act to anyone else (`theirs`). */
export let approvals = (
  store: Store,
  run: (a: Approval, by: { who: string | null; space: string }) => Promise<
    string
  >,
  roleAt: (space: string, person: string) => Promise<Role | null>,
  named: (person: string) => Promise<string>,
  needed: Needed,
): Approve => {
  // A press in flight, so two at once spend it once.
  let pressing = new Set<string>()
  // An approval the person confirmed is theirs, which their role does not
  // allow, asked anew of those whose role does (operator-route.ts).
  let onward = async (a: Approval, space: string) => {
    let { then = [], number: _, expires: __, ...rest } = a
    let next: Approval = {
      ...rest,
      why: 'authority',
      approvers: then,
    }
    await store.g.apply(
      await waiting(store, space, crypto.randomUUID(), next),
      { trusted: true },
    )
    return `They confirmed it is theirs. Their role does not allow it, so it waits now for ${
      (await Promise.all(then.map(named))).join(' or ')
    } to approve it, in their Updates.`
  }
  return async (
    eid: string,
    digest: string,
    {
      press = false,
      decline = false,
      who = null,
      own = false,
      updates,
      room,
    }: Press = {},
  ): Promise<Standing> => {
    let [row] = await store.g.get([eid])
    let a = row?.operator_approval as Approval | undefined
    if (!a || digestOf(a) != digest) return { state: 'gone' }
    own ||= !!updates || !!room
    let space = spaceOf(row)
    // A texted link is the person's, whoever holds the phone; anything
    // else opens for whoever it was routed to when asked (operator-route.ts),
    // which only the system writes (@yaks/operator/graph
    // `answering`). The space, as which its Operator's turns act, is never
    // one of them.
    let presser = own || !a.number ? who : a.person
    let may = approversOf(a).filter((p) => p != space)
    if (!presser || !may.includes(presser)) {
      return { state: 'theirs' }
    }
    // The decisions asking the others who may answer it.
    let asks = may.length > 1 || !may.includes(a.person)
      ? await store.g.read(line`.approval_ask.approval=${eid}&*`)
      : []
    // Answered here, so answered in everyone's Updates too: each decision
    // decided, by whoever answered it.
    let answered = (choice: string) =>
      [...row.decision ? [row] : [], ...asks].filter((b) => !b.decided)
        .flatMap((b) => answerAs(b.entity.eid, choice, { by: who ?? a.person }))
    let where: Where = updates
      ? 'updates'
      : room
      ? 'room'
      : own
      ? 'card'
      : 'link'
    let integration = integrationNamed(a.args)
    let about = {
      say: a.say,
      ...a.terms ? { terms: a.terms } : {},
      ...integration && store.logos
        ? { logo: (await store.logos([integration]))[integration] ?? null }
        : {},
    }
    let why = unanswered(row) && !pressing.has(eid)
      ? await settledBy(store.g, a)
      : undefined
    if (why) {
      await store.g.apply(await settling(store.g, space, row, why), {
        trusted: true,
      })
      return { state: 'used', ...about, was: 'settled', said: why }
    }
    if (row.verified || row.declined || row.cancelled || pressing.has(eid)) {
      return { state: 'used', ...about, ...usedOf([row]) }
    }
    if (!press && !decline) return { state: 'waiting', ...about }
    // The first answer owns the approval, including one whose effect
    // has not picked up the work yet.
    if ((row.decided || asks.some((b) => b.decided)) && !updates) {
      return { state: 'used', ...about, ...usedOf([row, ...asks]) }
    }
    // A texted link confirms its person's identity through possession.
    // Updates already checked the seat when recording the decision.
    if (!updates && !canPress(a, await roleAt(space, presser), needed)) {
      return { state: 'forbidden', said: NO_SEAT }
    }
    if (pressing.has(eid)) {
      return { state: 'used', ...about, was: 'answering' }
    }
    pressing.add(eid)
    try {
      await store.g.apply([
        {
          entity: { eid },
          ...decline ? { declined: {} } : { verified: {} },
          $was: {
            verified: { '': null },
            declined: { '': null },
            cancelled: { '': null },
          },
        },
        ...answered(decline ? CHOICE.decline : CHOICE.approve),
      ], { trusted: true })
      let came: Standing
      try {
        came = decline ? { state: 'declined', ...about } : a.then
          // Confirmed it is theirs; now those whose role allows it are
          // asked (operator-route.ts).
          ? { state: 'done', ...about, said: await onward(a, space) }
          : { state: 'done', ...about, said: await run(a, { who, space }) }
      } catch (error) {
        if (!(error instanceof CallError)) {
          caught(error, { request: 'operator approved call', tool: a.tool })
        }
        came = {
          ...about,
          state: 'failed',
          said: error instanceof Error ? error.message : String(error),
        }
      }
      let by = who && who != a.person ? await named(who) : undefined
      let body = outcome(a, came, where, by)
      await store.g.apply([{
        entity: { eid },
        operator_approval: { outcome: body },
      }], { trusted: true })
      return came
    } catch (error) {
      if (
        error instanceof Stale &&
        (error.eid == eid || asks.some((b) => b.entity.eid == error.eid))
      ) {
        let now = await store.g.get([eid, ...asks.map((b) => b.entity.eid)])
        return { state: 'used', ...about, ...usedOf(now) }
      }
      throw error
    } finally {
      pressing.delete(eid)
    }
  }
}

/** An approval answered as a decision (the `operator_approval_answer`
 * effect), from the person's Updates or an alert, or the decision asking
 * someone else who may answer it (`operator_approval_ask_answer`): pressed
 * as whoever answered, Approve carrying out its act and any other answer
 * declining it. One answered first anywhere is spent already, and nothing
 * runs again. */
export let answered = async (
  store: Store,
  press: ReturnType<typeof approvals>,
  eid: string,
): Promise<void> => {
  let [asked] = await store.g.get([eid])
  let decided = asked?.decided as { choice?: string; by?: string } | undefined
  if (!decided) return
  let row = await approvalOf(store, asked)
  let a = row?.operator_approval as Approval | undefined
  if (!a || row.verified || row.declined || row.cancelled) {
    return
  }
  let approve = decided.choice == CHOICE.approve
  await press(row.entity.eid, digestOf(a), {
    press: approve,
    decline: !approve,
    who: decided.by ?? null,
    updates: true,
  })
}

/** Where an approval was answered: its card in the conversation, their
 * Updates, its message in a chat room, or a link. */
type Where = 'card' | 'updates' | 'room' | 'link'

// What the Operator reads before continuing, after the approved call returns.
let outcome = (
  a: Approval,
  standing: Standing,
  where: Where,
  by?: string,
) => {
  let link = where == 'card'
    ? 'its card in the conversation'
    : where == 'updates'
    ? 'it in their Updates'
    : where == 'room'
    ? 'the message only they saw in the chat room'
    : a.number
    ? `the link texted to ${a.number}`
    : 'your link'
  // Someone else who may answer it answered it (operator-route.ts).
  let they = by ?? 'They'
  return a.then && standing.state == 'done'
    ? `They tapped Approve on ${link}: ${standing.said}`
    : standing.state == 'done'
    ? `${they} tapped Approve on ${link}, so "${a.say}" was carried out with ${a.tool}${
      by ? ` as ${by}` : ''
    }: ${standing.said}`
    : standing.state == 'declined'
    ? `${they} tapped Decline on ${link}, so "${a.say}" was not done, and won't be unless they ask again.`
    : `${they} tapped Approve on ${link}, but "${a.say}" could not be carried out: ${standing.said}`
}
