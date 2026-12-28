import { assertEquals, assertStringIncludes } from '@std/assert'
import { test } from '@yaks/testing'
import { COOKIE, HOST_COOKIE } from '@yaks/platform/cookie'
import {
  hostCookie,
  protectedCookie,
  sessionCookie,
  SHARED_UNTIL,
} from './browser-cookie.ts'
import { sign } from './token.ts'

let request = (host: string, cookie: string) =>
  new Request(`https://${host}/login`, { headers: { cookie } })
let secret = 'host-cookie-test'
let env = { APEX: 'yaks.app', SESSION_SECRET: secret }
let token = await sign({
  person: crypto.randomUUID(),
  space: null,
  exp: Math.floor(Date.now() / 1000) + 3600,
}, secret)

test('a host-only cookie takes precedence without removing shared sessions', () => {
  for (
    let cookie of [
      `${COOKIE}=planted; ${HOST_COOKIE}=mine; ${COOKIE}=shared`,
      `${HOST_COOKIE}=mine; ${COOKIE}=planted`,
    ]
  ) {
    assertEquals(sessionCookie(request('yaks.app', cookie)), 'mine')
    assertEquals(sessionCookie(request('space.yaks.app', cookie)), 'mine')
    assertEquals(
      sessionCookie(request('space.yaks.app', `${COOKIE}=planted`)),
      'planted',
    )
  }
  let req = request('yaks.app', `${COOKIE}=shared`)
  assertEquals(sessionCookie(req, {}, SHARED_UNTIL - 1), 'shared')
  assertEquals(sessionCookie(req, {}, SHARED_UNTIL), null)
  assertEquals(
    sessionCookie(request('yaks.app', `${HOST_COOKIE}=; ${COOKIE}=shared`)),
    '',
  )
})

test('an existing sign-in gains a protected cookie without changing its session', async () => {
  let req = request('yaks.app', `${COOKIE}=${token}`)
  let res = await protectedCookie(req, env, new Response('ok'))
  let set = res.headers.get('set-cookie')!
  assertStringIncludes(set, `${HOST_COOKIE}=${token}`)
  assertStringIncludes(set, 'Path=/;')
  assertStringIncludes(set, 'Secure; HttpOnly; SameSite=Lax')
  assertEquals(set.includes('Domain='), false)
  assertEquals(await res.text(), 'ok')
  let own = request('yaks.app', `${HOST_COOKIE}=${token}`)
  assertEquals(
    (await protectedCookie(own, env, new Response('ok'))).headers.get(
      'set-cookie',
    ),
    null,
  )
})

test('sign-in and sign-out set both cookies only on the apex', async () => {
  let set = `${COOKIE}=signed-out; Domain=yaks.app; Path=/; Secure; HttpOnly`
  let res = new Response(null, { headers: { 'set-cookie': set } })
  let at = await protectedCookie(request('yaks.app', ''), env, res)
  assertEquals(at.headers.getSetCookie(), [
    set,
    `${HOST_COOKIE}=signed-out; Path=/; Secure; HttpOnly`,
  ])
  let elsewhere = await protectedCookie(
    request('space.yaks.app', ''),
    env,
    new Response(null, { headers: { 'set-cookie': set } }),
  )
  assertEquals(elsewhere.headers.getSetCookie(), [set])
  assertEquals(hostCookie('x', 60).includes('Domain='), false)
})
