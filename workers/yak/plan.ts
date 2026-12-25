// A space's plan, read, or given for a period with no subscription, and a
// payment for it received outside the payment provider, recorded (D-517).
// The ordinary graph door cannot write the plan's stamped properties; this
// door vouches for it, to an owner of the platform alone.
import * as dirPart from './directory.ts'
import { directory, stamp } from './directory.ts'
import { mint } from '@yaks/graph'
import { givenPlan, planShown } from '@yaks/billing/plan-given'
import { paidPlan } from '@yaks/billing/plan-payment'
import * as news from '@yaks/mail/owner-news'
import { planPaid } from '@yaks/billing/plan-news'
import { paid, planTier } from '@yaks/platform/plans'
import { Stale } from '@yaks/graph/errors'
import { bound, type Env } from './env.ts'
import { adminWho } from './asking.ts'
import { granted } from './billing.ts'
import { heard as told } from './owner-news.ts'

let json = (status: number, code: string, message: string) =>
  Response.json({ error: { code, message } }, { status })

export let fetch = async (req: Request, env: Env): Promise<Response> => {
  if (req.method != 'GET' && req.method != 'POST') {
    return json(405, 'method_not_allowed', 'get the plan, or post one')
  }
  let form = req.method == 'POST' ? await req.formData() : null
  let said = (key: string) =>
    String(
      (form ? form.get(key) : new URL(req.url).searchParams.get(key)) ?? '',
    )
  let dir = directory(bound(env.DIRECTORY, dirPart.fetch, env))
  let meta = await dir.platform()
  if (!meta) return json(503, 'no_platform', 'the directory has not seeded yet')
  let who = await adminWho(env, req, (person) => dir.role(meta, person))
  if (who.role != 'owner') {
    return json(403, 'not_owner', `a plan is given by an owner of ${meta.slug}`)
  }
  let space = await dir.space(said('space'))
  if (!space) return json(404, 'no_space', 'no space has that name')
  let shown = async () => {
    let now = (await dir.space(space.slug)) ?? space
    return Response.json(planShown(now, await dir.planPayments(now)))
  }
  if (!form) return shown()
  if (form.has('paid')) {
    let record = paidPlan(
      space,
      {
        dollars: said('paid'),
        method: said('method'),
        reference: said('reference'),
        at: said('at'),
      },
      who.person!,
      mint(),
    )
    if ('refused' in record) {
      let { code, message } = record.refused
      return json(code == 'no_plan' ? 409 : 400, code, message)
    }
    await stamp(env, { entities: [record.bundle] }, {
      actor: { by: who.person! },
    })
    let payment = record.bundle.plan_payment
    let tier = planTier(space.plan)
    let owners = await dir.owners(space)
    if (owners.length && paid(tier)) {
      told(env, owners, (rows) =>
        planPaid(
          space.slug,
          news.namedOf(rows.get(owners[0])!),
          tier!,
          space.plan?.per ?? undefined,
          {
            invoice: record.bundle.entity.eid,
            cents: payment.cents,
            currency: payment.currency,
            outside: true,
          },
        ))
    }
    return shown()
  }
  let given = givenPlan(space, {
    tier: said('tier'),
    from: said('from'),
    until: said('until'),
  })
  if ('refused' in given) {
    let { code, message } = given.refused
    return json(code == 'subscribed' ? 409 : 400, code, message)
  }
  try {
    await stamp(env, { entities: [given.bundle] }, {
      actor: { by: who.person! },
    })
  } catch (e) {
    if (!(e instanceof Stale)) throw e
    return json(409, 'moved', 'the plan moved as it was given; read it again')
  }
  // A space given the Pro plan gets its grant as a paying one does.
  if (given.bundle.plan.tier == 'pro') {
    await granted(env, dir, space, { subscribed: false, pro: true })
  }
  return shown()
}
