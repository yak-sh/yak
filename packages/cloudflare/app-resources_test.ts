// A bucket is counted over every page its object list answers, up to a limit
// it says it stopped at.
import { test } from '@yaks/testing'
import { assertEquals } from '@std/assert'
import { measured } from './app-resources.ts'

let counted = async (pages: number) => {
  let asked = 0
  let was = globalThis.fetch
  globalThis.fetch = ((url: string) => {
    let n = Number(new URL(url).searchParams.get('cursor') ?? 0)
    let more = n + 1 < pages
    asked++
    return Promise.resolve(Response.json({
      success: true,
      result: [{ key: `${n}/a`, size: 3 }, { key: `${n}/b`, size: 4 }],
      result_info: { is_truncated: more, cursor: more ? String(n + 1) : '' },
    }))
  }) as typeof fetch
  try {
    let holds = await measured(
      {
        CF_ACCOUNT: 'a',
        CF_WORKERS_TOKEN: 't',
        WORKERS_API: 'https://cf.test',
      },
      { type: 'r2_bucket', name: 'FILES', resource: 'b', id: 'b' },
    )
    return { holds, asked }
  } finally {
    globalThis.fetch = was
  }
}

test('a bucket is counted over all its pages', async () => {
  assertEquals(await counted(3), { holds: { objects: 6, bytes: 21 }, asked: 3 })
})

test('a bucket past the page limit says it holds more', async () => {
  assertEquals(await counted(50), {
    holds: { objects: 20, bytes: 70, more: true },
    asked: 10,
  })
})
