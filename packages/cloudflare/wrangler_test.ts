// What every Wrangler door shares: the subcommand an argument list names, and
// what a failed run throws.
import { test } from '@yaks/testing'
import { assertEquals } from '@std/assert'
import { command, failure, retried } from './wrangler.ts'

test('the subcommand is the first argument past the --env flag, wherever it sits', () => {
  for (
    let args of [
      ['deploy'],
      ['deploy', '--env', 'staging'],
      ['--env', 'staging', 'deploy'],
      ['--env=staging', 'deploy'],
      ['-e', 'staging', 'deploy'],
    ]
  ) assertEquals(command(args), 'deploy')
  assertEquals(command(['--env', 'staging', 'dev']), 'dev')
  assertEquals(command(['secret', 'put', 'deploy']), 'secret')
})

test("Cloudflare's API failing is one fault whichever endpoint met it", () => {
  let down = (path: string) =>
    failure(['deployments', 'list'], {
      code: 1,
      output:
        `\x1b[31m✘ [ERROR]\x1b[0m Received a malformed response from the API\n\n  no healthy upstream\n  GET /accounts/a/workers/scripts/yak/${path} -> 503 Service Unavailable\n  Cloudflare Ray ID: 1`,
    })
  let [a, b] = [down('deployments'), down('versions?deployable=true')]
  assertEquals(
    [
      a.message,
      (a as { fault?: string }).fault,
      (b as { fault?: string }).fault,
    ],
    [
      "Cloudflare's API failed: GET /accounts/a/workers/scripts/yak/deployments -> 503 Service Unavailable",
      'cloudflare api failed',
      'cloudflare api failed',
    ],
  )
  let signedOut = failure(['deployments', 'list'], {
    code: 1,
    output: 'Not logged in.',
  })
  assertEquals(
    [signedOut.message, 'fault' in signedOut],
    ['wrangler deployments exited 1: Not logged in.', false],
  )
})

test("Cloudflare asking for a slower pace is waited out, not a deploy's failure", async () => {
  let throttled = {
    code: 1,
    output:
      '\x1b[31m✘ [ERROR]\x1b[0m A request to the Cloudflare API (/accounts/a/queues) failed.\n\n  Please wait and consider throttling your request speed [code: 971]\n',
  }
  let logOnly = {
    code: 1,
    output:
      '✘ [ERROR] A request to the Cloudflare API (/accounts/a/queues) failed.\n',
    log:
      '-- START CF API RESPONSE: Too Many Requests 429\nA request to the Cloudflare API (/accounts/a/queues) failed.',
  }
  assertEquals(
    [throttled, logOnly].map((r) =>
      (failure(['deploy'], r) as { fault?: string }).fault
    ),
    ['cloudflare api failed', 'cloudflare api failed'],
  )
  let results = [throttled, { code: 0, output: 'ok' }]
  let waits: number[] = []
  let done = await retried(
    ['deploy'],
    () => Promise.resolve(results.shift()!),
    {
      wait: (ms: number) => {
        waits.push(ms)
        return Promise.resolve()
      },
      attempts: 3,
    },
  )
  assertEquals([done.code, waits], [0, [1000]])
})

test('a binding Cloudflare could not generate is asked again; an invalid script is not', async () => {
  let ungenerated = {
    code: 1,
    output:
      '\x1b[31m✘ [ERROR]\x1b[0m A request to the Cloudflare API (/accounts/a/workers/scripts/yak-store-staging/versions) failed.\n\n  binding VAULT of type d1 failed to generate. Please try again later or contact support. [code: 10021]\n',
  }
  let invalid = {
    code: 1,
    output:
      '✘ [ERROR] A request to the Cloudflare API (/accounts/a/workers/scripts/yak/versions) failed.\n\n  Uncaught ReferenceError: x is not defined [code: 10021]\n',
  }
  assertEquals(
    [ungenerated, invalid].map((r) =>
      (failure(['deploy'], r) as { fault?: string }).fault
    ),
    ['cloudflare api failed', undefined],
  )
  let results = [ungenerated, { code: 0, output: 'ok' }]
  let done = await retried(
    ['deploy'],
    () => Promise.resolve(results.shift()!),
    { wait: () => Promise.resolve(), attempts: 3 },
  )
  assertEquals(done.code, 0)
})

test("a deploy's failed triggers are each judged, whichever answered last", () => {
  let item = (name: string, why: string) =>
    `    - Workflow "${name}": A request to the Cloudflare API (/accounts/a/workflows/${name}) failed.\n      - ${why}`
  let judged = (items: string[], statuses: number[]) => {
    let output =
      `Trigger configuration for "yak" was only partially updated:\n\n  Workflows:\n${
        items.join('\n')
      }\n\nSuccessful trigger changes were not rolled back.`
    let log = statuses.map((s) => `-- START CF API RESPONSE: Said ${s}\n---\n`)
      .join('')
    let error = failure(['triggers', 'deploy'], {
      code: 1,
      output: `\x1b[31m✘ [ERROR]\x1b[0m ${output}\n`,
      log: log + output,
    })
    return 'fault' in error
  }
  let internal = item('a', 'internal error [code: 10001]')
  let refused = item('b', 'Invalid binding [code: 10021]')
  assertEquals(judged([internal], [200, 500, 200]), true)
  assertEquals(judged([internal], [200, 403, 200]), false)
  assertEquals(judged([internal], [500, 403, 200]), false)
  assertEquals(judged([internal, refused], [500, 400, 200]), false)
  assertEquals(judged([internal, refused], [400, 500]), false)
  assertEquals(
    judged([item('a', 'Please slow down [code: 971]')], [200, 200]),
    true,
  )
  assertEquals(
    judged([
      item('a', 'workflows.api.error.internal_server [code: 10001]'),
    ], [400, 200]),
    true,
  )
  assertEquals(judged(['    - fetch failed'], [200]), true)
  assertEquals(
    judged([internal, '    - Workflow "b" has "schedules" configured.'], [500]),
    false,
  )
  assertEquals(judged([internal], []), false)
})
