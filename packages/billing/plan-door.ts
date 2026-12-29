// A space's plan, read, or given for a period with no subscription, and a
// payment for it received outside the payment provider, recorded (D-517).
// The ordinary graph door cannot write the plan's stamped properties; this
// door vouches for it, to an owner of the platform alone.
import { mint } from '@yaks/graph'
import { givenPlan, planShown } from './plan-given.ts'
import { paidPlan } from './plan-payment.ts'
import * as news from '@yaks/mail/owner-news'
import { planPaid } from './plan-news.ts'
import { paid, planTier } from '@yaks/platform/plans'
import { Stale } from '@yaks/graph/errors'
import { type OwnerDoors, refusal as json } from './owner-doors.ts'
import { granted } from './plan-billing.ts'
import { countedPayment } from './counted-payment.ts'

export let planDoor = async (
  req: Request,
  host: OwnerDoors,
): Promise<Response> => {
  if (req.method != 'GET' && req.method != 'POST') {
    return json(405, 'method_not_allowed', 'get the plan, or post one')
  }
  let form = req.method == 'POST' ? await req.formData() : null
  let said = (key: string) =>
    String(
      (form ? form.get(key) : new URL(req.url).searchParams.get(key)) ?? '',
    )
  let dir = host.directory()
  let meta = await dir.platform()
  if (!meta) return json(503, 'no_platform', 'the directory has not seeded yet')
  let who = await host.who(req, (person) => dir.role(meta, person))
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
    await host.write({ entities: [record.bundle] }, who.person!)
    let payment = record.bundle.plan_payment
    let tier = planTier(space.plan)
    let owners = await dir.owners(space)
    if (paid(space.plan?.tier)) {
      await countedPayment(host, dir, owners, payment.at)
    }
    if (owners.length && paid(tier)) {
      host.told(owners, (rows) =>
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
    await host.write({ entities: [given.bundle] }, who.person!)
  } catch (e) {
    if (!(e instanceof Stale)) throw e
    return json(409, 'moved', 'the plan moved as it was given; read it again')
  }
  // A space given the Pro plan gets its grant as a paying one does.
  if (given.bundle.plan.tier == 'pro') {
    await granted(host, dir, space, { subscribed: false, pro: true })
  }
  return shown()
}
