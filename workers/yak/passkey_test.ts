// Passkeys end to end, in process, with a software authenticator: one added
// from a signed-in browser, a sign-in with it alone, and its removal; and the
// sign-in card that offers it.
import { assert, assertEquals, assertStringIncludes } from '@std/assert'
import { parseHTML } from 'linkedom'
import { line } from '@yaks/query'
import { test } from '@yaks/testing'
import { mint } from '@yaks/graph'
import { authenticator } from '@yaks/passkey/testing'
import { KERNEL } from '@yaks/platform/meta'
import { managePath } from '@yaks/platform/routes'
import { enrollment, NOT_SIGNED_IN, UNKNOWN } from '@yaks/identity/passkeys'
import { Stale } from '@yaks/graph/errors'
import { COOKIE, cookieValue } from '@yaks/platform/cookie'
import { verify } from '@yaks/identity/token'
import { platform, signedInAs } from './testing.ts'
import { meta } from './speaks.ts'
import * as identity from './identity.ts'

let SECRET = 'a passkey probe secret'

let setup = async () => {
  let p = platform(SECRET)
  let person = mint()
  await meta(p.env).apply([{
    entity: { eid: person },
    person: {},
    email: { address: 'ada@example.com' },
    doc: { title: 'Ada' },
  }], KERNEL)
  let session = await signedInAs(p.env, person)
  let at = (path: string, init: RequestInit = {}) =>
    identity.fetch(new Request(`https://yaks.app${path}`, init), p.env)
  let jar = (r: Response, ...more: string[]) =>
    [
      ...r.headers.getSetCookie().map((c) => c.split(';')[0]).filter((c) =>
        !c.endsWith('=')
      ),
      ...more,
    ].join('; ')
  let post = (
    path: string,
    cookie: string,
    form: Record<string, string> = {},
  ) =>
    at(path, {
      method: 'POST',
      headers: { cookie },
      body: new URLSearchParams(form),
    })
  let device = await authenticator('https://yaks.app', person)
  // A passkey added from the signed-in browser `cookie`.
  let add = async (cookie = session, d = device) => {
    let asked = await post('/login/passkey/add/options', cookie)
    let made = await d.create(await asked.json())
    return post('/login/passkey/add', jar(asked, cookie), {
      passkey: JSON.stringify(made),
    })
  }
  // A sign-in with `d`'s passkey from a browser signed in as nobody.
  let signIn = async (d = device) => {
    let asked = await post('/login/passkey/options', '')
    let used = await d.get(await asked.json())
    return post('/login/passkey', jar(asked), {
      passkey: JSON.stringify(used),
      return: '',
    })
  }
  let keys = () => meta(p.env).query(line`.passkey.person=${person}`)
  let whoIs = async (r: Response) =>
    (await verify(cookieValue(jar(r), COOKIE) ?? '', SECRET))?.person
  let said = async (r: Response) =>
    parseHTML(await r.text()).document.body.textContent!
  return { p, person, session, at, post, add, signIn, keys, whoIs, said }
}

test('a passkey added while signed in signs its person in alone', async () => {
  let s = await setup()
  let added = await s.add()
  assertEquals(added.status, 303)
  assertEquals(
    added.headers.get('location'),
    `https://yaks.app${managePath('profile')}`,
  )
  let [kept] = await s.keys()
  assertEquals((kept.passkey as { alg: number }).alg, -7)

  let r = await s.signIn()
  assertEquals(r.status, 303)
  assertEquals(await s.whoIs(r), s.person)
  let [person] = await meta(s.p.env).query(
    line`.entity.eid=${s.person}&?signed_in`,
  )
  assertEquals((person.signed_in as { via: string }).via, 'passkey')
  assert(((await s.keys())[0].passkey as { used?: string }).used)
})

test('a passkey nobody holds, or one with no ceremony begun, signs nobody in', async () => {
  let s = await setup()
  let stranger = await authenticator('https://yaks.app', s.person)
  let r = await s.signIn(stranger)
  assertEquals(r.status, 400)
  assertStringIncludes(await s.said(r), UNKNOWN.split('.')[0])
  assertEquals(await s.whoIs(r), undefined)

  await s.add()
  let used = await (await authenticator('https://yaks.app', s.person)).get({
    challenge: 'none',
    rpId: 'yaks.app',
  })
  let bare = await s.post('/login/passkey', '', {
    passkey: JSON.stringify(used),
  })
  assertEquals(bare.status, 400)
  assertStringIncludes(await s.said(bare), NOT_SIGNED_IN.split('.')[0])
})

test('only a signed-in person adds a passkey, and removes only their own', async () => {
  let s = await setup()
  let asked = await s.post('/login/passkey/add/options', '')
  assertEquals(asked.status, 401)
  await asked.body?.cancel()

  await s.add()
  let [kept] = await s.keys()
  let other = mint()
  await meta(s.p.env).apply(
    [{ entity: { eid: other }, person: {}, email: { address: 'eve@b.c' } }],
    KERNEL,
  )
  let theirs = await signedInAs(s.p.env, other)
  await s.post('/login/passkey/remove', theirs, { passkey: kept.entity.eid })
  assertEquals((await s.keys()).length, 1)

  let gone = await s.post('/login/passkey/remove', s.session, {
    passkey: kept.entity.eid,
  })
  assertEquals(gone.status, 303)
  assertEquals(await s.keys(), [])
  assertEquals((await s.signIn()).status, 400)
})

test('a kept credential id is never written over, by anyone, even at once', async () => {
  let s = await setup()
  await s.add()
  let [kept] = await s.keys()
  let other = mint()
  await meta(s.p.env).apply([{ entity: { eid: other }, person: {} }], KERNEL)
  let inert = (credential: string, key: string) => ({
    credential,
    key,
    alg: -8,
    signs: 0,
  })
  let keep = (credential: string, key: string, person = other) =>
    meta(s.p.env).apply([enrollment(inert(credential, key), person)], KERNEL)
  let refused = async (p: Promise<unknown>) =>
    assert((await p.then(() => null, (e) => e)) instanceof Stale)
  let credential = (kept.passkey as { credential: string }).credential

  await refused(keep(credential, 'theirs'))
  await refused(keep(credential, 'again', s.person))
  assertEquals(await s.keys(), [kept])
  assertEquals(await s.whoIs(await s.signIn()), s.person)

  let raced = await Promise.allSettled([
    keep('fixture', 'first'),
    keep('fixture', 'second'),
  ])
  assertEquals(raced.map((r) => r.status).sort(), ['fulfilled', 'rejected'])
  let rows = await meta(s.p.env).query(line`.passkey.credential=fixture`)
  assertEquals(rows.length, 1)
  let [won] = raced.flatMap((r, i) =>
    r.status == 'fulfilled' ? [['first', 'second'][i]] : []
  )
  assertEquals((rows[0].passkey as { key: string }).key, won)
})

test('the sign-in card offers passkeys by button and in the address autofill', async () => {
  let s = await setup()
  let { document } = parseHTML(await (await s.at('/login')).text())
  let form = document.querySelector('form[data-passkey="sign-in"]')!
  assertEquals(form.getAttribute('action'), '/login/passkey')
  assertEquals(
    form.getAttribute('data-passkey-options'),
    '/login/passkey/options',
  )
  assertEquals(
    document.getElementById('sign-in-address')!.getAttribute('autocomplete'),
    'username webauthn',
  )
})
