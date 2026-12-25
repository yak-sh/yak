// A sign-up credited by hand to the person who invited them, by an owner of
// the platform's space, for an invite that went out without its link (a
// friend told in person, a church's members brought in by its pastor). The
// credit is the one a link would have written (@yaks/member/referral
// `credit`), recorded as the owner who gave it, and the month it owes is
// given at once when the newcomer has already built (identity.ts `owed`).
import * as dirPart from './directory.ts'
import { directory, stamp } from './directory.ts'
import { handCredit } from '@yaks/member/referral'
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
  let by = { by: who.person! }
  let { status, body } = await handCredit(
    { ...dir, stamp: (mutation) => stamp(env, mutation, { actor: by }) },
    { role: who.role, platform: meta.slug },
    { invitee: said('invitee'), inviter: said('inviter') },
    async (referral) => {
      let [{ reward }, { plans }] = await Promise.all([
        import('@yaks/billing/referral-reward'),
        import('./payments.ts'),
      ])
      await reward(dir, await plans(env), referral)
    },
  )
  return Response.json(body, { status })
}
