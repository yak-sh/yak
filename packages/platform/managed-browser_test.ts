import { clock, equal, test, throws } from '@yaks/testing'
import type { Driver } from '@yaks/browser'
import { managedBrowser, managedBrowserDollars } from './managed-browser.ts'
import { pilotSite } from './managed-browser-pilot.ts'
import type { Lease, Usage } from './managed-browser-wire.ts'

let fixture = (savedFor?: number) => {
  let time = clock()
  let runs = new Map<string, unknown>()
  let spent: Usage[] = []
  let releases: string[] = []
  let forgotten: string[] = []
  let alarms: number[] = []
  let lease: Lease = {
    id: 'run',
    connection: 'connection',
    revision: 'revision',
    call: 'call',
    person: 'person',
    space: 'space',
    agent: 'agent',
    conversation: 'conversation',
    until: time.now() + 70_000,
  }
  let driver: Driver = {
    act: () =>
      Promise.resolve({ text: 'Ready', targets: [], tabs: [], dialog: false }),
    signIn: () => Promise.resolve(savedFor == null ? 'challenge' : 'signed-in'),
    restore: () => Promise.resolve(false),
    clean: () => Promise.resolve(savedFor == null ? undefined : []),
    input: () => Promise.resolve(),
    watch: () => {
      throw new Error('unexpected watch')
    },
    close: () => Promise.resolve(),
  }
  let fresh = () =>
    managedBrowser({
      time,
      hold: () => {},
      storage: {
        get: <T>(k: string) => Promise.resolve(runs.get(k) as T | undefined),
        put: (k, v) => {
          runs.set(k, structuredClone(v))
          return Promise.resolve()
        },
        delete: (k) => Promise.resolve(runs.delete(k)),
        setAlarm: (at) => {
          alarms.push(at)
          return Promise.resolve()
        },
        deleteAlarm: () => Promise.resolve(),
      },
      allows: () => Promise.resolve(true),
      credential: () => Promise.resolve(undefined),
      remembered: () => Promise.resolve(undefined),
      remember: () =>
        Promise.resolve(savedFor == null ? undefined : time.now() + savedFor),
      forget: (revision) => {
        forgotten.push(revision)
        return Promise.resolve()
      },
      reserve: () => Promise.resolve(),
      settle: (_, usage) => {
        spent.push(usage)
        return Promise.resolve()
      },
      open: async (_, __, opened) => {
        await opened('provider', time.now())
        return driver
      },
      release: (id) => {
        releases.push(id)
        return Promise.resolve()
      },
      viewer: () => {
        throw new Error('unexpected viewer')
      },
      report: (_, stage) => {
        throw new Error(stage)
      },
    })
  let run = fresh()
  let start = () => run.start(lease, pilotSite('test.example'), false)
  return { time, spent, releases, forgotten, alarms, lease, run, fresh, start }
}

test('browser access binds account, space, agent and conversation and charges once', async () => {
  let { run, lease, start, time, spent, releases } = fixture()
  await start()
  equal(
    (await run.watch({ ...lease, person: 'another member' }, lease.id)).status,
    404,
  )
  await throws(
    () =>
      run.act({ ...lease, conversation: 'another conversation' }, lease.id, {
        kind: 'observe',
      }),
    'unavailable',
  )
  await time.advance(15_000)
  equal((await run.act(lease, lease.id, { kind: 'observe' })).text, 'Ready')
  await run.act(lease, lease.id, { kind: 'close' })
  await run.alarm()
  await throws(
    () => run.act(lease, lease.id, { kind: 'status' }),
    'Browser closed.',
  )
  await throws(
    () =>
      run.act({ ...lease, conversation: 'another conversation' }, lease.id, {
        kind: 'status',
      }),
    'Run unavailable.',
  )
  equal(releases, ['provider'])
  equal(spent, [{
    browserMs: 15_000,
    relayMs: 15_000,
    requests: 3,
    received: 0,
    frames: 0,
    bytes: 0,
    dollars: managedBrowserDollars(15_000, 15_000, 3),
    outcome: 'closed',
  }])
})

test('the alarm closes and reconciles a browser after its object restarted', async () => {
  let { fresh, start, lease, time, releases, spent, alarms } = fixture()
  await start()
  equal(alarms, [lease.until])
  await time.advance(70_000)
  await fresh().alarm()
  await throws(
    () => fresh().act(lease, lease.id, { kind: 'status' }),
    'Browser expired.',
  )
  equal(releases, ['provider'])
  equal(spent.map((line) => [line.outcome, line.browserMs]), [[
    'expired',
    70_000,
  ]])
})

test('browser actions explain when verification requires a handoff', async () => {
  let { start, run, lease } = fixture()
  await start()
  equal(await run.act(lease, lease.id, { kind: 'signIn' }), {
    mode: 'challenge',
  })
  await throws(
    () => run.act(lease, lease.id, { kind: 'observe' }),
    'Ask the person to take over in the Operator',
  )
  equal(await run.act(lease, lease.id, { kind: 'status' }), {
    mode: 'challenge',
  })
})

test('twenty received viewer messages cost one relay request', () => {
  equal(managedBrowserDollars(0, 0, 1, 40), managedBrowserDollars(0, 0, 3))
})

test('the alarm drops expired sign-in after its browser has already closed', async () => {
  let { lease, time, start, run, fresh, alarms, forgotten } = fixture(60_000)
  await start()
  await run.act(lease, lease.id, { kind: 'signIn' })
  await run.act(lease, lease.id, { kind: 'close' })
  equal(alarms.at(-1), 60_000)
  await time.advance(60_000)
  await fresh().alarm()
  equal(forgotten, [lease.revision])
})
