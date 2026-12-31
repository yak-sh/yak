// The deploy catch-up through its doors: a head Builds never deployed gets one
// build, reported when its own build passed or the change before it needed one
// too, and a head that is live, holds the same Worker source, is still
// building, is being rebuilt after its build failed or was rolled back past
// gets none. Each deploy a look shows is timed once, and
// slower deploys, or a home page that does not answer, are reported.
import { equal, match, ok, test } from '@yaks/testing'
import { assertRejects } from '@std/assert'
import { ramVault, secretEid } from '@yaks/secrets'
import type { Observation } from '@yaks/outside'
import { system } from '@yaks/fp'
import { type Graph, graph } from '@yaks/graph'
import type { Host } from '@yaks/host'
import { ram } from '@yaks/ram'
import { loadVocab, type VocabDoc } from '@yaks/vocab'
import { kernelDoc, kernelKeywords } from '@yaks/kernel'
import { Interrupted } from '@yaks/tools/errors'
import { BOUND, type Build, firstShown, LATE, SLOW, WINDOW } from './catchup.ts'
import { GitFailure } from './deploys.ts'
import { destinations } from './released.ts'
import { adminDoc } from './vocab.ts'
import {
  box,
  type Doors,
  mainHead,
  OUTAGE,
  pass,
  releases,
  ReleaseSourceMoved,
  service,
} from './service.ts'
import { Unavailable } from '@yaks/cloudflare/api'
import { PENDING } from '@yaks/cloudflare/hook'
import { noted, versionMessage } from '@yaks/cloudflare/wrangler'

test('deploy catch-up reads versions with its vault token, not Wrangler’s sign-in', async () => {
  let vault = ramVault()
  let calls: unknown[] = []
  let noFetch: typeof fetch = () => {
    throw new Error('Unexpected HTTP request')
  }
  let doors = box(
    {},
    new AbortController().signal,
    {
      vault,
      graph: {} as Host['graph'],
      config: {} as Host['config'],
    },
    '/checkout',
    noFetch,
    (_root, args, _stopping, options) => {
      calls.push([args, options?.login])
      return Promise.resolve(JSON.stringify({
        result: { annotations: { 'workers/message': 'deployed main' } },
      }))
    },
  )
  await assertRejects(
    () => doors.said('v1'),
    Error,
    'is not in this box’s vault',
  )
  equal(calls, [])
  vault.seal(secretEid('CLOUDFLARE_ADMIN_TOKEN'), {
    handle: 'fixture',
    value: 'workers-token',
  })
  equal(await doors.said('v1'), 'deployed main')
  equal(calls, [[
    ['versions', 'view', 'v1', '--json'],
    { CLOUDFLARE_API_TOKEN: 'workers-token' },
  ]])
})

// The words the catch-up writes, and the entity they sit on.
let pick = (doc: VocabDoc, ...names: string[]): VocabDoc => ({
  $defs: Object.fromEntries(names.map((name) => [name, doc.$defs![name]])),
})
let vocab = loadVocab([
  pick(kernelDoc, 'entity', 'failed'),
  pick(adminDoc, 'rebuilt', 'deployed', 'release_target'),
], [kernelKeywords])
let MIN = 60_000

// Today's miss: 739f56b25 landed at 12:42:23Z while e56889ea5 was live.
let HEAD = '739f56b25cae820c8541a8b4a1ade2f7a6c7e9be'
let LIVE = 'e56889ea55133713b3034a4096d9e857eab5eefe'
// The Worker source change before it.
let PRIOR = '5569fa814681e17826ac3cae9fef4bef691ec324'
let landed = Date.parse('2026-10-13T12:42:23Z')

let fixture = (
  live: { sha?: string; at?: number; rollback?: boolean } = {},
  same = false,
) => {
  let at = { now: landed }
  let looked = 0
  let started = 0
  let build: Build = {}
  let reports: [Error, Record<string, unknown>][] = []
  let served = () => ({
    sha: LIVE,
    at: Date.parse('2026-10-13T12:39:47Z'),
    rollback: false,
    debuts: [],
    ...live,
  })
  let doors: Doors = {
    main: () => Promise.resolve({ sha: HEAD, at: landed }),
    kernel: () => Promise.resolve(`v-${served().sha}`),
    live: () => {
      looked++
      let now = served()
      return Promise.resolve({ ...now, version: `v-${now.sha}` })
    },
    said: () => Promise.resolve(undefined),
    answers: () => Promise.resolve(undefined),
    same: () => Promise.resolve(same),
    descends: () => Promise.resolve(true),
    build: () => Promise.resolve(build),
    start: () => {
      started++
      return Promise.resolve('build aa194fb5 queued')
    },
    direct: () => Promise.resolve(),
    tree: () => Promise.resolve(undefined),
    release: () => Promise.resolve([]),
    now: () => at.now,
    wait: () => Promise.resolve(),
  }
  // The marks are stamped on the same clock the doors read.
  let g = graph({
    vocab,
    storage: ram(vocab),
    clock: { ...system, now: () => at.now },
  })
  let report = (error: unknown, context?: Record<string, unknown>) => {
    reports.push([error as Error, context ?? {}])
  }
  let look = () => pass(g, doors, report)
  return {
    g,
    doors,
    at,
    look,
    report,
    reports,
    get looked() {
      return looked
    },
    get started() {
      return started
    },
    set build(now: Build) {
      build = now
    },
  }
}

// The service's host: its doors are given, so it signs in to nothing.
let host = (g: Graph, report: Host['report']) =>
  ({ graph: g, report, vault: {}, config: {} }) as unknown as Parameters<
    typeof service
  >[0]

let beforeBound = fixture()
beforeBound.at.now = landed + LATE - MIN
let atBound = fixture()
atBound.at.now = landed + LATE
test('before it is late, a head does not look for a live build', async () => {
  equal((await beforeBound.look()).step, 'wait')
  equal(beforeBound.looked, 0)
})

// fde2d0aa's push on 2026-11-04 reached neither Worker's trigger.
test('a late head no build deployed gets one start, unreported', async () => {
  let f = atBound
  f.build = { prior: PRIOR }
  equal((await f.look()).step, 'rebuild')
  let [row] = await f.g.get([HEAD])
  equal((row.rebuilt as { said: string }).said, 'build aa194fb5 queued')
  equal([f.started, f.reports.length], [1, 0])
})

// What the catch-up reports of a late head whose check run says `build`,
// given what Builds answered when it started the build of the change before.
let after = async (said?: string, build: Build = {}) => {
  let f = fixture()
  f.build = { prior: PRIOR, ...build }
  if (said) await f.g.apply([{ entity: { eid: PRIOR }, rebuilt: { said } }])
  f.at.now = landed + LATE
  await f.look()
  return f.reports.map(([error]) => error.message)
}

test('a head whose build passed, or a second unbuilt change, is reported', async () => {
  equal(await after(), [])
  equal(await after(PENDING), [])
  match(
    (await after('build 87942fdf queued')).join(),
    /^main's head 739f56b2 is not live 3 min .*aa194fb5 queued.*5569fa81/,
  )
  match(
    (await after(undefined, { passed: true })).join(),
    /^main's head 739f56b2 .* though its Workers Build passed/,
  )
})

test('a reported start names the commit, what is live and what Builds said', async () => {
  let f = fixture()
  f.build = { passed: true }
  f.at.now = landed + LATE
  await f.look()
  let [[, context]] = f.reports
  equal(context.commit, HEAD)
  equal(context.tags, {
    worker: 'yak',
    live: LIVE,
    builds: 'build aa194fb5 queued',
  })
})

test('a bound after its start, the catch-up gives up on it once', async () => {
  let f = fixture()
  f.at.now = landed + LATE
  await f.g.apply([{
    entity: { eid: HEAD },
    rebuilt: { said: 'build aa194fb5 queued' },
  }])
  f.at.now += BOUND - MIN
  equal((await f.look()).step, 'wait')
  f.at.now += 2 * MIN
  equal((await f.look()).step, 'fail')
  let [row] = await f.g.get([HEAD])
  ok(row.failed)
  match(f.reports[0][0].message, /still not live .*build aa194fb5 queued/)

  f.at.now += 9 * BOUND
  equal((await f.look()).step, 'done')
  equal([f.started, f.reports.length], [0, 1])
})

test('a pending build answers the start and is not reported', async () => {
  let f = fixture()
  f.doors.start = () => Promise.resolve(PENDING)
  f.at.now = landed + LATE
  equal((await f.look()).step, 'rebuild')
  equal(f.reports.length, 0)
  f.at.now += BOUND - MIN
  equal((await f.look()).step, 'wait')
})

let refusedHook = 'refused 500: Internal server error'

test('a refused hook backs off and an accepted retry gets time to deploy', async () => {
  let f = fixture()
  let start = f.doors.start
  let refused = 0
  f.doors.start = () => ++refused <= 2 ? Promise.resolve(refusedHook) : start()
  f.at.now = landed + LATE
  equal((await f.look()).step, 'rebuild')
  f.at.now += MIN - 1
  equal((await f.look()).step, 'wait')
  f.at.now++
  equal((await f.look()).step, 'rebuild')
  f.at.now += MIN
  equal((await f.look()).step, 'wait')
  f.at.now += MIN
  equal((await f.look()).step, 'rebuild')
  f.at.now += 4 * MIN
  equal((await f.look()).step, 'wait')
  equal([refused, f.started, f.reports.length], [3, 1, 0])
})

test('persistent hook refusals deploy directly and a failed direct deploy stays retryable', async () => {
  let f = fixture()
  let direct: string[] = []
  f.doors.start = () => Promise.resolve(refusedHook)
  f.doors.direct = (sha) => {
    direct.push(sha)
    return direct.length == 1
      ? Promise.reject(new Error('upload failed'))
      : Promise.resolve()
  }
  f.at.now = landed + LATE
  for (let backoff of [0, MIN, 2 * MIN]) {
    f.at.now += backoff
    equal((await f.look()).step, 'rebuild')
  }
  f.at.now += 3 * MIN
  equal((await f.look()).step, 'wait')
  f.at.now += MIN
  f.build = { building: true }
  equal((await f.look()).step, 'wait')
  f.build = {}
  equal((await f.look()).step, 'direct')
  equal(f.reports.map(([, context]) => context.fault), [
    'deploy stuck:yak',
    'deploy direct:yak',
  ])
  f.at.now += 4 * MIN
  equal((await f.look()).step, 'direct')
  equal(direct, [HEAD, HEAD])
  f.doors.live = () =>
    Promise.resolve({
      sha: HEAD,
      version: 'v-head',
      at: f.at.now,
      rollback: false,
      debuts: [],
    })
  f.at.now += 4 * MIN
  equal((await f.look()).step, 'live')
})

test('a hook refusal marked failed by the old catch-up can still deploy', async () => {
  let f = fixture()
  f.at.now = landed + LATE
  await f.g.apply([{
    entity: { eid: HEAD },
    rebuilt: { said: refusedHook },
    failed: { reason: 'the hook refused' },
  }])
  f.at.now += MIN
  equal((await f.look()).step, 'rebuild')
  let [row] = await f.g.get([HEAD])
  equal(row.failed, undefined)
  equal(f.started, 1)
  f.at.now += MIN
  equal((await f.look()).step, 'wait')
})

// 24092573's push build was still queued when the catch-up asked at 15:04Z,
// so the hook deferred to it; Builds timed it out initializing at 15:10:20Z.
test('a pending build that fails gets the start the hook deferred', async () => {
  let f = fixture()
  f.doors.start = () => Promise.resolve(PENDING)
  f.at.now = landed + LATE
  equal((await f.look()).step, 'rebuild')
  f.doors.start = () => {
    f.doors.start = () => Promise.resolve('build aa194fb5 queued')
    return f.doors.start()
  }
  f.build = { broke: landed + LATE + 6 * MIN }
  f.at.now += 6 * MIN + BOUND - MIN
  equal((await f.look()).step, 'wait')
  f.at.now += 2 * MIN
  equal((await f.look()).step, 'rebuild')
  let [row] = await f.g.get([HEAD])
  equal((row.rebuilt as { said: string }).said, 'build aa194fb5 queued')
  equal(f.reports.length, 0)
  f.at.now += BOUND + MIN
  equal((await f.look()).step, 'fail')
})

test('a late head whose build is running waits for it, unreported', async () => {
  let f = fixture()
  f.build = { building: true }
  f.at.now = landed + LATE
  equal((await f.look()).step, 'wait')
  equal([f.started, f.reports.length], [0, 0])
  f.build = {}
  f.at.now += MIN
  equal((await f.look()).step, 'rebuild')
  equal(f.started, 1)
})

// fcabed20's build failed at 12:59:40Z, four minutes after its push; the
// kernel's rebuild went live 77 s later. The kernel files a failed build.
test('a head whose build failed waits a bound for its rebuild, then gets one', async () => {
  let f = fixture()
  await f.g.apply([{ entity: { eid: PRIOR }, rebuilt: { said: 'build 1' } }])
  f.build = { broke: landed + LATE - 5_000, prior: PRIOR }
  f.at.now = landed + LATE
  equal((await f.look()).step, 'wait')
  f.at.now += BOUND - 2 * MIN
  equal((await f.look()).step, 'wait')
  equal([f.started, f.reports.length], [0, 0])
  f.at.now += 2 * MIN
  equal((await f.look()).step, 'rebuild')
  equal([f.started, f.reports.length], [1, 0])
})

test('a live head, the same source or a newer rollback starts nothing', async () => {
  for (
    let [f, want] of [
      [fixture({ sha: HEAD }), 'live'],
      [fixture({}, true), 'live'],
      [fixture({ at: landed + MIN, rollback: true }), 'held'],
    ] as const
  ) {
    f.at.now = landed + LATE
    equal((await f.look()).step, want)
    equal([f.started, f.reports.length], [0, 0])
  }
})

let unmarked = fixture()
unmarked.at.now = landed + LATE
await unmarked.look()
await unmarked.g.apply([{ entity: { eid: HEAD }, rebuilt: null }])
unmarked.at.now += MIN

test('removing the marks asks for another start', async () => {
  let f = unmarked
  equal((await f.look()).step, 'rebuild')
  equal(f.started, 2)
})

// A live head whose look shows a deploy per `took` (seconds from start to live,
// oldest first, an hour apart, the head's last) and whose home page answers
// `home`. Says what the look reported, and how often it asked the home page.
let deploys = (took: number[], home?: string) => {
  let f = fixture({ sha: HEAD })
  let shas = took.map((_, i) => i == took.length - 1 ? HEAD : `${i}`.repeat(40))
  let push = (i: number) => landed - (took.length - 1 - i) * 60 * MIN
  let debuts = took.map((s, i) => ({
    sha: shas[i],
    at: push(i) + s * 1000,
    version: `v${i}`,
  }))
  f.doors.live = () =>
    Promise.resolve({
      sha: HEAD,
      version: 'v-head',
      at: landed,
      rollback: false,
      debuts,
    })
  f.doors.said = (version) => {
    let i = Number(version.slice(1))
    return Promise.resolve(
      versionMessage(`${shas[i]} subject`, new Date(push(i))),
    )
  }
  let asked = 0
  f.doors.answers = () => (asked++, Promise.resolve(home))
  f.at.now = landed + LATE
  let look = async () => {
    await f.look()
    return {
      faults: f.reports.map(([e, c]) => `${c.fault}: ${e.message}`),
      asked,
    }
  }
  return { ...f, look }
}

test('each deploy a look shows is timed once, and the head asks yaks.app once', async () => {
  let f = deploys([90, 60])
  equal(await f.look(), { faults: [], asked: 1 })
  equal(await f.look(), { faults: [], asked: 1 })
  let [row] = await f.g.get([HEAD], ['deployed'])
  equal(row.deployed, {
    began: '2026-10-13T12:42:23.000Z',
    live: '2026-10-13T12:43:23.000Z',
  })
})

test('a deploy keeps when its assets and bundles were ready', async () => {
  let f = deploys([60])
  let said = f.doors.said
  f.doors.said = async (version) =>
    noted(
      (await said(version))!,
      'prepared:2026-10-13T12:42:43.000Z',
      'bundled:2026-10-13T12:43:03.000Z',
      'inputs:x',
    )
  await f.look()
  let [row] = await f.g.get([HEAD], ['deployed'])
  equal(row.deployed, {
    began: '2026-10-13T12:42:23.000Z',
    prepared: '2026-10-13T12:42:43.000Z',
    bundled: '2026-10-13T12:43:03.000Z',
    live: '2026-10-13T12:43:23.000Z',
  })
})

test('a deploy of the version another commit made is not timed', async () => {
  let f = deploys([60, 60])
  let live = f.doors.live
  f.doors.live = async () => {
    let shown = await live()
    let debuts = shown.debuts.map((d) => ({ ...d, version: 'v0' }))
    return { ...shown, debuts }
  }
  equal(await f.look(), { faults: [], asked: 1 })
  let timed = await f.g.get(['0'.repeat(40), HEAD], ['deployed'])
  equal(timed.filter((row) => row.deployed).map((row) => row.entity.eid), [
    '0'.repeat(40),
  ])
})

test('a deploy is timed while main moves too fast for its head to be late', async () => {
  let f = deploys([90, 60])
  f.doors.main = () => Promise.resolve({ sha: 'f'.repeat(40), at: landed })
  f.at.now = landed
  let asked = 0
  f.doors.answers = () => (asked++, Promise.resolve(undefined))
  await service(host(f.g, f.report), {}, undefined, f.doors)
  let [row] = await f.g.get([HEAD], ['deployed'])
  equal(row.deployed, {
    began: '2026-10-13T12:42:23.000Z',
    live: '2026-10-13T12:43:23.000Z',
  })
  equal([asked, f.reports], [1, []])
})

test('deploys that got slower are a bug of their own', async () => {
  let half = WINDOW / 2, slower = 3 * SLOW / 1000
  let f = deploys([...Array(half).fill(60), ...Array(half).fill(slower)])
  match(
    (await f.look()).faults.join('\n'),
    /^deploy slow:yak: main's deploys got slower: .* Newest first: 739f56b2 /,
  )
})

test('a home page that does not answer once the head is live is a bug of its own', async () => {
  let f = deploys([60], 'HTTP 503')
  equal((await f.look()).faults, [
    "deploy down:yak: yaks.app's home page did not answer 200 once 739f56b2 went live: HTTP 503",
  ])
})

test('the service reads a settled head no more, and a failing look once', async () => {
  let f = fixture({ sha: HEAD })
  f.at.now = landed + LATE
  let passes = 0
  let stop = new AbortController()
  let reports: unknown[] = []
  let broken = false
  let main = f.doors.main
  f.doors.main = () => {
    if (++passes == 6) stop.abort()
    if (broken) return Promise.reject(new Error('origin has no main'))
    if (passes == 3) broken = true
    return main()
  }
  await service(
    host(f.g, (error) => void reports.push(error)),
    { every: 0 },
    stop.signal,
    f.doors,
  )
  // One read learns what is live for the apps, one for the late head.
  equal(f.looked, 2)
  equal(reports.length, 1)
  match(String(reports[0]), /origin has no main/)
})

let failedRemote = (why: string) =>
  new GitFailure('ls-remote', {
    ok: false,
    code: 128,
    out: '',
    err: `fatal: unable to access 'https://github.com/yak-sh/yak.git/': ${why}`,
  })

let connection = failedRemote(
  'Failed to connect to github.com port 443 after 2169 ms: Could not connect to server',
)
let dns = failedRemote('Could not resolve host: github.com')
let auth = failedRemote('The requested URL returned error: 403')
// What the box's git wrapper says of a connection that never opened.
let stalls = [
  'in the TLS handshake',
  'waiting for the proxy to open a tunnel',
  'connecting to 10.255.255.1:443',
].map((stage) =>
  new GitFailure('ls-remote', {
    ok: false,
    code: 128,
    out: '',
    err: `git: gave up after 10 s, stalled ${stage}\n` +
      'error: git-remote-https died of signal 15\n',
  })
)

// The deploy watch's looks, a minute apart, each failing as `looks` says or
// answering: the look each report came after, its message, and its duty.
let remoteLooks = async (looks: (Error | undefined)[]) => {
  let f = fixture()
  let stop = new AbortController()
  let next = 0
  let reports: [number, string, unknown][] = []
  let observed: Observation[] = []
  f.doors.main = mainHead(
    (args) => {
      if (args[0] == 'remote') {
        return Promise.resolve('ssh://git@github.com/yak-sh/yak.git')
      }
      let error = looks[next++]
      return error
        ? Promise.reject(error)
        : Promise.resolve(`${HEAD}\trefs/heads/main`)
    },
    () => Promise.resolve(),
    undefined,
    { observe: (event) => void observed.push(event) },
  )
  f.doors.wait = (ms) => {
    if (next == looks.length) stop.abort()
    f.at.now += ms
    return Promise.resolve()
  }
  let warn = console.warn
  console.warn = () => {}
  try {
    await service(
      host(f.g, (error, context) =>
        void reports.push([
          next,
          (error as Error).message,
          context?.tags?.duty,
        ])),
      { every: MIN },
      stop.signal,
      f.doors,
    )
  } finally {
    console.warn = warn
  }
  return { reports, observed }
}

test('the deploy watch waits for DNS before asking Git for main', async () => {
  let f = fixture()
  let stop = new AbortController()
  let events: string[] = []
  let observed: Observation[] = []
  let looks = 0
  f.doors.main = mainHead(
    (args) => {
      events.push(args.join(' '))
      return Promise.resolve(
        args[0] == 'remote'
          ? 'https://git.example.com/yak.git'
          : `${HEAD}\trefs/heads/main`,
      )
    },
    () => Promise.resolve(),
    (host) => {
      events.push(`resolve ${host}`)
      return looks == 0
        ? Promise.reject(Object.assign(Error('DNS unavailable'), {
          code: 'EAI_AGAIN',
        }))
        : Promise.resolve()
    },
    { observe: (event) => void observed.push(event) },
  )
  f.doors.wait = () => {
    if (++looks == 3) stop.abort()
    return Promise.resolve()
  }
  await service(host(f.g, f.report), {}, stop.signal, f.doors)
  equal(events, [
    'remote get-url origin',
    'resolve git.example.com',
    'remote get-url origin',
    'resolve git.example.com',
    'ls-remote origin refs/heads/main',
    'ls-remote origin refs/heads/main',
  ])
  equal(f.reports, [])
  equal(observed.map((event) => [event.operation, event.kind]), [
    ['head', 'attempt-failed'],
    ['head', 'answered'],
    ['head', 'answered'],
  ])
})

test('the deploy watch counts each failed origin look and lets the tracker decide when to report', async () => {
  let { reports, observed } = await remoteLooks([connection, dns, undefined])
  equal(reports, [])
  equal(
    observed.map((event) => [event.operation, event.kind, event.reportAfter]),
    [
      ['head', 'attempt-failed', OUTAGE],
      ['head', 'attempt-failed', OUTAGE],
      ['head', 'answered', OUTAGE],
    ],
  )
})

test('a stalled connection to origin is counted as an outage, not reported', async () => {
  let { reports, observed } = await remoteLooks([...stalls, undefined])
  equal(reports, [])
  equal(observed.map((event) => event.kind), [
    ...stalls.map(() => 'attempt-failed'),
    'answered',
  ])
})

test('a Git refusal still reports on its first tick', async () => {
  equal((await remoteLooks([connection, auth, auth])).reports, [
    [2, auth.message, 'deploy catch-up'],
  ])
})

// The usage watch's looks, five minutes apart, each failing as `fails` says
// (`down`: Cloudflare's own failure through every resend) until the last,
// which answers: what it reported.
let watched = async (fails: ('down' | 'refused')[]) => {
  let f = fixture({ sha: HEAD })
  let stop = new AbortController()
  let reports: string[] = []
  let looks = 0
  let usage = () => {
    // Each look after the first comes five minutes after the one before.
    if (looks) f.at.now += 5 * MIN
    let fail = fails[looks++]
    if (!fail) stop.abort()
    return fail == 'down'
      ? Promise.reject(new Unavailable('analytics: HTTP 500'))
      : fail
      ? Promise.reject(new Error('analytics: HTTP 403'))
      : Promise.resolve(undefined)
  }
  let warn = console.warn
  console.warn = () => {}
  try {
    await service(
      host(f.g, (error, context) => {
        let { message, cause } = error as Error
        if (context?.tags?.duty == 'usage watch') {
          reports.push(cause ? `${message} (${cause})` : message)
        }
      }),
      { every: 0, account: 'a', analytics: 't' },
      stop.signal,
      f.doors,
      { hour: usage },
    )
  } finally {
    console.warn = warn
  }
  return reports
}

test("the usage watch says Cloudflare's analytics is down once it has stayed down, and a refusal at once", async () => {
  equal(await watched(['down']), [])
  equal(await watched(['down', 'down', 'down']), [
    "Cloudflare's analytics has not answered since " +
    `${new Date(landed).toISOString()} ` +
    '(Unavailable: analytics: HTTP 500)',
  ])
  equal(await watched(['refused', 'refused']), ['analytics: HTTP 403'])
})

test('the usage watch reports a requestless storage burst before the hour closes', async () => {
  let f = fixture({ sha: HEAD })
  let stop = new AbortController()
  let until = Date.parse('2026-11-28T17:14:00Z')
  f.at.now = until - MIN
  f.doors.wait = (ms, signal) => {
    if (ms == MIN) {
      f.at.now += MIN
      return Promise.resolve()
    }
    return new Promise((resolve) =>
      signal.addEventListener('abort', () => resolve(), { once: true })
    )
  }
  let reports: [string | undefined, string | undefined, number][] = []
  await service(
    host(f.g, (_error, context) => {
      reports.push([context?.fault, context?.windowStart, f.at.now])
    }),
    { every: 5 * MIN },
    stop.signal,
    f.doors,
    {
      hour: () => Promise.resolve(undefined),
      burst: (since) => {
        let crossing = f.at.now == until
        if (crossing) stop.abort()
        equal(since, f.at.now - 7 * MIN)
        return Promise.resolve({
          viewer: {
            accounts: [{
              stored: [{
                dimensions: { namespaceId: 'ns', objectId: 'proof' },
                sum: {
                  rowsRead: 42.4e6,
                  rowsWritten: 270_673,
                },
              }],
            }],
          },
        })
      },
      activity: (_id, since) =>
        Promise.resolve({
          viewer: {
            accounts: [{
              stored: Array.from({ length: 5 }, (_, i) => ({
                dimensions: {
                  datetimeMinute: new Date(since + i * MIN).toISOString(),
                },
                sum: { rowsWritten: 54_000 },
              })),
              entries: f.at.now == until
                ? []
                : Array.from({ length: 5 }, (_, i) => ({
                  dimensions: {
                    datetimeMinute: new Date(since + i * MIN).toISOString(),
                    type: 'http',
                  },
                  sum: { requests: 20 },
                })),
            }],
          },
        }),
    },
  )
  equal(reports, [[
    'usage jump|object ns proof|rowsWritten',
    '2026-11-28T17:07:00.000Z',
    until,
  ]])
})

test('a look cut off by shutdown is not reported', async () => {
  let f = fixture({ sha: HEAD })
  let stop = new AbortController()
  let reports: unknown[] = []
  let main = f.doors.main
  let passes = 0
  // The child's signal can reach it before the host's own abort does.
  f.doors.main = () => {
    if (++passes == 1) {
      return Promise.reject(new Interrupted('cut off', 'signal'))
    }
    stop.abort()
    return main()
  }
  await service(
    host(f.g, (error) => void reports.push(error)),
    { every: 0 },
    stop.signal,
    f.doors,
  )
  equal([passes, reports.length], [2, 0])
})

test("a head's clock starts when it is first shown and holds until the head moves", () => {
  let t = 0
  let shown = firstShown(() => t)
  equal(shown('a'), { sha: 'a', at: 0 })
  t = 60_000
  equal(shown('a'), { sha: 'a', at: 0 })
  equal(shown('b'), { sha: 'b', at: 60_000 })
})

test('each destination releases changed source and retries a failed release independently', async () => {
  let trees: Record<string, string> = { a: 't1', b: 't1', c: 't2', d: 't3' }
  let targets = ['first', 'second'].map((space) => ({
    dir: 'apps/demo',
    app: 'demo',
    space,
  }))
  let pushed: string[] = []
  let fails = 0
  let reports: string[] = []
  let release = releases(
    {
      release: async (to, newest, previous) => {
        let { sha } = (await newest())!
        if (sha == 'd' && to.space == 'first' && fails++ < 2) {
          return Promise.reject(new Error('503'))
        }
        pushed.push(`${sha}:${to.space}:${previous ?? 'initial'}`)
        return Promise.resolve([])
      },
    },
    (error, context) => void reports.push(`${context?.fault}: ${error}`),
    () => Promise.resolve(targets.map((to) => ({ ...to }))),
  )
  let log = console.log
  console.log = () => {}
  try {
    let read = (sha: string) => Promise.resolve({ sha, tree: trees[sha] })
    for (let sha of ['a', 'a', 'b', 'c', 'd', 'd', 'd', 'd']) {
      await release(sha, read, () => read(sha))
    }
  } finally {
    console.log = log
  }
  equal(pushed, [
    'a:first:initial',
    'a:second:initial',
    'c:first:a',
    'c:second:a',
    'd:second:c',
    'd:first:c',
  ])
  equal(reports, ['release:first/demo: Error: 503'])
})

let routed = fixture()
await routed.g.apply(['oakhill', 'fairview'].map((space) => ({
  entity: { eid: `$${space}` },
  release_target: { dir: 'apps/notes', space },
})))
test('an app that names no space is released to each space the graph names', async () => {
  let sources = [
    { dir: 'apps/home', app: 'home', space: 'yak' },
    { dir: 'apps/notes', app: 'notes' },
    { dir: 'apps/unplaced', app: 'unplaced' },
  ]
  equal(
    (await destinations(routed.g, sources))
      .map((r) => `${r.space}/${r.app}`).sort(),
    ['fairview/notes', 'oakhill/notes', 'yak/home'],
  )
})

test('a carry superseded by Git waits for a newer release source', async () => {
  let attempted: string[] = []
  let reported: unknown[] = []
  let release = releases(
    {
      release: async ({ app }, newest) => {
        let { sha } = (await newest())!
        attempted.push(`${sha}:${app}`)
        return sha == 'stale' && app == 'vale'
          ? Promise.reject(
            new ReleaseSourceMoved('apps/vale/package-lock.json'),
          )
          : Promise.resolve([])
      },
    },
    (error) => void reported.push(error),
    () =>
      Promise.resolve([
        { space: 'try', app: 'vale', dir: 'apps/vale' },
        { space: 'try', app: 'recipes', dir: 'apps/recipes' },
      ]),
  )
  let read = (sha: string) => Promise.resolve({ sha, tree: sha })
  for (let sha of ['stale', 'stale', 'new', 'new']) {
    await release(sha, read, () => read(sha))
  }
  equal(attempted, [
    'stale:vale',
    'stale:recipes',
    'stale:vale',
    'new:vale',
    'new:recipes',
  ])
  equal(reported, [])
})

// T-4251: Voiced Video's page imported `morph` from a client the Worker did
// not serve yet, released while its build ran.
test('an app is released once the Worker its page imports from is live, and at once from a head that changes no Worker source', async () => {
  let NEXT = 'next', WORKER = 'worker'
  let heads = [HEAD, HEAD, NEXT, WORKER]
  let f = fixture({ sha: HEAD })
  let stop = new AbortController()
  let pushed: string[] = []
  f.doors.main = () => Promise.resolve({ sha: heads[0], at: landed })
  f.doors.same = (_a, b) => Promise.resolve(b != WORKER)
  f.doors.tree = (sha, to) =>
    Promise.resolve(
      ['yak-sh', 'recipes', 'home'].includes(to.app)
        ? `${sha} ${to.dir}`
        : undefined,
    )
  f.doors.release = async (to, newest) => {
    let { sha } = (await newest())!
    pushed.push(`${sha}:${to.space}/${to.app}`)
    return Promise.resolve([])
  }
  f.doors.wait = () => {
    f.at.now += LATE
    heads.shift()
    if (!heads.length) stop.abort()
    return Promise.resolve()
  }
  await service(host(f.g, f.report), {}, stop.signal, f.doors)
  let apps = (sha: string) =>
    ['yak/home', 'jeff/yak-sh', 'try/recipes'].map((a) => `${sha}:${a}`)
  equal(pushed, [...apps(HEAD), ...apps(NEXT)])
})

// T-6601: main moved every minute, each head a Worker source change, so no
// head grew LATE. The watch still learns what is live, but never publishes
// an older tree to catch an app up to that Worker.
test('an app waits for its newest tree rather than releasing each older serving tree', async () => {
  let f = fixture()
  let stop = new AbortController()
  let pushed: string[] = []
  // A look a minute: main's head and what yak serves at that look.
  let looks = [['a', 'old'], ['b', 'old'], ['c', 'a'], ['d', 'a'], ['e', 'c']]
  let [tip, serves] = looks.shift()!
  let wrangled = 0
  f.doors.main = () => Promise.resolve({ sha: tip, at: f.at.now })
  f.doors.kernel = () => Promise.resolve(`v-${serves}`)
  f.doors.live = () => {
    wrangled++
    return Promise.resolve({
      sha: serves,
      version: `v-${serves}`,
      at: f.at.now,
      rollback: false,
      debuts: [],
    })
  }
  f.doors.same = (a, b) => Promise.resolve(a == b)
  f.doors.tree = (sha, to) =>
    Promise.resolve(to.app == 'yak-sh' ? `${sha} ${to.dir}` : undefined)
  f.doors.release = async (to, newest) => {
    let { sha } = (await newest())!
    pushed.push(`${sha}:${to.space}/${to.app}`)
    return Promise.resolve([])
  }
  f.doors.wait = () => {
    f.at.now += MIN
    let next = looks.shift()
    if (next) [tip, serves] = next
    else stop.abort()
    return Promise.resolve()
  }
  await service(host(f.g, f.report), {}, stop.signal, f.doors)
  equal(pushed, [])
  // Wrangler is asked only when the version yaks.app answers with changes.
  equal(wrangled, 3)
  equal(f.reports, [])
})

test('a rollback or an older deploy never moves the release source back', async () => {
  let f = fixture()
  let stop = new AbortController()
  let pushed: string[] = []
  let looks: [string, boolean][] = [['new', false], ['old', true], [
    'older',
    false,
  ]]
  let [serves, rollback] = looks.shift()!
  f.doors.main = () => Promise.resolve({ sha: 'tip', at: f.at.now })
  f.doors.kernel = () => Promise.resolve(`v-${serves}`)
  f.doors.live = () =>
    Promise.resolve({
      sha: serves,
      version: `v-${serves}`,
      at: f.at.now,
      rollback,
      debuts: [],
    })
  f.doors.same = (a, b) => Promise.resolve(a == b)
  f.doors.descends = (a, b) => Promise.resolve(a == b || a == 'older')
  f.doors.tree = (sha, to) =>
    Promise.resolve(to.app == 'yak-sh' ? sha == 'tip' ? 'new' : sha : undefined)
  f.doors.release = async (to, newest) => {
    let { sha } = (await newest())!
    pushed.push(`${sha}:${to.app}`)
    return Promise.resolve([])
  }
  f.doors.wait = () => {
    f.at.now += MIN
    let next = looks.shift()
    if (next) [serves, rollback] = next
    else stop.abort()
    return Promise.resolve()
  }
  await service(host(f.g, f.report), {}, stop.signal, f.doors)
  equal(pushed, ['tip:yak-sh'])
})
