// Spend alerts and hard limits on a session's tree. `session alert` sets them,
// and spawn and fork set theirs through the same rows; `spend_check`
// (./spend-check.ts) answers when a tree reaches one.

import type { Actor, Bundle, Comp, Eid, Graph } from '@yaks/graph'
import { derivedEid } from '@yaks/graph/identity'
import { signed } from '@yaks/graph/provenance'
import { human } from '@yaks/id'
import { line } from '@yaks/query'
import { CallError } from '@yaks/tools/errors'
import { amountText, money } from './meter.ts'
import { spentOf } from './tree-meter.ts'

export type Amount = { dollars: number } | { points: number }

/** What `alert` and `limit` take: one amount or several. */
export type Settings = { alert?: unknown; limit?: unknown }

/** An amount as written. A bare number is refused: the unit is the point. */
/// amountOf('$5') -> { dollars: 5 }
/// amountOf('1.5 usd') -> { dollars: 1.5 }
/// amountOf('2pt') -> { points: 2 }
/// amountOf('0.5 points') -> { points: 0.5 }
export let amountOf = (said: unknown): Amount => {
  let m = String(said).trim().match(
    /^(\$)?\s*(\d*\.?\d+)\s*(usd|dollars?|pts?|points?)?$/i,
  )
  let n = Number(m?.[2])
  let unit = m?.[3]?.toLowerCase()
  if (!m || !(n > 0) || !m[1] == !unit) {
    throw new CallError(
      'amount',
      `say an amount with its unit, such as '$5' or '2pt', not ${said}`,
    )
  }
  return unit?.startsWith('p') ? { points: n } : { dollars: n }
}

let list = (v: unknown): unknown[] =>
  v == null || v === '' ? [] : Array.isArray(v) ? v : [v]

/** Who set an alert, and so is knocked: the session it was written through,
 * else the actor. */
export let setterOf = async (
  g: Graph,
  who: { by?: unknown; via?: unknown } | null | undefined,
): Promise<Eid | undefined> => {
  let [via] = who?.via ? await g.get([String(who.via)], ['session']) : []
  let setter = via?.session ? who!.via : who?.by ?? who?.via
  return setter ? String(setter) : undefined
}

/**
 * The rows that set these alerts and limits on `session`'s tree, written by
 * `actor`, whose session (else person) is knocked when the tree reaches one.
 * A session's limit in one unit is one row, so setting it again changes it
 * and, at a new amount, owes a new knock; each alert amount is its own row.
 */
export let spendAlerts = async (
  g: Graph,
  session: Eid,
  actor: Actor | null | undefined,
  { alert, limit }: Settings,
): Promise<Bundle[]> => {
  let asked = [
    ...list(alert).map((v) => ({ a: amountOf(v), stop: false })),
    ...list(limit).map((v) => ({ a: amountOf(v), stop: true })),
  ]
  if (!asked.length) return []
  if (!g.vocab.comp('spend_alert')) {
    throw new CallError('alert', 'this graph keeps no spend alerts')
  }
  let setter = await setterOf(g, actor) ?? session
  let rows = await Promise.all(asked.map(async ({ a, stop }) => {
    let [unit, amount] = Object.entries(a)[0]
    let eid = derivedEid(
      stop
        ? `spend limit ${session} ${setter} ${unit}`
        : `spend alert ${session} ${setter} ${unit} ${amount}`,
    )
    let [held] = stop ? await g.get([eid], ['spend_alert']) : []
    let was = (held?.spend_alert as Comp | undefined)?.[unit]
    return {
      entity: { eid },
      spend_alert: { session, ...a, ...stop ? { stop } : {} },
      ...was != null && was != amount ? { spend_reached: null } : {},
    } as Bundle
  }))
  return signed(rows, actor ?? null)
}

/** What a tree has spent and what is set on it, said. */
export let spendSaid = async (g: Graph, session: Eid): Promise<string> => {
  let [spent, [row], set] = await Promise.all([
    spentOf(g, session),
    g.get([session], []),
    g.read(line`.spend_alert.session=${session} *`),
  ])
  // Only Haiku's points are estimated, so none of them is not a figure.
  let points = spent.points > 0 ||
    set.some((b) => (b.spend_alert as Comp).points != null)
  let many = spent.sessions.length == 1 ? '' : 's'
  return [
    `${
      human(g.vocab)(row ?? { entity: { eid: session } })
    }'s tree (${spent.sessions.length} session${many}) has spent ${
      money(spent.dollars)
    }${points ? `, ${Number(spent.points.toPrecision(3))} plan points` : ''}.`,
    ...set.map((b) => {
      let a = b.spend_alert as Comp
      return `${a.stop ? 'Hard limit' : 'Alert'} ${amountText(a)}${
        b.spend_reached ? ' (reached)' : ''
      }`
    }),
    ...points
      ? [
        'Plan points count Claude Haiku 5.5 requests only; use dollars for others.',
      ]
      : [],
  ].join('\n')
}
