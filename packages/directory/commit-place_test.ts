import { equal, test } from '@yaks/testing'
import { assertRejects } from '@std/assert'
import { liveCommits } from './commit-place.ts'

test("a redirect from Cloudflare's API is refused and never followed with the token", async () => {
  let asked: string[] = []
  let modes: unknown[] = []
  let server = Deno.serve(
    { port: 0, hostname: '127.0.0.1', onListen() {} },
    (r) => {
      asked.push(new URL(r.url).pathname)
      return new Response(null, { status: 302, headers: { location: '/away' } })
    },
  )
  let was = globalThis.fetch
  globalThis.fetch = ((url: string, init?: RequestInit) => {
    modes.push(init?.redirect)
    return was(url, init)
  }) as typeof fetch
  try {
    let error = await assertRejects(() =>
      liveCommits({
        CF_ACCOUNT: 'acct',
        CF_WORKERS_TOKEN: 'token',
        WORKERS_API: `http://127.0.0.1:${server.addr.port}`,
      })
    )
    equal((error as { status?: number }).status, 302)
  } finally {
    globalThis.fetch = was
    await server.shutdown()
  }
  equal(asked.length, 1)
  // workerd refuses 'error' as it builds the request; Deno takes it.
  equal(modes, ['manual'])
})
