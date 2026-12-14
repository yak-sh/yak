// Settling an Operator's approvals nobody answered: each closed with why
// (`cancelled.reason`), so it leaves everyone's Updates, runs nothing, and
// a later press of it says why (./operator-approval-card.ts `SETTLED`). The
// Operator settles its own (yaks.app's operator-approvals.ts); a person
// settles those asked of them, and the platform's admin anyone's, with a
// note (operator_settle), so an approval a test left behind never waits on
// the person it was asked of.
import { line } from '@yaks/query'
import type { Bundle, Graph } from '@yaks/graph'
import { type Approval, approversOf } from './operator-approval-card.ts'

type Reader = Pick<Graph, 'get' | 'read'>

/** Whether `row`, an approval, still waits for an answer. */
export let unanswered = (row: Bundle) =>
  !row.verified && !row.declined && !row.cancelled && !row.decided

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
  return [row, ...asks].map((b) => ({
    entity: { eid: b.entity.eid },
    cancelled: { reason },
    $actor: { by },
    $was: { cancelled: { '': null } },
  }))
}

/** An open approval as a list of them says it. */
export type Open = {
  eid: string
  say: string
  person: string
  approvers: string[]
  at?: string
}

let openOf = (b: Bundle): Open => {
  let a = b.operator_approval as Approval
  let at = (b.created as { at?: string } | undefined)?.at
  return {
    eid: b.entity.eid,
    say: a.say,
    person: a.person,
    approvers: approversOf(a),
    ...at ? { at } : {},
  }
}

/** The approvals waiting in a space's Operator that `who` may settle: all
 * of them for the platform's admin, else those asked of them. */
export let openApprovals = async (
  g: Reader,
  who: { person: string; administrative?: boolean },
): Promise<Open[]> =>
  (await g.read(line`.operator_approval&*`))
    .filter((b) =>
      unanswered(b) &&
      (who.administrative ||
        approversOf(b.operator_approval as Approval).includes(who.person))
    )
    .map(openOf)

/** Settles the approvals `ids` (each an approval, or a decision asking
 * about one) for `reason`, by `who`: answers those settled, and refuses
 * the call naming any that is not an open approval `who` may settle. */
export let settle = async (
  g: Reader & Pick<Graph, 'apply'>,
  space: string,
  ids: string[],
  reason: string,
  who: { person: string; administrative?: boolean },
): Promise<{ settled: Open[]; unknown: string[] }> => {
  let named = await g.get(ids)
  let of = named.map((b) =>
    (b?.approval_ask as { approval?: string } | undefined)?.approval ??
      b?.entity.eid
  )
  let rows = new Map(
    (await g.get([...new Set(of.filter(Boolean) as string[])]))
      .filter(Boolean).map((b) => [b.entity.eid, b]),
  )
  let mayAnd = (b?: Bundle) =>
    !!b?.operator_approval && unanswered(b) &&
    (who.administrative ||
      approversOf(b.operator_approval as Approval).includes(who.person))
  let unknown = ids.filter((_, i) => !mayAnd(rows.get(of[i] ?? '')))
  let open = [...rows.values()].filter(mayAnd)
  if (unknown.length) return { settled: [], unknown }
  let writes = (await Promise.all(
    open.map((b) => settling(g, space, b, reason, who.person)),
  )).flat()
  if (writes.length) await g.apply(writes, { trusted: true })
  return { settled: open.map(openOf), unknown: [] }
}
