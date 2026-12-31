// Every failed Workers Build of main reaches the tracker under its cause.
import { clock, test } from '@yaks/testing'
import type { Bundle, Comp } from '@yaks/graph'
import { Stale } from '@yaks/graph/errors'
import { within } from '@yaks/workerd/defects'
import {
  assert,
  assertEquals,
  assertInstanceOf,
  assertRejects,
  assertStringIncludes,
} from '@std/assert'
import {
  broke,
  BuildFailed,
  builds,
  type Built,
  diagnosed,
  type Env,
  rebuild,
  type Rows,
  uploaded,
} from './build-events.ts'
import { deployed, failure } from './builds.ts'

let event = (type: string): Built => ({
  type: `cf.workersBuilds.worker.build.${type}`,
  source: { workerName: 'yak' },
  payload: {
    buildUuid: 'build-1',
    buildTriggerMetadata: {
      branch: 'main',
      commitHash: '191f7134aa',
      commitMessage: '@yaks/mail pulls what arrived',
    },
  },
})

test('builds: a failure is filed under its build, with its commit', () => {
  let b = broke(event('failed'))!
  assertEquals(b.build, 'build-1')
  assertEquals(b.request, 'BUILD yak 191f7134')
  assertEquals(b.tags, { worker: 'yak', commit: '191f7134aa', branch: 'main' })
  assertInstanceOf(b.error, BuildFailed)
  assertEquals(
    b.error.message,
    'the Workers Build of yak at 191f7134 (main) failed: ' +
      '@yaks/mail pulls what arrived',
  )
})

let logPages = [
  Response.json({
    success: true,
    result: {
      cursor: 'next-page',
      truncated: true,
      lines: [[1, '--- deno task check']],
    },
  }),
  Response.json({
    success: true,
    result: { lines: [[2, 'error: TS2322 at sk-proj-private-value']] },
  }),
]
test('builds: report links to the failing build and summarizes its log safely', async () => {
  let env = {
    CF_ACCOUNT: 'account',
    BUILD_LOG_TOKEN: 'secret-build-token',
    WORKERS_API: 'https://cloudflare.test',
  } as Env
  let urls: string[] = []
  let was = globalThis.fetch
  globalThis.fetch = (input, init) => {
    let url = String(input)
    urls.push(url)
    assertEquals(
      new Headers(init?.headers).get('authorization'),
      'Bearer secret-build-token',
    )
    return Promise.resolve(logPages[urls.length - 1])
  }
  try {
    let report = await diagnosed(env, broke(event('failed'))!)
    assertEquals(urls, [
      'https://cloudflare.test/accounts/account/builds/builds/build-1/logs',
      'https://cloudflare.test/accounts/account/builds/builds/build-1/logs?cursor=next-page',
    ])
    assertStringIncludes(
      report.error.message,
      'Step: deno task check; error: TS2322 at [redacted]; ' +
        'production did not deploy',
    )
    assertStringIncludes(
      report.error.message,
      'https://dash.cloudflare.com/account/workers/services/view/yak/production/builds/build-1',
    )
    assertEquals(report.error.message.includes('sk-proj-private-value'), false)
    assertEquals(report.error.message.includes('secret-build-token'), false)
  } finally {
    globalThis.fetch = was
  }
})

test('builds: the error names its statement, place and code', () => {
  let log = [
    'Executing user deploy command: deno task deploy:yak',
    'Task deploy:yak deno run -A workers/yak/wrangler.ts deploy',
    '✘ [ERROR] A request to the Cloudflare API (/accounts/0f9613dfd3f0451df0bd0f12a1372ea3/workers/scripts/yak) failed.',
    '',
    '  Uncaught TypeError: Invalid URL string.',
    '    at null.<anonymous> (file:///opt/buildhome/repo/packages/tracker/report.ts:103:12)',
    '    at init_report (index.js:1:298)',
    '   [code: 10021]',
    'Failed: error occurred while running deploy command',
  ]
  assertEquals(failure(log), {
    step: 'deploy yak',
    reason: 'Uncaught TypeError: Invalid URL string at ' +
      'packages/tracker/report.ts:103 [code 10021]',
  })
  assertEquals(
    failure([
      'Executing user build command: ../../bin/build-yak install',
      '--- deploy yak',
      '▲ [WARNING] A fetch request failed, likely due to a connectivity issue.',
      '✘ [ERROR] fetch failed',
      'Failed: error occurred while running deploy command',
    ]),
    { step: 'deploy yak', reason: 'fetch failed' },
  )
  assertEquals(
    failure([
      'Executing user build command: ../../bin/build-yak install',
      'Site assets: ready in 2.624s',
      'error: Uncaught (in promise) TimeoutError: The operation was aborted',
      'Failed: error occurred while running deploy command',
    ]),
    {
      step: 'deploy command',
      reason: 'Uncaught (in promise) TimeoutError: The operation was aborted',
    },
  )
  assertEquals(failure(['--- deno task test', 'error: Test failed']), {
    step: 'deno task test',
    reason: 'Test failed',
  })
  assertEquals(
    failure(['ENOSPC: no space left on device']).reason,
    'disk full',
  )
  assertEquals(failure(['Retrying after timeout']).reason, 'timeout')
  assertEquals(
    failure([
      'Cloning repository...',
      'Failed: error occurred while fetching repository',
    ]),
    { step: 'Workers Builds setup', reason: 'repository fetch failed' },
  )
  assertEquals(
    failure([
      'Detected the following tools from environment: nodejs@24.22.1',
      'Failed: error occurred while installing tools or dependencies',
    ]),
    { step: 'Workers Builds setup', reason: 'tool install failed' },
  )
  assertEquals(
    failure([
      'Executing user build command: ../../bin/build-yak install',
      'Segmentation fault',
      'Failed: error occurred while running build command',
    ]),
    { step: 'build command', reason: 'segmentation fault' },
  )
  assertEquals(
    failure([
      'Build failed: Your build is configured with a build token that ' +
      'belongs to a user who has left your organization. This token is no ' +
      'longer valid and cannot be managed by other members.',
    ]).reason,
    'build token invalid',
  )
})

test('builds: a hook failure gets its checked-out commit from the log', async () => {
  let commit = 'a6aa52d9' + '1'.repeat(32)
  let hook = event('failed')
  hook.payload!.buildTriggerMetadata!.commitHash = ''
  let env = { CF_ACCOUNT: 'account', BUILD_LOG_TOKEN: 'test-token' } as Env
  let was = globalThis.fetch
  globalThis.fetch = () =>
    Promise.resolve(Response.json({
      success: true,
      result: {
        lines: [[1, `Build commit: ${commit}`], [2, 'error: missing module']],
      },
    }))
  try {
    let report = await diagnosed(env, broke(hook)!)
    assertEquals(report.commit, commit)
    assertEquals(report.tags.commit, commit)
    assertEquals(report.request, 'BUILD yak a6aa52d9')
    assertStringIncludes(report.error.message, 'at a6aa52d9')
    assertStringIncludes(report.error.message, 'error: missing module')
  } finally {
    globalThis.fetch = was
  }
})

test('builds: a build that fails at staging says production deployed', async () => {
  let env = { CF_ACCOUNT: 'account', BUILD_LOG_TOKEN: 'test-token' } as Env
  let was = globalThis.fetch
  globalThis.fetch = () =>
    Promise.resolve(Response.json({
      success: true,
      result: {
        lines: [
          [1, 'Task deploy:yak deno run -A workers/yak/wrangler.ts deploy'],
          [2, 'Task deploy:yak-staging deno run -A workers/yak/wrangler.ts'],
          [3, '✘ [ERROR] A request to the Cloudflare API failed.'],
        ],
      },
    }))
  try {
    let report = await diagnosed(env, broke(event('failed'))!)
    assertStringIncludes(
      report.error.message,
      'Step: deploy staging; error: A request to the Cloudflare API failed; ' +
        'production deployed; staging did not',
    )
  } finally {
    globalThis.fetch = was
  }
})

test('builds: a logs API failure keeps the build link in the report', async () => {
  let env = { CF_ACCOUNT: 'account', BUILD_LOG_TOKEN: 'test-token' } as Env
  let was = globalThis.fetch
  globalThis.fetch = () => Promise.resolve(new Response('', { status: 403 }))
  try {
    let report = await diagnosed(env, broke(event('failed'))!)
    assertStringIncludes(
      report.error.message,
      'Details unavailable: build logs returned HTTP 403',
    )
    assertStringIncludes(report.error.message, '/production/builds/build-1')
    assertEquals(report.error.message.includes('deploy'), false)
  } finally {
    globalThis.fetch = was
  }
})

test('builds: any other event is nothing to file', () => {
  for (let type of ['started', 'succeeded', 'canceled']) {
    assertEquals(broke(event(type)), null)
  }
})

test('builds: only the production build that uploaded this Worker starts it', async () => {
  let version = '2026-12-01T20:01:00.000Z'
  let since = '2026-12-01T20:00:00.000Z'
  let until = '2026-12-01T20:02:00.000Z'
  let built = (branch: string, runningAt: string, stoppedAt: string): Built => {
    let body = event('succeeded')
    Object.assign(body.payload!, { runningAt, stoppedAt })
    body.payload!.buildTriggerMetadata!.branch = branch
    return body
  }
  let started = 0
  let acked = 0
  let messages = [
    built('main', since, until),
    built('preview', since, until),
    built('main', until, until),
  ].map((body) => ({ body, ack: () => acked++ }))
  await builds({ messages }, {
    CF_VERSION_METADATA: { id: 'new', timestamp: version },
  }, {
    rows: receipts(),
    started: () => Promise.resolve(started++),
  })
  assertEquals(started, 1)
  assertEquals(acked, 3)
  // One that failed after its upload still put this Worker live.
  let failed = built('main', since, until)
  failed.type = failed.type!.replace('succeeded', 'failed')
  assert(uploaded(failed, 'yak', version))
  assertEquals(uploaded(failed, 'yak', '2026-12-01T19:00:00.000Z'), false)
})

test('builds: a failed build of a branch that deploys nothing is not filed', () => {
  let branch = event('failed')
  branch.payload!.buildTriggerMetadata!.branch = 'worktree-agent-1'
  assertEquals(broke(branch), null)
})

// The host's receipts, as its conditional write answers them: an entity's second receipt finds its first and is Stale. A
// `built` note is read back by its build.
let receipts = (): Rows => {
  let held = new Map<string, Bundle>()
  return {
    query: (line) => {
      let row = held.get(line.match(/eid=([^&]+)/)?.[1] ?? '')
      return Promise.resolve(row?.built ? [row] : [])
    },
    write: (bundles) => {
      for (let bundle of bundles) {
        let eid = String(bundle.entity?.eid)
        if (bundle.$was && held.get(eid)?.failed) {
          return Promise.reject(new Stale(eid, 'failed', 'at', 'noted'))
        }
        held.set(eid, { ...held.get(eid), ...bundle })
      }
      return Promise.resolve(bundles)
    },
  }
}

// What reaches the deploy hook and the tracker. Tracker intake keeps one
// occurrence per eid, also when it receives the same occurrence again.
let still = () => Promise.resolve()

let consumed = async (
  batches: Built[][],
  hook: number | null = 200,
  answer: unknown = { success: true, result: { build_uuid: 'build-2' } },
) => {
  let rows: Bundle[] = []
  let host = { rows: receipts(), started: still }
  let env = {
    ...hook == null ? {} : { BUILD_HOOK: 'https://hook.test/main' },
    ERRORS: {
      send: (sent: Bundle[]) => {
        rows.push(...sent)
        return Promise.resolve()
      },
    },
  } as Env
  let asked = 0
  let fetch = globalThis.fetch
  globalThis.fetch = () => (
    asked++, Promise.resolve(Response.json(answer, { status: hook ?? 500 }))
  )
  try {
    await within(env, {}, async () => {
      for (let batch of batches) {
        await builds(
          { messages: batch.map((body) => ({ body, ack() {} })) },
          env,
          host,
        )
      }
    })
  } finally {
    globalThis.fetch = fetch
  }
  let filed = new Set(
    rows.filter((r) =>
      (r.exception as { type?: string } | undefined)?.type == 'BuildFailed'
    ).map((r) => r.entity.eid),
  ).size
  return { asked, filed }
}

// What the deploy hook's own build says when it fails: main, and no commit.
let hooked = () => {
  let e = event('failed')
  e.payload!.buildUuid = 'build-2'
  e.payload!.buildTriggerMetadata!.commitHash = ''
  return e
}

test('builds: a first failure is filed and rebuilt once', async () => {
  let once = { asked: 1, filed: 1 }
  assertEquals(await consumed([[event('failed')]]), once)
  // The queue delivering the same failure again, in one batch or the next.
  assertEquals(await consumed([[event('failed'), event('failed')]]), once)
  assertEquals(await consumed([[event('failed')], [event('failed')]]), once)
})

test("builds: another Worker's failure is filed and starts no rebuild", async () => {
  let other = event('failed')
  other.source!.workerName = 'yak-tracker'
  assertEquals(await consumed([[other]]), { asked: 0, filed: 1 })
})

test('builds: a pending rebuild still leaves the failed build in the tracker', async () => {
  let pending = { success: true, result: { already_exists: true } }
  assertEquals(
    await consumed([[event('failed')]], 200, pending),
    { asked: 1, filed: 1 },
  )
})

test('builds: a hook that answers 200 without success started nothing', async () => {
  assertEquals(
    await consumed([[event('failed')]], 200, { success: false }),
    { asked: 1, filed: 1 },
  )
})

test("builds: the rebuild's failure is filed under the commit it rebuilt", async () => {
  assertEquals(
    await consumed([[event('failed')], [hooked()]]),
    { asked: 1, filed: 2 },
  )
})

test('builds: a failure that earns no rebuild is filed', async () => {
  let filed = { asked: 0, filed: 1 }
  assertEquals(await consumed([[event('failed')]], null), filed)
  assertEquals(await consumed([[event('failed')]], 404), { ...filed, asked: 1 })
  // The commit's second build, after its first earned the rebuild.
  let again = event('failed')
  again.payload!.buildUuid = 'build-3'
  assertEquals(
    await consumed([[event('failed'), again]]),
    { asked: 1, filed: 2 },
  )
})

test('builds: an unlinked hook failure is filed without another rebuild', async () => {
  assertEquals(broke(hooked())!.commit, undefined)
  assertEquals(broke(hooked())!.request, 'BUILD yak unknown')
  assertEquals(
    await consumed([[hooked()], [hooked()]]),
    { asked: 0, filed: 1 },
  )
})

test('builds: a tracker queue outage leaves the build event unacknowledged', async () => {
  let sent: string[] = []
  let acked = 0
  let host = { rows: receipts(), started: still }
  let env = {
    ERRORS: {
      send: (rows: Bundle[]) => {
        let occurrence = rows.find((r) =>
          (r.exception as Comp | undefined)?.type == 'BuildFailed'
        )
        if (!occurrence) return Promise.resolve()
        sent.push(occurrence.entity.eid)
        return sent.length == 1
          ? Promise.reject(new Error('tracker queue unavailable'))
          : Promise.resolve()
      },
    },
  } as Env
  let batch = { messages: [{ body: event('failed'), ack: () => acked++ }] }
  let consume = () => within(env, {}, () => builds(batch, env, host), clock())
  await assertRejects(consume, Error, 'tracker queue unavailable')
  assertEquals(acked, 0)
  await consume()
  assertEquals(acked, 1)
  assertEquals(sent, [sent[0], sent[0]])
})

test('builds: with no hook there is nothing to start', async () => {
  assertEquals(await rebuild({} as Env), {
    started: false,
    said: 'no BUILD_HOOK',
  })
})

test('builds: a failed hook request does not disclose its credential', async () => {
  let was = globalThis.fetch
  let sent: Bundle[] = []
  let env = {
    BUILD_HOOK: 'https://hook.test/secret',
    ERRORS: {
      send: (rows: Bundle[]) => {
        sent.push(...rows)
        return Promise.resolve()
      },
    },
  } as Env
  globalThis.fetch = () => Promise.reject(new Error('https://hook.test/secret'))
  try {
    assertEquals(
      (await within(env, {}, () => rebuild(env), clock())).said,
      'failed to reach deploy hook',
    )
    assertEquals(sent.filter((row) => row.error).length, 1)
    assertEquals(
      JSON.stringify(sent).includes('https://hook.test/secret'),
      false,
    )
  } finally {
    globalThis.fetch = was
  }
})

// What these builds are filed under, each log ending in its line: the cause
// the tracker keeps one bug for, and the commit that was built.
let diagnoses = async (logs: Record<string, string>) => {
  let env = {
    CF_ACCOUNT: 'account',
    BUILD_LOG_TOKEN: 'token',
    WORKERS_API: 'https://cloudflare.test',
  } as Env
  let fetch = globalThis.fetch
  globalThis.fetch = (input) => {
    let uuid = String(input).match(/builds\/builds\/([^/]+)\/logs/)?.[1]
    return Promise.resolve(Response.json({
      success: true,
      result: { lines: [[1, '--- deno task check'], [2, logs[uuid!] ?? '']] },
    }))
  }
  try {
    return await Promise.all(
      Object.keys(logs).map(async (uuid, i) => {
        let e = event('failed')
        e.payload!.buildUuid = uuid
        e.payload!.buildTriggerMetadata!.commitHash = `c${i}`
        let b = await diagnosed(env, broke(e)!)
        return [b.cause, b.commit, b.error.message]
      }),
    )
  } finally {
    globalThis.fetch = fetch
  }
}

test('builds: one cause across commits is one bug, naming each commit', async () => {
  let mkdtemp = 'error: Uncaught (in promise) Error: ENOENT: no such file or ' +
    "directory, mkdtemp '/opt/buildhome/repo/workers/yak/.wrangler/sibling-X'"
  let error = 'Uncaught (in promise) Error: ENOENT: no such file or ' +
    "directory, mkdtemp 'workers/yak/.wrangler/sibling-X'"
  let found = await diagnoses({
    'build-1': mkdtemp,
    'build-2': mkdtemp,
    'build-3': 'error: TS2322 in report.ts:105',
  })
  assertEquals(found.map(([cause]) => cause), [
    `deno task check: ${error}`,
    `deno task check: ${error}`,
    'deno task check: TS2322 in report.ts:105',
  ])
  found.forEach(([cause, commit, message]) => {
    assertStringIncludes(message!, `at ${commit} (main) failed`)
    assertStringIncludes(message!, cause!.replace('deno task check: ', ''))
  })
})

test('builds: the bundler diagnostic survives its wrapper errors', () => {
  assertEquals(
    failure([
      'Task deploy:yak deno run -A workers/yak/wrangler.ts deploy',
      '✘ [ERROR] Could not resolve "stemmer"',
      'error: Uncaught (in promise) Error: Build failed with 1 error:',
      'error: Uncaught (in promise) Error: Kernel modules generation failed',
    ]),
    { step: 'deploy yak', reason: 'Could not resolve "stemmer"' },
  )
  let diagnostic =
    'script(selectSideLink) in packages/ux/sidebar.ts: export selectSideLink from its module'
  let printed = diagnostic.replace('packages/', '/opt/buildhome/repo/packages/')
  let located = 'sidebar.ts:4:30: ERROR: [plugin: scripts] '
  let later = [
    located + printed,
    'error: Uncaught (in promise) Error: Kernel modules generation failed',
    '    at generated (file:///opt/buildhome/repo/workers/yak/wrangler.ts:219:30)',
    'Failed: error occurred while running deploy command',
  ]
  assertEquals(
    failure([
      '--- deploy yak',
      `✘ [ERROR] ${printed} [plugin scripts]`,
      'error: Uncaught (in promise) Error: Build failed with 1 error:',
      ...later,
    ]),
    { step: 'deploy yak', reason: `${diagnostic} [plugin scripts]` },
  )
  assertEquals(failure(['--- deploy yak', ...later]), {
    step: 'deploy yak',
    reason: located + diagnostic,
  })
})

test('builds: a host deploy names what Wrangler said, not its wrapper', () => {
  let wrapper =
    'error: Uncaught (in promise) Error: Store deploy failed with code 1'
  let at = '    at file:///opt/buildhome/repo/workers/yak/wrangler.ts:2192:21'
  assertEquals(
    failure([
      'Task deploy:yak-staging deno run -A workers/yak/wrangler.ts deploy',
      '✘ [ERROR] A request to the Cloudflare API (/accounts/a/workers/scripts/yak-store-staging) failed.',
      '  Script too large [code: 10027]',
      wrapper,
      at,
      'Failed: error occurred while running deploy command',
    ]),
    {
      step: 'deploy staging',
      reason: 'A request to the Cloudflare API ' +
        '(/accounts/a/workers/scripts/yak-store-staging) failed: ' +
        'Script too large [code 10027]',
    },
  )
  assertEquals(
    failure(['--- deploy staging', wrapper, at]).reason,
    'Uncaught (in promise) Error: Store deploy failed with code 1 at ' +
      'workers/yak/wrangler.ts:2192',
  )
})

test('builds: triggers that failed are named, and the version that went live is not denied', () => {
  let failed = failure([
    '--- deploy yak',
    '✘ [ERROR] Trigger configuration for "yak" was only partially updated:',
    '',
    '  ',
    '    Workflows:',
    '      - Workflow "yak-video-poster": A request to the Cloudflare API (/accounts/a/workflows/yak-video-poster) failed.',
    '        - workflows.api.error.internal_server [code: 10001]',
    '  ',
    '  Successful trigger changes were not rolled back.',
    'Failed: error occurred while running deploy command',
  ])
  assertEquals(failed, {
    step: 'deploy yak',
    reason: 'Trigger configuration for "yak" was only partially updated: ' +
      'Workflows: Workflow "yak-video-poster": A request to the ' +
      'Cloudflare API (/accounts/a/workflows/yak-video-poster) failed: ' +
      'workflows.api.error.internal_server [code 10001]',
  })
  assertEquals(
    deployed(failed),
    'the kernel went live without all its triggers; nothing after it deployed',
  )
  assertEquals(
    deployed({
      ...failed,
      reason: failed.reason.replace('"yak"', '"yak-out"'),
    }),
    'production did not deploy',
  )
})

test('builds: a failed post-deploy probe names the environment and says the version is live', () => {
  for (let env of ['staging', 'production']) {
    let step = env == 'staging' ? 'deploy staging' : 'deploy yak'
    let reason =
      `${env} is failing on the version just put live (v1): https://example.com/me: 503`
    let failed = failure([
      `--- ${step}`,
      `error: Uncaught (in promise) Error: ${reason}`,
      'Failed: error occurred while running deploy command',
    ])
    assertEquals(failed, {
      step,
      reason: `Uncaught (in promise) Error: ${reason}`,
    })
    assertEquals(
      deployed(failed),
      'the new version serves and fails: roll back or fix forward',
    )
  }
})

test('builds: a Worker that fails after others went live names those', () => {
  let refused = [
    '✘ [ERROR] A request to the Cloudflare API (/accounts/a/workers/scripts/yak-query/versions) failed.',
    '  Uncaught Error: Disallowed operation called within global scope. [code: 10021]',
    'Failed: error occurred while running deploy command',
  ]
  let after = (...lines: string[]) =>
    deployed(failure(['--- deploy yak', ...lines, ...refused]))
  assertEquals(
    after(
      'No targets deployed for yak-out (0.65 sec)',
      '╰  SUCCESS  Deployed yak version v1 at 100% (0.72 sec)',
      'Deployed yak triggers (2.66 sec)',
    ),
    'yak-out, yak went live before the failure and still serve; the rest of production did not deploy',
  )
  assertEquals(
    after('Uploaded yak (10.83 sec)', 'Worker Version ID: v1'),
    'production did not deploy',
  )
})

test('builds: a container left on its last version does not deny the deploy', () => {
  assertEquals(
    deployed(failure([
      '--- deploy yak',
      'error: Uncaught (in promise) Error: onnx/wrangler.toml keeps serving its last version: docker push failed three times',
      'Failed: error occurred while running deploy command',
    ])),
    'production deployed all but that; staging did not',
  )
})

test('builds: unread logs are one cause, each failure naming its commit', async () => {
  let env = { CF_ACCOUNT: 'account' } as Env
  let first = event('failed'), second = event('failed')
  second.payload!.buildTriggerMetadata!.commitHash = 'another-commit'
  let reports = await Promise.all(
    [first, second, hooked()].map((e) => diagnosed(env, broke(e)!)),
  )
  assertEquals(
    reports.map((r) => r.cause),
    Array(3).fill('log unread: BUILD_LOG_TOKEN unavailable'),
  )
  assertEquals(
    reports.map((r) => r.error.message.match(/ at (\S+) /)?.[1]),
    ['191f7134', 'another-', 'unknown'],
  )
})

// A push of one commit whose build fails, the kernel's rebuild of it
// (`build-2`) failing too, and the catch-up's build of main (`build-3`)
// failing after: what reaches the tracker, with the logs readable or not.
let reported = async (readable: boolean) => {
  let commit = '0b5802113' + '1'.repeat(31)
  let rows: Bundle[] = []
  let env = {
    CF_ACCOUNT: 'account',
    BUILD_LOG_TOKEN: 'build-token',
    WORKERS_API: 'https://cloudflare.test',
    BUILD_HOOK: 'https://hook.test/main',
    META: receipts(),
    ERRORS: {
      send: (sent: Bundle[]) => {
        rows.push(...sent)
        return Promise.resolve()
      },
    },
  } as Env
  let host = { rows: receipts(), started: still }
  let fetch = globalThis.fetch
  globalThis.fetch = (input) =>
    Promise.resolve(
      String(input).startsWith('https://hook.test')
        ? Response.json({ success: true, result: { build_uuid: 'build-2' } })
        : readable
        ? Response.json({
          success: true,
          result: { lines: [[1, 'error: missing module']] },
        })
        : new Response('', { status: 401 }),
    )
  let push = event('failed')
  push.payload!.buildTriggerMetadata!.commitHash = commit
  let catchup = hooked()
  catchup.payload!.buildUuid = 'build-3'
  try {
    await within(env, {}, async () => {
      for (let body of [push, hooked(), catchup]) {
        await builds({ messages: [{ body, ack() {} }] }, env, host)
      }
    })
    return {
      rows: rows.filter((row) => row.error).map((row) => ({
        error: row.error as {
          fault: string
          commit: string
          tags: { commit: string }
        },
        message: String((row.exception as Comp).value),
      })),
      commit,
    }
  } finally {
    globalThis.fetch = fetch
  }
}

test('builds: unreadable logs keep all the build links in the tracker', async () => {
  let { rows, commit } = await reported(false)
  assertEquals(rows.map(({ error }) => error.commit), [
    commit,
    commit,
    'build-3',
  ])
  assertEquals(rows.map(({ error }) => error.tags.commit), [
    commit,
    commit,
    undefined,
  ])
  rows.forEach(({ error, message }, i) => {
    assertEquals(
      error.fault,
      'build failed:yak:log unread: build logs returned HTTP 401',
    )
    assertStringIncludes(message, 'build logs returned HTTP 401')
    assertStringIncludes(message, `/production/builds/build-${i + 1}`)
  })
})

test('builds: the push, rebuild, and catch-up each carry their diagnostic', async () => {
  let { rows } = await reported(true)
  assertEquals(rows.length, 3)
  rows.forEach(({ error, message }, i) => {
    assertEquals(
      error.fault,
      'build failed:yak:Workers Builds setup: missing module',
    )
    assertStringIncludes(message, 'error: missing module')
    assertStringIncludes(message, `/production/builds/build-${i + 1}`)
  })
})
