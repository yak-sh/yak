// A build's log read on the box: its summary, then its last lines scrubbed.
import { equal, test } from '@yaks/testing'
import { assertRejects } from '@std/assert'
import { CallError } from '@yaks/tools/errors'
import { buildRead } from './built.ts'

let UUID = '138a9d6e-1a6b-4354-9257-a06f361d7e3e'
let reader = {
  CF_ACCOUNT: 'account',
  WORKERS_API: 'https://cloudflare.test',
  token: 'build-token',
}

let pages = (...lines: string[][]) => {
  let urls: string[] = []
  let fetch = ((input: RequestInfo | URL, init?: RequestInit) => {
    urls.push(String(input))
    equal(new Headers(init?.headers).get('authorization'), 'Bearer build-token')
    let i = urls.length - 1
    return Promise.resolve(Response.json({
      success: true,
      result: {
        lines: lines[i].map((l, n) => [n, l]),
        truncated: i < lines.length - 1,
        cursor: i < lines.length - 1 ? `page-${i + 1}` : undefined,
      },
    }))
  }) as typeof globalThis.fetch
  return { urls, fetch }
}

test('a build is read page by page: its summary, then its last lines scrubbed', async () => {
  let commit = 'c4aecc98' + '0'.repeat(32)
  let { urls, fetch } = pages(
    [`Build commit: ${commit}`, '--- deno task check'],
    ['error: TS2322 at sk-proj-private-value', 'API_TOKEN=abc123'],
  )
  let said = await buildRead(reader, UUID, { lines: 2, fetch })
  equal(urls, [
    `https://cloudflare.test/accounts/account/builds/builds/${UUID}/logs`,
    `https://cloudflare.test/accounts/account/builds/builds/${UUID}/logs?cursor=page-1`,
  ])
  equal(said, [
    `build     ${UUID}`,
    `commit    ${commit}`,
    'last step deno task check',
    'error     TS2322 at [redacted]',
    'if failed production did not deploy',
    'lines     4, the last 2 below',
    '',
    'error: TS2322 at [redacted]',
    'API_TOKEN=[redacted]',
  ])
})

test('a build read with no lines is its summary alone', async () => {
  let { fetch } = pages(['--- deploy staging'])
  let said = await buildRead(reader, UUID, { lines: 0, fetch })
  equal(said.at(-1), 'lines     1, the last 0 below')
})

test('a refused read says why, and a non-UUID is refused before any call', async () => {
  let fetch = (() =>
    Promise.resolve(
      new Response('', { status: 403 }),
    )) as typeof globalThis.fetch
  await assertRejects(
    () => buildRead(reader, UUID, { fetch }),
    Error,
    'build logs returned HTTP 403',
  )
  await assertRejects(() => buildRead(reader, 'abc', { fetch }), CallError)
})
