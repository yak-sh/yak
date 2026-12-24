// Where an installed copy lands, and the sandbox it can be put in.
import { test } from '@yaks/testing'
import { assertEquals } from '@std/assert'
import {
  bearerOf,
  landing,
  SANDBOX,
  stored,
  tokenOf,
  walled,
} from './installs.ts'

test('a copy lands at its own slug, else its name, numbered', async () => {
  let at = (held: string[], as?: string) =>
    landing(
      'chores',
      'chore-chart',
      (s) => Promise.resolve(!held.includes(s)),
      as,
    )
  assertEquals(await at([]), 'chores')
  assertEquals(await at(['chores']), 'chore-chart')
  assertEquals(
    await at(['chores', 'chore-chart', 'chore-chart-2']),
    'chore-chart-3',
  )
  assertEquals(await at(['chores'], 'mine'), 'mine')
})

test('a numbered copy of the longest name still fits an address', async () => {
  let name = 'chore-chart'.padEnd(63, 'x')
  let at = await landing(
    'chores',
    name,
    (s) => Promise.resolve(!['chores', name].includes(s)),
  )
  assertEquals(at, `${name.slice(0, 61)}-2`)
})

test("a sandboxed app's answers are walled, its own policy kept", () => {
  let res = walled(
    new Response('hi', { headers: { 'content-security-policy': 'img-src *' } }),
  )
  assertEquals(
    res.headers.get('content-security-policy'),
    `img-src *, ${SANDBOX}`,
  )
  assertEquals(res.headers.get('referrer-policy'), 'no-referrer')
  let socket = { status: 101 } as Response
  assertEquals(walled(socket), socket)
})

test("a sandboxed page's token rides its path or its bearer", () => {
  assertEquals(tokenOf('/~abc/api/query'), { token: 'abc', rest: '/api/query' })
  assertEquals(tokenOf('/~abc'), { token: 'abc', rest: '/' })
  assertEquals(tokenOf('/api/query'), null)
  let asked = (authorization: string) =>
    bearerOf(new Request('https://x/', { headers: { authorization } }))
  assertEquals([asked('Bearer t1'), asked('Basic t1')], ['t1', null])
})

test("a sandboxed page's storage cannot close its own block", () => {
  let tags = stored('/notes/~t/', { k: '</script>' }, true)
  assertEquals(
    tags.includes('</script><script src="/notes/~t/api/storage.js">'),
    true,
  )
  assertEquals(tags.split('</script>').length, 3)
})
