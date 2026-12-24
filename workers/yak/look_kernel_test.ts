// A look (look.ts) reads the platform owner's own pages and nothing else.
/// <reference lib="deno.ns" />
import { equal, test } from '@yaks/testing'
import { COOKIE, HOST_COOKIE } from '@yaks/platform/cookie'
import { dashboardPath } from '@yaks/platform/routes'
import { sign } from '@yaks/identity/token'
import { kernel, signIn } from './probe.ts'

test('a look reads the owner’s spaces and is refused everything else', async () => {
  let k = await kernel()
  try {
    let other = await signIn(k)
    let token = await sign({
      person: k.owner.person,
      space: null,
      exp: Math.floor(Date.now() / 1000) + 600,
      render: true,
      look: crypto.randomUUID(),
    }, k.secret)
    let at = (path: string, init: RequestInit = {}, host = k.host) =>
      k.at(host, path, {
        redirect: 'manual',
        ...init,
        headers: {
          cookie: `${host == k.host ? HOST_COOKIE : COOKIE}=${token}`,
          ...init.headers,
        },
      })
    let status = async (res: Response) => (await res.body?.cancel(), res.status)
    let own = dashboardPath(k.owner.email.split('@')[0])
    let page = await at(own)
    equal(page.status, 200)
    equal(page.headers.getSetCookie().some((c) => c.includes(COOKIE)), false)
    await page.body?.cancel()
    equal(
      [
        await status(await at(own, { method: 'POST', body: 'x=1' })),
        await status(await at(own, { headers: { upgrade: 'websocket' } })),
        await status(await at(dashboardPath(other.name))),
        await status(await at('/admin')),
        await status(await at('/login')),
        await status(await at(`${own}?sample=1`)),
        await status(await at('/', {}, `${other.name}.${k.host}`)),
      ],
      [403, 403, 403, 403, 403, 403, 403],
    )
  } finally {
    await k.stop()
  }
})
