// A bucket's keys come from every page its listing answers, and a put names
// its object's path under the bucket.
import { test } from '@yaks/testing'
import { assertEquals } from '@std/assert'
import { bucket } from './r2.ts'

let served = async (
  pages: string[][],
  run: (b: ReturnType<typeof bucket>) => Promise<unknown>,
) => {
  let asked: string[] = []
  let was = globalThis.fetch
  globalThis.fetch = ((url: string, init?: RequestInit) => {
    let at = new URL(url)
    asked.push(`${init?.method ?? 'GET'} ${at.pathname}${at.search}`)
    let n = Number(at.searchParams.get('cursor') ?? 0)
    let result = (pages[n] ?? []).map((key) => ({ key }))
    let more = n + 1 < pages.length
    return Promise.resolve(Response.json({
      success: true,
      result,
      result_info: { is_truncated: more, cursor: more ? String(n + 1) : '' },
    }))
  }) as typeof fetch
  try {
    let got = await run(
      bucket({ CF_ACCOUNT: 'a', WORKERS_API: 'https://cf.test' }, 'b', {}),
    )
    return { got, asked }
  } finally {
    globalThis.fetch = was
  }
}

test('keys reads every page under the prefix', async () => {
  let { got, asked } = await served(
    [['p/1', 'p/2'], ['p/3']],
    (b) => b.keys('p/'),
  )
  assertEquals([...got as Set<string>], ['p/1', 'p/2', 'p/3'])
  assertEquals(asked, [
    'GET /accounts/a/r2/buckets/b/objects?prefix=p%2F&per_page=1000',
    'GET /accounts/a/r2/buckets/b/objects?prefix=p%2F&per_page=1000&cursor=1',
  ])
})

test('put writes the object at its key', async () => {
  let { asked } = await served(
    [],
    (b) => b.put('.platform-assets/_yak/x.js', 'x'),
  )
  assertEquals(asked, [
    'PUT /accounts/a/r2/buckets/b/objects/.platform-assets/_yak/x.js',
  ])
})

test('get answers the object, or nothing where there is none', async () => {
  let was = globalThis.fetch
  globalThis.fetch = ((url: string) =>
    Promise.resolve(
      url.endsWith('/here')
        ? new Response('bytes')
        : new Response(null, { status: 404 }),
    )) as typeof fetch
  try {
    let b = bucket({ CF_ACCOUNT: 'a', WORKERS_API: 'https://cf.test' }, 'b', {})
    assertEquals(new TextDecoder().decode(await b.get('here')), 'bytes')
    assertEquals(await b.get('gone'), undefined)
  } finally {
    globalThis.fetch = was
  }
})
