import { test } from '@yaks/testing'
import { assertEquals, assertRejects } from '@std/assert'
import { remote } from './remote.ts'

// The login is an input and requests stay in process.
test('remote inspector uses the login on resolution and HTTP requests', async () => {
  let calls: { path: string; auth: string | null }[] = []
  let host = 'inspector.test'
  let token = () => Promise.resolve('probe-token')
  let go = ((url, init) => {
    let req = new Request(url, init)
    let at = new URL(req.url)
    calls.push({
      path: at.pathname + at.search,
      auth: req.headers.get('authorization'),
    })
    return Promise.resolve(
      at.pathname == '/api/app'
        ? Response.json({ app: 'probe/empty', url: `${at.origin}/empty/api` })
        : Response.json({ ok: true }),
    )
  }) as typeof fetch
  let { url, wire } = await remote('probe/empty', host, undefined, go, {
    token,
  })
  assertEquals(url, `https://${host}/empty/api`)
  assertEquals(
    await (await wire.fetch!(
      new Request(`${url}/query`, { headers: wire.headers }),
    )).json(),
    { ok: true },
  )
  assertEquals(calls, [
    { path: '/api/app?app=probe%2Fempty', auth: 'Bearer probe-token' },
    { path: '/empty/api/query', auth: 'Bearer probe-token' },
  ])
  await assertRejects(
    () =>
      remote('missing', host, undefined, () =>
        Promise.resolve(Response.json({
          error: { code: 'not_found', message: 'no app missing' },
        }, { status: 404 })), { token }),
    Error,
    'no app missing',
  )
  await assertRejects(
    () =>
      remote('empty', host, undefined, go, {
        token: () => Promise.resolve(null),
      }),
    Error,
    'yak auth yaks.app',
  )
})
