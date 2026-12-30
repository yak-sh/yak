// A space's monthly model and voice budget, set by the platform's owner
// (T-137556): a support credit, a demo, a test that needs more than its plan's.
// GET `?space=` reads it; POST `space` and `dollars` sets it, and an empty
// `dollars` hands the space back to its plan's. `tier=free` reads or sets the
// Free plan's allowance once for the platform, in `free_ai_budget{dollars}`.
//
// POST `space`, `refund` and `why` refunds dollars the space spent this month
// (T-145906): a spend of its own, `refunded`, which the meter takes off what
// the month spent and off `drawn` (@yaks/billing/meter `added`), so its
// budget, plan and starter read as if those dollars had not been spent. Who
// refunded, how much and why are in the journal, where the spend is written.
// Both writes are stamped for the reason the fee is (sales fees): a budget
// a space could write for itself lifts its own ceiling, and a write around this
// door would leave the read cache answering the old one for a TTL.

import type { Bundle } from '@yaks/graph'
import type { Line } from '@yaks/query'
import type { Compute, Role, Space } from '@yaks/platform/directory-types'
import { allowed, budget, monthOf, starterOf } from './meter.ts'
import {
  type FreeBudget,
  type SpaceBudget,
  split,
  unmeasured,
} from './budget.ts'
import {
  BUDGET,
  CODERS_AWAKE,
  FREE_BUDGET_FROM,
  MACHINES_AWAKE,
} from '@yaks/platform/plans'

export type BudgetDirectory = {
  withBudget: (space: Space) => Promise<Space>
  read: (q: Line) => Promise<Bundle[]>
  freeBudget: () => Promise<number | null>
  platform: () => Promise<Space | null>
  role: (space: Space, person: string) => Promise<Role | null>
  space: (slug: string) => Promise<Space | null>
  at: (eid: string) => Promise<Space | null>
}

export type BudgetHost = {
  directory: () => BudgetDirectory
  who: (
    req: Request,
    role: (person: string) => Promise<Role | null>,
  ) => Promise<{ person: string | null; role: Role | null }>
  now: () => Date
  write: (
    space: string,
    bundle: Record<string, unknown>,
    person: string,
  ) => Promise<unknown>
}

let json = (status: number, code: string, message: string) =>
  Response.json({ error: { code, message } }, { status })

// Dollars to the cent, as digits: `Number('')` is 0, a budget of nothing.
let DOLLARS = /^\d+(\.\d+)?$/

let amount = (given: string): number | undefined =>
  DOLLARS.test(given) && Number.isFinite(Number(given))
    ? Number(given)
    : undefined

export let freePlan = (dollars: number | null): FreeBudget => ({
  tier: 'free',
  dollars: dollars ?? BUDGET.free,
  from: FREE_BUDGET_FROM,
})

let planBudget = async (
  dir: BudgetDirectory,
  form: FormData | null,
  write: (bundle: Record<string, unknown>) => Promise<unknown>,
) => {
  if (!form) return Response.json(freePlan(await dir.freeBudget()))
  let given = String(form.get('dollars') ?? '')
  let dollars = amount(given)
  if (dollars == null || form.has('refund')) {
    return json(
      400,
      'bad_budget',
      'give the monthly Free plan budget in dollars',
    )
  }
  await write({ free_ai_budget: { dollars } })
  return Response.json(freePlan(dollars))
}

/** A space's budget as it stands: the door's answer, and what the platform
 * admin's Operator reads (@yaks/admin/rates). */
export let standing = async (
  dir: BudgetDirectory,
  space: Space,
  at: Date = new Date(),
): Promise<SpaceBudget> => {
  let [paying, unsure] = await Promise.all([
    dir.withBudget(space),
    unmeasured((q) => dir.read(q), monthOf(at), 'space', [space.eid]),
  ])
  let now = budget(paying, at)
  return {
    space: space.slug,
    dollars: space.budget ?? null,
    limit: now.limit,
    ...split(now.spent, unsure.get(space.eid)),
    starter: starterOf(space, at),
    ...space.compute
      ? {
        compute: {
          ...space.compute,
          seconds: allowed(space, 'seconds'),
          used: space.meter?.month == monthOf(at) ? space.meter.seconds : 0,
        },
      }
      : {},
  }
}

let compute = (form: FormData): Compute | null | undefined => {
  let given = String(form.get('compute') ?? '')
  if (given == 'plan') return null
  if (!/^\d+$/.test(given)) return undefined
  let seconds = Number(given)
  let awake = Number(form.get('awake') ?? 0),
    command = Number(form.get('command') ?? 0)
  // `standard-2` is what the ordinary size was called before it grew.
  let image = String(form.get('image') ?? 'standard-3')
  if (!['standard-2', 'standard-3', 'standard-4'].includes(image)) {
    return undefined
  }
  let coder = image == 'standard-4'
  if (
    !Number.isSafeInteger(seconds) || !Number.isSafeInteger(awake) ||
    awake < 0 || awake > (coder ? CODERS_AWAKE : MACHINES_AWAKE) ||
    !Number.isSafeInteger(command) || command < 0 || command > 3600
  ) return undefined
  return { seconds, awake: awake || null, command: command || null, coder }
}

export let budgetDoor = async (
  req: Request,
  host: BudgetHost,
): Promise<Response> => {
  if (req.method != 'GET' && req.method != 'POST') {
    return json(405, 'method_not_allowed', 'get the budget, or post one')
  }
  let form = req.method == 'POST' ? await req.formData() : null
  let said = (k: string) =>
    form ? form.get(k) : new URL(req.url).searchParams.get(k)
  let dir = host.directory()
  let meta = await dir.platform()
  if (!meta) {
    return json(503, 'no_platform', 'the directory has not seeded yet')
  }
  let who = await host.who(req, (person) => dir.role(meta, person))
  if (who.role != 'owner') {
    return json(403, 'not_owner', `a budget is set by an owner of ${meta.slug}`)
  }
  let slug = String(said('space') ?? '')
  let tier = String(said('tier') ?? '')
  let now = host.now()
  let shown = async (space: Space) =>
    Response.json(await standing(dir, space, now))
  let write = (space: Space) => (bundle: Record<string, unknown>) =>
    host.write(space.eid, bundle, who.person!)
  if (tier) {
    if (tier != 'free' || slug) {
      return json(400, 'bad_budget_target', 'choose a space or the Free plan')
    }
    return planBudget(dir, form, write(meta))
  }
  let space = slug ? await dir.space(slug) : null
  if (!space) return json(404, 'no_space', `no space is called "${slug}"`)
  if (!form) return shown(space)
  // The answer is the space as the write leaves it, worked out here: the read
  // this door makes goes through the directory's cache.
  if (form.has('compute')) {
    if (form.has('dollars') || form.has('refund')) {
      return json(400, 'bad_compute', 'set compute separately from dollars')
    }
    let given = compute(form)
    if (given === undefined) {
      return json(
        400,
        'bad_compute',
        'give monthly compute seconds, an optional awake count and command seconds (up to 3600), and standard-3 or standard-4',
      )
    }
    await write(space)({ compute_allowance: given })
    return shown({ ...space, compute: given })
  }
  if (!form.has('refund')) {
    let given = String(said('dollars') ?? '')
    let dollars = given == '' ? null : amount(given)
    if (dollars === undefined) {
      return json(400, 'bad_budget', `not a number of dollars: ${given}`)
    }
    await write(space)({ budget: dollars == null ? null : { dollars } })
    return shown({ ...space, budget: dollars })
  }
  let given = String(said('refund'))
  let why = String(said('why') ?? '').trim()
  let refunded = amount(given)
  if (refunded == null || refunded <= 0) {
    return json(400, 'bad_refund', `not a number of dollars: ${given}`)
  }
  if (!why) return json(400, 'no_why', 'say why it is refunded')
  try {
    await write(space)({ spend: { month: monthOf(now), refunded, why } })
  } catch (err) {
    let no = err as Error & { comp?: string; prop?: string }
    if (no.name != 'Refused' || no.comp != 'spend' || no.prop != 'refunded') {
      throw err
    }
    return json(400, 'bad_refund', no.message)
  }
  return shown((await dir.at(space.eid))!)
}
