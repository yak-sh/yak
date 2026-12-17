// A sign-up credited by hand to the person who invited them, by an owner of
// the platform's space, for an invite that went out without its link (a
// friend told in person, a church's members brought in by its pastor). The
// credit is the one a link would have written (@yaks/platform/referral
// `credit`), recorded as the owner who gave it, and the month it owes is
// given at once when the newcomer has already built (identity.ts `owed`).
import * as dirPart from './directory.ts'
import { directory, stamp } from './directory.ts'
import { credit } from '@yaks/platform/referral'
import { bound, type Env } from './env.ts'
import { adminWho } from './asking.ts'

let json = (status: number, code: string, message: string) =>
  Response.json({ error: { code, message } }, { status })

export let fetch = async (req: Request, env: Env): Promise<Response> => {
  if (req.method != 'POST') {
    return json(405, 'method_not_allowed', 'post the invitee and inviter')
  }
  let form = await req.formData()
  let said = (key: string) => String(form.get(key) ?? '').trim().toLowerCase()
  let dir = directory(bound(env.DIRECTORY, dirPart.fetch, env))
  let meta = await dir.platform()
  if (!meta) return json(503, 'no_platform', 'the directory has not seeded yet')
  let who = await adminWho(env, req, (person) => dir.role(meta, person))
  if (who.role != 'owner') {
    return json(
      403,
      'not_owner',
      `a credit is given by an owner of ${meta.slug}`,
    )
  }
  let [invitee, inviter] = await Promise.all([
    dir.personAt(said('invitee')),
    dir.personAt(said('inviter')),
  ])
  if (!invitee) {
    return json(404, 'no_invitee', "nobody has the invitee's address")
  }
  if (!inviter) {
    return json(404, 'no_inviter', "nobody has the inviter's address")
  }
  let had = await dir.referral(invitee)
  if (had) {
    return Response.json({
      credited: had.inviter == inviter,
      already: true,
      inviter: had.inviter,
    })
  }
  let by = { by: who.person! }
  let credited = await credit(
    { ...dir, stamp: (mutation) => stamp(env, mutation, { actor: by }) },
    invitee,
    { inviter },
  )
  if (!credited) {
    return json(
      409,
      'not_credited',
      'the invitee had already built before signing up, so no invite brought them in',
    )
  }
  let [referral, built] = await Promise.all([
    dir.referral(invitee),
    dir.built(invitee),
  ])
  if (referral && built) {
    let [{ reward }, { plans }] = await Promise.all([
      import('@yaks/platform/referral-reward'),
      import('./payments.ts'),
    ])
    await reward(dir, await plans(env), referral)
  }
  return Response.json({ credited: true, inviter, rewarded: built })
}
