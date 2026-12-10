import type { Bundle, Comp, Graph } from '@yaks/graph'
import { identityEid } from '@yaks/graph/identity'
import type { Model } from '@yaks/model'
import { GRADES, subscriptionRoute, WORK, type Work } from '@yaks/model/route'
import { line } from '@yaks/query'
import { offeredTo, readingsOf, type ReadUsage } from '@yaks/session/accounts'

let comp = (b: Bundle | undefined, name: string) =>
  b?.[name] as Comp | undefined

/** Resolve a tier at the native boundary. The plan's catalogue determines
 * eligibility, and the host must lend a transport bound to that same plan. */
export let subscriptionUsing = async (
  g: Graph,
  using: Comp,
  models: Readonly<Record<string, Model>>,
  now: number,
  readUsage?: ReadUsage,
  login?: (runner: string) => string | undefined,
): Promise<{ using?: Comp; home?: string; spent?: string }> => {
  let grade = GRADES.find((g) => g == using.grade)
  let work = (using.work ?? 'code') as Work
  let unavailable = { spent: 'No subscription has verified room under pace.' }
  if (!grade || !Object.hasOwn(WORK, work)) return unavailable
  let offered = Object.entries(models).flatMap(([name, model]) =>
    model.subscription
      ? [{
        provider: identityEid('provider', [name]),
        plan: identityEid('provider', [model.subscription.plan]),
        runner: model.subscription.plan,
      }]
      : []
  )
  let ids = [...new Set(offered.flatMap((o) => [o.provider, o.plan]))]
  if (!ids.length) return unavailable
  let [rows, edges] = await Promise.all([
    g.get(ids, ['provider']),
    g.read(line`.serves .edge.from=${ids} .fields=edge,serves,created.at`),
  ])
  let providers = new Map(
    rows.filter(Boolean).map((b) => [
      b.entity.eid,
      comp(b, 'provider'),
    ]),
  )
  let admits = (provider?: Comp) =>
    !!provider && provider.offered !== false && !provider.recorded &&
    !provider.machine &&
    (!Array.isArray(provider.work) || provider.work.includes(work))
  let candidates = offered.filter(({ provider, plan }) => {
    let row = providers.get(provider)
    return admits(row) && admits(providers.get(plan)) &&
      (row?.plan ?? provider) == plan
  })
  if (!candidates.length) return unavailable
  let to = (b: Bundle) => String(comp(b, 'edge')?.to)
  let from = (b: Bundle) => String(comp(b, 'edge')?.from)
  let serves = new Set(edges.map((b) => `${from(b)}/${to(b)}`))
  let plans = new Map(candidates.map(({ plan, runner }) => [plan, runner]))
  let [grades, accounts] = await Promise.all([
    g.get([...new Set(edges.map(to))], ['model']),
    Promise.all(
      [...plans.values()].map((runner) =>
        offeredTo(g, runner, now, login?.(runner))
      ),
    ).then((rows) => rows.flat()),
  ])
  let modelsById = new Map(
    grades.filter(Boolean).map((b) => [
      b.entity.eid,
      comp(b, 'model'),
    ]),
  )
  let choice = subscriptionRoute({
    grade,
    work,
    now,
    offers: candidates.flatMap((candidate) =>
      edges.filter((b) =>
        from(b) == candidate.provider &&
        serves.has(`${candidate.plan}/${to(b)}`) &&
        modelsById.get(to(b))?.offered !== false
      ).map((b) => ({
        ...candidate,
        model: to(b),
        grade: modelsById.get(to(b))?.grade as string | undefined,
        name: String(comp(b, 'serves')?.name),
        at: comp(b, 'created')?.at as string | undefined,
      }))
    ),
    accounts: accounts.map((b) => ({
      account: b.entity.eid,
      plan: String(comp(b, 'account')?.provider),
      name: String(comp(b, 'account')?.home).split('/').at(-1)!,
    })),
    readings: accounts.length ? await readingsOf(g, accounts, readUsage) : [],
  })
  if (!choice) return unavailable
  let home = comp(
    accounts.find((b) => b.entity.eid == choice.account),
    'account',
  )
    ?.home
  if (!home) return unavailable
  return { using: { ...using, ...choice }, home: String(home) }
}
