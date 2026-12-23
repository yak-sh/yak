// The spend duty checks held weekly resets after refreshing the plan meters.
import type { Bundle, Comp, Eid, Graph } from '@yaks/graph'
import { guarded, token } from '@yaks/graph/guard'
import { identityEid } from '@yaks/graph/identity'
import { limitEid } from '@yaks/model'
import type { Reading } from '@yaks/model/route'
import { line } from '@yaks/query'
import { operatorOf } from '@yaks/session'

let comp = (b: Bundle | undefined, name: string): Comp =>
  (b?.[name] ?? {}) as Comp
let time = (s: unknown) => Date.parse(String(s))
let claude = identityEid('provider', ['claude'])
const NEAR = 90

// A press drops the week's use while its window is still open: into a new
// window, or to near zero inside the same one, its boundary unmoved. A normal
// rollover comes after the window closed, and a correction in the same window
// is a few points. Ignore small changes in the reported boundary.
const DROP = 50
let pressed = async (g: Graph, limit: Eid, week: Reading) => {
  let edge = new Date(time(week.resets) - 60 * 60_000).toISOString()
  let [moved, fell] = await Promise.all(
    [
      line`.rate_reading.resets<${edge}`,
      line`.rate_reading.used>${week.used + DROP}`,
    ].map(async (where) => {
      let [row] = await g.read(
        line`.rate_reading.limit=${limit} ${where}
          .rate_reading.at<${week.at!}
          .order=-rate_reading.at .limit=1 .fields=rate_reading`,
      )
      let prior = comp(row, 'rate_reading')
      return time(week.at) < time(prior.resets) &&
          Number(prior.used) > week.used
        ? time(prior.at)
        : undefined
    }),
  )
  return fell ?? moved
}

let knock = async (
  g: Graph,
  eid: Eid,
  reset: Comp,
  home: string,
  week: Reading,
) => {
  if (!reset.notify || !g.vocab.comp('knock')) return
  let id = identityEid('plan_reset_knock', [eid])
  if ((await g.get([id], ['knock']))[0]?.knock) return
  let project = String(reset.notify)
  let target = await operatorOf(g, project) ?? project
  await guarded(g, [{
    entity: { eid: id },
    $was: { knock: { target: null } },
    knock: { target, about: eid },
    doc: {
      body: `Claude account ${home} has used ${week.used}% of its week. ` +
        `Ask Jeff to press its free reset in Claude’s usage panel near the limit, before ${reset.expires}. ` +
        'If the meters do not show the reset, record the confirmed press in this reset’s plan_reset.used_at.',
    },
  }], { trusted: true })
}

/** Reconcile each account's held resets with its latest weekly reading. Ask
 * the configured project operator once per reset. Use the earliest expiry
 * first and never spend two resets on the same change of window. */
export let reconcileResets = async (g: Graph, now: number): Promise<void> => {
  if (!g.vocab.comp('plan_reset')) return
  let rows = await g.read(
    line`.plan_reset.expires>${new Date(now).toISOString()}
      .plan_reset.account.account.provider=${claude} .order=plan_reset.expires .fields=plan_reset`,
  )
  let accounts = new Map<Eid, Bundle[]>()
  for (let b of rows) {
    let { account } = comp(b, 'plan_reset')
    let id = String(account)
    let resets = accounts.get(id) ?? []
    resets.push(b)
    accounts.set(id, resets)
  }
  for (let [account, resets] of accounts) {
    let held = resets.find((b) => !comp(b, 'plan_reset').used_at)
    if (!held) continue
    let r = comp(held, 'plan_reset')
    let limit = limitEid(claude, 10080, account)
    let [a, l] = await g.get([account, limit], ['account', 'rate_limit'])
    let week = l?.rate_limit as Reading | undefined
    if (!week || !(time(week.resets) > now && time(week.at) <= now)) continue
    let prior = await pressed(g, limit, week)
    let made = (await g.get([held.entity.eid], ['created']))[0]
    if (
      prior != null && time(week.at) > time(comp(made, 'created').at) &&
      !resets.some((b) => time(comp(b, 'plan_reset').used_at) >= prior)
    ) {
      await guarded(g, [{
        entity: held.entity,
        $was: { plan_reset: { used_at: null, expires: token(r.expires) } },
        plan_reset: { used_at: week.at },
      }], { trusted: true })
    } else if (week.used >= NEAR) {
      await knock(g, held.entity.eid, r, String(comp(a, 'account').home), week)
    }
  }
}
