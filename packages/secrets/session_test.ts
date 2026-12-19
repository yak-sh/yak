import { equal, match, test, throws } from '@yaks/testing'
import { session } from './session.ts'

let party = session<string>({ cookie: 'party', label: 'p', maxAge: 60 })
let asking = (cookie: string) =>
  new Request('https://a.test', { headers: { cookie } })
let token = (header: string) => header.split(';')[0]
let started = await party.issue('family', 'secret', 0)

test('an issued session reads back until it expires', async () => {
  match(
    started,
    /^party=[^;]+; Path=\/; HttpOnly; Secure; SameSite=Lax; Max-Age=60$/,
  )
  equal(
    await party.read(asking('a=1; ' + token(started)), 'secret', 59_999),
    'family',
  )
  equal(await party.read(asking(token(started)), 'secret', 60_000), null)
})

test('a forged, foreign or missing session reads as none', async () => {
  let other = session<string>({ cookie: 'party', label: 'q', maxAge: 60 })
  for (
    let cookie of [
      '',
      'party=broken',
      token(await party.issue('family', 'wrong', 0)),
      token(await other.issue('family', 'secret', 0)),
      'other=' + token(started).slice(6),
    ]
  ) equal(await party.read(asking(cookie), 'secret', 1), null)
})

test('ending a session clears its cookie, and a session needs a secret', async () => {
  equal(
    party.ended,
    'party=; Path=/; HttpOnly; Secure; SameSite=Lax; Max-Age=0',
  )
  await throws(() => party.issue('family', ''), /needs a secret/)
  await throws(() => party.read(asking(token(started)), ''), /needs a secret/)
})
