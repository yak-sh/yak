// Both ceremonies against a software authenticator: a passkey made and kept,
// a sign-in with it, and each answer that must prove nothing.
import { test } from '@yaks/testing'
import { assertEquals, assertRejects } from '@std/assert'
import {
  asserted,
  creation,
  enrolled,
  handle,
  PasskeyError,
  request,
} from './webauthn.ts'
import { authenticator, type Twist } from './testing.ts'

let RP = { id: 'yaks.app', name: 'yaks.app', origin: 'https://yaks.app' }
let USER = { id: 'person-1', name: 'ada@example.com' }

let made = async (alg: -7 | -8 = -7) => {
  let device = await authenticator(RP.origin, USER.id, alg)
  let kept = await enrolled(
    await device.create(creation(RP, USER, 'c1')),
    RP,
    'c1',
  )
  let signIn = async (t: Twist = {}, signs = kept.signs) =>
    asserted(
      await device.get(request(RP, 'c2'), t),
      { ...kept, signs },
      RP,
      'c2',
    )
  return { device, kept, signIn }
}

let refused = (p: Promise<unknown>, why: string) =>
  assertRejects(() => p, PasskeyError, why)

test('a passkey made is kept with its key, and signs in', async () => {
  for (let alg of [-7, -8] as const) {
    let { device, kept, signIn } = await made(alg)
    assertEquals(kept.credential, device.id)
    assertEquals(kept.alg, alg)
    assertEquals(kept.transports, ['internal'])
    assertEquals(await signIn(), 0)
    assertEquals(
      handle(await device.get(request(RP, 'c2'))),
      USER.id,
    )
  }
})

test('a passkey answer for anything else is refused', async () => {
  let device = await authenticator(RP.origin, USER.id)
  let options = creation(RP, USER, 'c1')
  let make = (t: Twist) =>
    device.create(options, t).then((c) => enrolled(c, RP, 'c1'))
  await refused(make({ challenge: 'c0' }), 'challenge')
  await refused(make({ origin: 'https://evil.example' }), 'origin')
  await refused(make({ type: 'webauthn.get' }), 'webauthn.create')
  await refused(make({ rpId: 'evil.example' }), 'another site')
  await refused(make({ present: false }), 'present')
  let other = await device.create(options)
  await refused(enrolled({ ...other, id: 'AAAA' }, RP, 'c1'), 'credential id')

  let { signIn } = await made()
  await refused(signIn({ challenge: 'c0' }), 'challenge')
  await refused(signIn({ origin: 'https://evil.example' }), 'origin')
  await refused(signIn({ rpId: 'evil.example' }), 'another site')
})

test('a sign-in with another key, or a counter gone back, is refused', async () => {
  let { kept } = await made()
  let stranger = await authenticator(RP.origin, USER.id)
  let theirs = await stranger.get(request(RP, 'c2'))
  await refused(
    asserted({ ...theirs, id: kept.credential }, kept, RP, 'c2'),
    'signature is wrong',
  )
  await refused(asserted(theirs, kept, RP, 'c2'), 'not the one kept')

  let { signIn } = await made()
  assertEquals(await signIn({ signs: 5 }, 4), 5)
  await refused(signIn({ signs: 5 }, 5), 'counter')
})
