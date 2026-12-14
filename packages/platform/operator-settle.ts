// Settling what an Operator asked of people and nobody answered: an
// approval of an act (./operator-approval-card.ts), an escalation a
// stranger's conversation raised (yaks.app's operator-escalate.ts), or a
// decision it filed for someone (decision_new). Each is
// closed with why (`cancelled.reason`), so it leaves everyone's Updates and
// nothing it would have done runs; a later press of an approval says why
// (`SETTLED`). The Operator settles its own approvals (yaks.app's
// operator-approvals.ts); a person settles what was asked of them, and the
// platform's admin anything (operator_settle), with a note, so an ask a test
// left behind never waits on the person it was asked of.
import { line } from '@yaks/query'
import type { Bundle, Graph } from '@yaks/graph'
import { type Approval, approversOf } from './operator-approval-card.ts'

type Reader = Pick<Graph, 'get' | 'read'>
type Who = { person: string; administrative?: boolean }

/** Whether `row`, an approval, still waits for an answer. */
export let unanswered = (row: Bundle) =>
  !row.verified && !row.declined && !row.cancelled && !row.decided

let closing = (rows: Bundle[], reason: string, by: string) =>
  rows.map((b) => ({
    entity: { eid: b.entity.eid },
    cancelled: { reason },
    $actor: { by },
    $was: { cancelled: { '': null } },
  }))

/** The rows settling the open approval `row` for `reason`: it and the
 * decisions asking others about it, each cancelled, by `by` (the space,
 * where its Operator settles it). */
export let settling = async (
  g: Reader,
  space: string,
  row: Bundle,
  reason: string,
  by = space,
): Promise<Bundle[]> => {
  let asks = (await g.read(line`.approval_ask.approval=${row.entity.eid}&*`))
    .filter((b) => !b.decided && !b.cancelled)
  return closing([row, ...asks], reason, by)
}

/** Something waiting as a list of them says it: what it asks, who may
 * answer it, and its eid to settle it by. */
export type Open = {
  eid: string
  kind: 'approval' | 'escalation' | 'decision'
  say: string
  approvers: string[]
  at?: string
}

let atOf = (b: Bundle) => (b.created as { at?: string } | undefined)?.at

type Escalation = { raised: string; answered_by?: string }
let escalationOf = (b: Bundle) => b.operator_escalation as Escalation
let assignee = (b: Bundle) =>
  String((b.filed as { assignee?: string } | undefined)?.assignee ?? '')

// An escalation waits while none of its copies, one per person it was
// raised with, was answered or taken up.
let waitingCopies = (copies: Bundle[]) =>
  copies.some((b) => escalationOf(b).answered_by || b.decided) ? [] : copies
    .filter((b) => !b.cancelled)

/** Everything waiting in a space's Operator, each with the rows that
 * settle it. */
let waitingIn = async (g: Reader) => {
  let approvals = (await g.read(line`.operator_approval&*`))
    .filter(unanswered)
    .map((b) => {
      let a = b.operator_approval as Approval
      let at = atOf(b)
      return {
        open: {
          eid: b.entity.eid,
          kind: 'approval' as const,
          say: a.say,
          approvers: approversOf(a),
          ...at ? { at } : {},
        },
        ids: [b.entity.eid],
        rows: (reason: string, by: string) => settling(g, '', b, reason, by),
      }
    })
  let raised = Map.groupBy(
    await g.read(line`.operator_escalation&*`),
    (b) => escalationOf(b).raised,
  )
  let escalations = [...raised.values()].map(waitingCopies)
    .filter((copies) => copies.length)
    .map((copies) => {
      let at = atOf(copies[0])
      return {
        open: {
          eid: copies[0].entity.eid,
          kind: 'escalation' as const,
          say: String((copies[0].doc as { body?: string })?.body ?? ''),
          approvers: copies.map(assignee),
          ...at ? { at } : {},
        },
        ids: copies.map((b) => b.entity.eid),
        rows: (reason: string, by: string) =>
          Promise.resolve(closing(copies, reason, by)),
      }
    })
  // A decision of its own: not an approval's, nor an escalation's.
  let decisions = (await g.read(line`.decision&*`))
    .filter((b) =>
      !b.operator_approval && !b.approval_ask && !b.operator_escalation &&
      !b.decided && !b.cancelled &&
      (b.task as { status?: string } | undefined)?.status != 'done'
    )
    .map((b) => {
      let at = atOf(b)
      return {
        open: {
          eid: b.entity.eid,
          kind: 'decision' as const,
          say: String((b.decision as { question?: string }).question ?? ''),
          approvers: [assignee(b)],
          ...at ? { at } : {},
        },
        ids: [b.entity.eid],
        rows: (reason: string, by: string) =>
          Promise.resolve(closing([b], reason, by)),
      }
    })
  return [...approvals, ...escalations, ...decisions]
}

let mayAnswer = (who: Who, open: Open) =>
  !!who.administrative || open.approvers.includes(who.person)

/** What waits in a space's Operator that `who` may settle: everything for
 * the platform's admin, else what was asked of them. */
export let waitingFor = async (g: Reader, who: Who): Promise<Open[]> =>
  (await waitingIn(g)).map((w) => w.open).filter((o) => mayAnswer(who, o))

/** Settles what `ids` name (an approval, a decision asking about one, or
 * any copy of an escalation) for `reason`, by `who`. Settles nothing and
 * answers the ids that name nothing waiting that `who` may settle, if any. */
export let settle = async (
  g: Reader & Pick<Graph, 'apply'>,
  ids: string[],
  reason: string,
  who: Who,
): Promise<{ settled: Open[]; unknown: string[] }> => {
  let asks = await g.get(ids)
  let named = ids.map((id, i) =>
    (asks[i]?.approval_ask as { approval?: string } | undefined)?.approval ??
      id
  )
  let waiting = (await waitingIn(g)).filter((w) => mayAnswer(who, w.open))
  let found = named.map((id) => waiting.find((w) => w.ids.includes(id)))
  let unknown = ids.filter((_, i) => !found[i])
  if (unknown.length) return { settled: [], unknown }
  let each = [...new Set(found)].filter((w) => !!w)
  let writes = (await Promise.all(each.map((w) => w.rows(reason, who.person))))
    .flat()
  if (writes.length) await g.apply(writes, { trusted: true })
  return { settled: each.map((w) => w.open), unknown: [] }
}
