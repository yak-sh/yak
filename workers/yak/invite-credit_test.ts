import { equal, test } from '@yaks/testing'
import { fresh } from './probe.ts'

let k = await fresh()
let post = (fields: Record<string, string>, cookie = k.owner.cookie) =>
  k.at(k.host, '/api/invite-credit', {
    method: 'POST',
    headers: { cookie, 'content-type': 'application/x-www-form-urlencoded' },
    body: new URLSearchParams(fields).toString(),
  })

test('an owner of the platform credits a sign-up to its inviter, once', async () => {
  let [inviter, invitee, other] = await Promise.all([
    k.account(),
    k.account(),
    k.account(),
  ])
  let asked = { invitee: invitee.email, inviter: inviter.email }
  equal((await post(asked, inviter.cookie)).status, 403)
  equal((await post({ ...asked, invitee: 'nobody@example.com' })).status, 404)
  equal(await (await post(asked)).json(), {
    credited: true,
    inviter: inviter.person,
    rewarded: false,
  })
  let referral = await k.dir.referral(invitee.person)
  equal(referral?.inviter, inviter.person)
  equal(await (await post({ ...asked, inviter: other.email })).json(), {
    credited: false,
    already: true,
    inviter: inviter.person,
  })
})
