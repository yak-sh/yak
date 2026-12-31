import { clock, equal, test, throws } from '@yaks/testing'
import { BrowserActionError, type Driver } from '@yaks/browser'
import {
  BROWSER_IDLE,
  BROWSER_INCREMENT,
  managedBrowser,
  managedBrowserDollars,
} from './managed.ts'
import { pilotSite } from './managed-pilot.ts'
import { extensionSite } from './managed-sites.ts'
import { command, type Lease, type Usage } from './managed-wire.ts'

let fixture = (
  savedFor?: number,
  funds = Infinity,
  challenge = false,
  faults: {
    interrupted?: (error: unknown) => boolean
    release?: (id: string) => Promise<void>
    report?: (stage: string) => void
  } = {},
) => {
  let time = clock()
  let runs = new Map<string, unknown>()
  let spent: Usage[] = []
  let releases: string[] = []
  let forgotten: string[] = []
  let alarms: number[] = []
  let reserved = new Set<number>()
  let billed = new Map<number, number>()
  let reservations: number[] = []
  let opens = 0
  let event = new EventTarget()
  let held: Promise<unknown> = Promise.resolve()
  let emit = async (kind: string) => {
    event.dispatchEvent(
      kind == 'leave'
        ? new Event('close')
        : new MessageEvent('message', { data: JSON.stringify({ kind }) }),
    )
    await held
  }
  let statuses: string[] = []
  let tries: [boolean, string?][] = []
  let lease: Lease = {
    id: 'run',
    connection: 'connection',
    revision: 'revision',
    call: 'call',
    person: 'person',
    space: 'space',
    agent: 'agent',
    conversation: 'conversation',
  }
  let driver: Driver = {
    act: () =>
      Promise.resolve({ text: 'Ready', targets: [], tabs: [], dialog: false }),
    signIn: () => Promise.resolve(challenge ? 'challenge' : 'signed-in'),
    restore: () => Promise.resolve(false),
    verify: () => Promise.resolve('signed-in' as const),
    clean: () => Promise.resolve({ cookies: [] }),
    input: () => Promise.resolve(),
    watch: () => Promise.resolve(() => Promise.resolve()),
    close: () => Promise.resolve(),
  }
  let fresh = () =>
    managedBrowser({
      time,
      hold: (work) => {
        held = work
      },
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
      tried: (_, took, reason) => {
        tries.push([took, reason])
        return Promise.resolve()
      },
      remembered: () => Promise.resolve(undefined),
      remember: () =>
        Promise.resolve(savedFor == null ? undefined : time.now() + savedFor),
      forget: (revision) => {
        forgotten.push(revision)
        return Promise.resolve()
      },
      reserve: (_, number) => {
        if (number >= funds) {
          throw new BrowserActionError(
            'Browser budget reached. Add more in Billing.',
          )
        }
        reservations.push(number)
        reserved.add(number)
        return Promise.resolve()
      },
      settle: (_, number, dollars) => {
        if (number == null || !reserved.has(number)) {
          return Promise.resolve(false)
        }
        if (billed.has(number)) equal(billed.get(number), dollars)
        billed.set(number, dollars)
        return Promise.resolve(true)
      },
      finish: (_, usage) => {
        spent.push(usage)
        return Promise.resolve()
      },
      checkpoint: () => Promise.resolve(undefined),
      saveCheckpoint: () => Promise.resolve(),
      open: async (_, { opened }) => {
        await opened?.('provider-' + ++opens, time.now())
        return driver
      },
      release: (id) => {
        releases.push(id)
        return faults.release?.(id) ?? Promise.resolve()
      },
      viewer: () => ({
        socket: {
          readyState: 1,
          addEventListener: (type, listener) =>
            event.addEventListener(type, listener),
          send: (frame) => {
            if (typeof frame == 'string') {
              let { status } = JSON.parse(frame)
              if (status) statuses.push(status.mode)
            }
          },
        },
        answer: new Response(null, { status: 200 }),
      }),
      interrupted: faults.interrupted,
      report: (_, stage) => {
        if (faults.report) return faults.report(stage)
        throw new Error(stage)
      },
    })
  let run = fresh()
  let start = () => run.start(lease, pilotSite('test.example'), false)
  return {
    time,
    spent,
    releases,
    forgotten,
    alarms,
    lease,
    run,
    fresh,
    start,
    billed,
    emit,
    statuses,
    tries,
    driver,
    reservations,
  }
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
  equal(releases, ['provider-1'])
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

test('a busy browser names its run to the conversation holding it alone', async () => {
  let { run, lease, start } = fixture()
  await start()
  let again = (conversation: string) =>
    run.start(
      { ...lease, id: 'next', conversation },
      pilotSite('test.example'),
      false,
    )
  await throws(() => again(lease.conversation), `Your run ${lease.id} `)
  await throws(
    () => again('another conversation'),
    'It already has an active browser.',
  )
})

test('a run on a site with nothing to sign in to opens ready for the agent', async () => {
  let { run, lease } = fixture(undefined, Infinity, true)
  equal(await run.start(lease, extensionSite('test.example'), false), {
    mode: 'agent',
    restored: false,
  })
})

test('a resent start completes the same run after the object was reset during sign-in', async () => {
  let reset = new Error('Durable Object reset because its code was updated.')
  let { driver, fresh, lease, releases, reservations, start } = fixture(
    undefined,
    Infinity,
    false,
    { interrupted: (error) => error === reset },
  )
  let signIns = 0
  driver.signIn = () =>
    ++signIns == 1 ? Promise.reject(reset) : Promise.resolve('signed-in')
  await throws(start, reset.message)
  let after = fresh()
  let resend = () => after.start(lease, pilotSite('test.example'), false)
  equal(await resend(), { mode: 'agent', restored: false })
  equal(await resend(), { mode: 'agent', restored: false })
  equal(signIns, 2)
  equal(reservations, [0])
  equal(releases, ['provider-1'])
})

test('a run closes with its usage even when its provider cleanup needs another alarm', async () => {
  let reports: string[] = []
  let attempts = 0
  let { fresh, lease, run, spent, start, time, alarms } = fixture(
    undefined,
    Infinity,
    false,
    {
      release: () =>
        ++attempts == 1
          ? Promise.reject(new Error('provider unavailable'))
          : Promise.resolve(),
      report: (stage) => reports.push(stage),
    },
  )
  await start()
  await time.advance(1000)
  let closed = await run.act(lease, lease.id, { kind: 'close' })
  equal(closed.mode, 'closed')
  equal(spent.length, 0)
  equal(alarms.at(-1), 31_000)
  equal(reports, ['reconciling a closed managed browser'])
  let after = fresh()
  await time.advance(30_000)
  await after.alarm()
  equal(await after.act(lease, lease.id, { kind: 'close' }), closed)
  equal(spent, [closed.usage])
  equal(attempts, 2)
})

test('after its object restarts an active run retains the same reference', async () => {
  let { fresh, start, lease, time, releases, spent, alarms } = fixture()
  await start()
  equal(alarms, [BROWSER_INCREMENT])
  await time.advance(BROWSER_INCREMENT)
  let restored = fresh()
  await restored.alarm()
  equal(
    (await restored.act(lease, lease.id, { kind: 'observe' })).text,
    'Ready',
  )
  await restored.act(lease, lease.id, { kind: 'close' })
  equal(releases, ['provider-1', 'provider-2'])
  equal(spent.map((line) => [line.outcome, line.browserMs]), [[
    'closed',
    BROWSER_INCREMENT,
  ]])
})

test('agent activity keeps a run open across hours and an unwatched run closes when idle', async () => {
  let { start, run, lease, time, billed, spent } = fixture()
  await start()
  for (let i = 0; i < 121; i++) {
    await time.advance(BROWSER_INCREMENT)
    equal((await run.act(lease, lease.id, { kind: 'observe' })).text, 'Ready')
  }
  equal(billed.size, 121)
  await time.advance(BROWSER_IDLE)
  await run.alarm()
  await throws(
    () => run.act(lease, lease.id, { kind: 'status' }),
    'without agent activity or a viewer',
  )
  equal(spent[0].outcome, 'idle')
  equal(
    [...billed.values()].reduce((total, cost) => total + cost, 0),
    spent[0].dollars,
  )
})

test('watching and takeover both keep the browser open, and leaving starts a new idle period', async () => {
  let { start, run, lease, time, emit, statuses } = fixture()
  await start()
  equal((await run.watch(lease, lease.id)).status, 200)
  await time.advance(BROWSER_IDLE)
  await run.alarm()
  await emit('take')
  await time.advance(BROWSER_IDLE)
  await run.alarm()
  equal(statuses, ['agent', 'person'])
  await emit('back')
  await emit('leave')
  await time.advance(BROWSER_IDLE - 1)
  await run.alarm()
  equal(statuses, ['agent', 'person', 'agent'])
  await time.advance(1)
  await run.alarm()
  await throws(
    () => run.act(lease, lease.id, { kind: 'status' }),
    'without agent activity or a viewer',
  )
})

test('running out of budget closes the run and preserves the budget refusal', async () => {
  let { start, run, lease, time, releases, billed, spent } = fixture(
    undefined,
    1,
  )
  await start()
  equal(billed.size, 0)
  await time.advance(BROWSER_INCREMENT)
  await run.alarm()
  await throws(
    () => run.act(lease, lease.id, { kind: 'status' }),
    'Add more in Billing',
  )
  equal(releases, ['provider-1'])
  equal(spent[0].outcome, 'budget')
  equal(spent[0].dollars, billed.get(0))
})

test('browser actions explain when verification requires a handoff', async () => {
  let { start, run, lease } = fixture(undefined, Infinity, true)
  equal(await start(), {
    mode: 'challenge',
    restored: false,
  })
  await throws(
    () => run.act(lease, lease.id, { kind: 'observe' }),
    'Ask the person to take over in the Operator',
  )
  equal(await run.act(lease, lease.id, { kind: 'status' }), {
    mode: 'challenge',
  })
})

test('a code sent for the waiting verification step hands the run back to the agent', async () => {
  let { start, run, lease } = fixture(undefined, Infinity, true)
  await start()
  equal(await run.act(lease, lease.id, { kind: 'code', text: '123456' }), {
    mode: 'agent',
  })
  equal(
    (await run.act(lease, lease.id, { kind: 'observe' })).text,
    'Ready',
  )
})

test('a download names a link or nothing, and a code is a short code', () => {
  equal(
    [
      { kind: 'download' },
      { kind: 'download', target: 3 },
      { kind: 'download', target: 0 },
      { kind: 'code', text: '123-456' },
      { kind: 'code', text: '12' },
      { kind: 'code', text: '<script>' },
    ].map(command),
    [
      { kind: 'download' },
      { kind: 'download', target: 3 },
      undefined,
      { kind: 'code', text: '123-456' },
      undefined,
      undefined,
    ],
  )
})

test('twenty received viewer messages cost one relay request', () => {
  equal(managedBrowserDollars(0, 0, 1, 40), managedBrowserDollars(0, 0, 3))
})

test('the alarm drops expired sign-in after its browser has already closed', async () => {
  let { lease, time, start, run, fresh, alarms, forgotten } = fixture(60_000)
  await start()
  await run.act(lease, lease.id, { kind: 'close' })
  equal(alarms.at(-1), 60_000)
  await time.advance(60_000)
  await fresh().alarm()
  equal(forgotten, [lease.revision])
})

test('whether the website took the saved sign-in is told, and nothing while it waits for a code', async () => {
  let took = fixture()
  await took.start()
  equal(took.tries, [[true, undefined]])
  let refused = fixture()
  refused.driver.signIn = () =>
    Promise.resolve({ failed: 'Refused.', next: 'connection', refused: true })
  await throws(() => refused.start(), 'Refused.')
  equal(refused.tries, [[false, 'Refused.']])
  let waits = fixture()
  waits.driver.signIn = () => Promise.resolve('challenge')
  await waits.start()
  equal(waits.tries, [])
})
