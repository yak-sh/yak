// A sign-up credited by hand to the person who invited them, by an owner of
// the platform's space, for an invite that went out without its link (a
// friend told in person, a church's members brought in by its pastor). The
// credit is the one a link would have written (@yaks/member/referral
// `credit`), recorded as the owner who gave it, and the month it owes is
// given at once when the newcomer has already built (identity.ts `owed`).
import { handCredit } from '@yaks/member/referral'
import { type OwnerDoors, refusal as json } from './owner-doors.ts'

export let inviteCreditDoor = async (
  req: Request,
  host: OwnerDoors,
): Promise<Response> => {
  if (req.method != 'POST') {
    return json(405, 'method_not_allowed', 'post the invitee and inviter')
  }
  let form = await req.formData()
  let said = (key: string) => String(form.get(key) ?? '').trim().toLowerCase()
  let dir = host.directory()
  let meta = await dir.platform()
  if (!meta) return json(503, 'no_platform', 'the directory has not seeded yet')
  let who = await host.who(req, (person) => dir.role(meta, person))
  let { status, body } = await handCredit(
    { ...dir, stamp: (mutation) => host.write(mutation, who.person!) },
    { role: who.role, platform: meta.slug },
    { invitee: said('invitee'), inviter: said('inviter') },
    async (referral) => {
      let { reward } = await import('./referral-reward.ts')
      await reward(dir, await host.plans(), referral)
    },
  )
  return Response.json(body, { status })
}
