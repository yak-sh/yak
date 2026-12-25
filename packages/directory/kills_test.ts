// The directory's kill sweep (kills.ts): each run reads Cloudflare's record of
// the minutes since the last one and reports every kill it finds there, once.
import { equal, test } from '@yaks/testing'
import { memoryDeaths, swept } from './kills.ts'
import type { Env } from './kills.ts'

let wait = () => Promise.resolve()

let at = (time: string) => Date.parse(`2026-09-07T${time}:00Z`)
let iso = (time: string) => new Date(at(time)).toISOString()
let kill = (type: string, status: string) => ({
  dimensions: {
    datetimeMinute: '2026-09-07T04:52:00Z',
    name: 'ada/notes',
    objectId: '70e2ab05',
    scriptVersion: 'v1',
    status,
    type,
  },
  sum: { requests: 2 },
})

let asked: Record<string, unknown>[] = []
let answers = [[
  kill('alarm', 'exceededCpu'),
  kill('hibernation', 'exceededMemory'),
]]
let read: NonNullable<Parameters<typeof swept>[5]> = (
  _env,
  _query,
  variables,
) => {
  asked.push(variables)
  return Promise.resolve({
    data: {
      viewer: {
        accounts: [{
          durableObjectsInvocationsAdaptiveGroups: answers.shift() ?? [],
        }],
      },
    },
  })
}
let env = { CF_ANALYTICS_TOKEN: 'test' } as Env
let reports: unknown[] = []
let report = (e: unknown, tags: unknown, details: unknown) =>
  void reports.push([(e as Error).message, tags, details])

test('each run reports the kills since the last one, and reads on from there', async () => {
  let through: string | null = iso('04:50')
  for (let time of ['05:00', '05:05']) {
    through = await swept(env, through, at(time), report, wait, read)
  }
  equal(through, iso('05:00'))
  equal(asked.map((v) => [v.script, v.since, v.until]), [
    ['yak-store', iso('04:50'), iso('04:55')],
    ['yak-store', iso('04:55'), iso('05:00')],
  ])
  let tags = (request: string) => ({
    request,
    store: 'ada/notes',
    at: '2026-09-07T04:52:00Z',
    count: '2',
  })
  equal(reports, [
    [
      "a Durable Object's alarm was killed: exceededCpu",
      tags('alarm'),
      { commit: 'v1' },
    ],
    [
      "a Durable Object's socket message was killed: exceededMemory",
      tags('hibernation'),
      { commit: 'v1' },
    ],
  ])
})

test('confirmed jobs name their kill and unobserved kills still reach the tracker', async () => {
  let seen: [unknown, unknown, unknown][] = []
  await swept(
    {
      ...env,
      CF_ACCOUNT: 'account',
      CF_ALARM_LOGS_TOKEN: 'test',
    },
    iso('04:50'),
    at('05:00'),
    (error, tags) => {
      let e = error as Error
      seen.push([e.message, e.stack, tags])
    },
    wait,
    () =>
      Promise.resolve({
        data: {
          viewer: {
            accounts: [{
              durableObjectsInvocationsAdaptiveGroups: [
                kill('alarm', 'exceededCpu'),
              ],
            }],
          },
        },
      }),
    () => {
      let confirmed = {
        object: '70e2ab05',
        minute: at('04:52'),
        version: 'v1',
        status: 'exceededCpu',
        jobs: ['effects'],
        trace: 'cf-trace',
      }
      return Promise.resolve([confirmed, { ...confirmed, version: 'v2' }])
    },
    () => Promise.resolve([]),
  )
  equal(seen, [
    ["a Durable Object's alarm (effects) was killed: exceededCpu", undefined, {
      request: 'alarm effects',
      jobs: 'effects',
      trace: 'cf-trace',
      store: 'ada/notes',
      at: '2026-09-07T04:52:00Z',
      count: '1',
    }],
    ["a Durable Object's alarm was killed: exceededCpu", undefined, {
      request: 'alarm',
      store: 'ada/notes',
      at: '2026-09-07T04:52:00Z',
      count: '1',
    }],
  ])
})

// 2026-10-28T17:48Z: Cloudflare answered the sweep's query 500, "Internal
// authentication error: internal server error". Sent again, it answers; one
// it fails through every resend is `Unavailable` (@yaks/effects `patient`), and a
// token it refuses is a failure of ours.
let SAID = JSON.stringify({
  success: false,
  errors: [{
    code: 10500,
    message: 'Internal authentication error: internal server error',
  }],
})
let after = async (first: number, later: number) => {
  let fetch = globalThis.fetch
  globalThis.fetch = () => {
    let status = first
    first = later
    return Promise.resolve(
      status == 200
        ? Response.json({ data: { viewer: { accounts: [{}] } } })
        : new Response(SAID, { status }),
    )
  }
  try {
    let env = { CF_ANALYTICS_TOKEN: 'test' } as Env
    return await swept(env, iso('04:50'), at('05:00'), () => {}, wait)
      .catch((e: Error) => e.name)
  } finally {
    globalThis.fetch = fetch
  }
}

test('a query Cloudflare fails on its own side is sent again, and one it fails throughout is Unavailable', async () => {
  equal(await after(500, 200), iso('04:55'))
  equal(await after(500, 500), 'Unavailable')
  equal(await after(403, 200), 'Error')
})

// What Workers Logs kept of 2026-12-24T06:45Z: three requests logged one
// store's death, which analytics counted as `scriptThrewException`.
let logged = (object: string, trigger: string, seconds: number) => ({
  timestamp: at('04:52') + seconds * 1000,
  $metadata: {
    trigger,
    error: "Durable Object's isolate exceeded its memory limit and was reset.",
  },
  $workers: {
    scriptName: 'yak-store',
    durableObjectId: object,
    scriptVersion: { id: 'v1' },
  },
})
test('an object that ran out of memory is reported once from the logs, alarm or request', async () => {
  let events = [
    logged('vale', 'POST /apply', 1),
    logged('vale', 'POST /apply', 2),
    logged('directory', 'Mon Sep 07 2026 04:52:00 GMT+0000', 3),
  ]
  let query = ''
  let go = (_url: unknown, init?: RequestInit) => {
    query = String(init?.body)
    return Promise.resolve(
      Response.json({ success: true, result: { events: { events } } }),
    )
  }
  let seen: unknown[] = []
  await swept(
    {
      ...env,
      CF_ACCOUNT: 'a',
      CF_ALARM_LOGS_TOKEN: 't',
      WORKER_NAME: 'yak-store',
    } as Env,
    iso('04:50'),
    at('05:00'),
    (_error, tags, details) => {
      seen.push([tags.store, details?.fault, details?.commit, details?.at])
    },
    wait,
    () => Promise.resolve({ data: {} }),
    () => Promise.resolve([]),
    (q) => memoryDeaths(q, go as typeof fetch),
  )
  let words =
    "reset:durable object's isolate exceeded its memory limit and was reset. in yak-store"
  equal(seen, [
    ['vale', `${words} POST /apply`, 'v1', iso('04:52')],
    ['directory', `${words} outside a request`, 'v1', iso('04:52')],
  ])
  equal(query.includes('yak,yak-store,yak-builder'), true)
})

test("the sweep asks about the stores' Worker, whichever Worker runs it", async () => {
  let scripts: unknown[] = []
  for (let WORKER_NAME of ['yak', 'yak-store', 'yak-staging']) {
    await swept(
      { ...env, WORKER_NAME },
      iso('04:50'),
      at('05:00'),
      () => {},
      wait,
      (_env, _query, variables) => {
        scripts.push(variables.script)
        return Promise.resolve({ data: {} })
      },
    )
  }
  equal(scripts, ['yak-store', 'yak-store', 'yak-store-staging'])
})
