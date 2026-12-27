// Construction, lifecycle and RPC wrappers keep their invocation's reports.
import { PLATFORM_OBJECT } from '@yaks/platform/hosted-children'
import { equal, test, throws } from '@yaks/testing'
import type { Bundle, Comp } from '@yaks/graph'
import { instrument } from './defects-runtime.ts'
import { caught } from '@yaks/workerd/defects'
import { restart, type Restartable } from '@yaks/directory/running'
import { storeOf } from './speaks.ts'
import { bounded, SCAN } from '@yaks/durable-object/ceiling'
import { Durable, type State } from '@yaks/durable-object/object'
import { durable as raw } from '../../packages/durable-object/testing.ts'

class Subject {
  constructor(_state: unknown, _env: unknown) {
    caught(Error('constructor failure'), {})
  }
  fetch() {
    caught(Error('lifecycle failure'), {})
    return new Response('answered', { status: 500 })
  }
  fail() {
    throw Error('RPC failure')
  }
}

test('instrumentation reports constructor, lifecycle and escaping RPC failures', async () => {
  let rows: Bundle[] = []
  let env = {
    ERRORS: {
      send: (batch: Bundle[]) => {
        rows.push(...batch)
        return Promise.resolve()
      },
    },
  }
  let Tracked = instrument(Subject)
  let object = new Tracked({}, env)
  equal(object.fetch().status, 500)
  await throws(() => object.fail(), 'RPC failure')
  rows = rows.filter((row) => row.error)
  equal(rows.map((row) => (row.exception as { value: string }).value).sort(), [
    'RPC failure',
    'constructor failure',
    'lifecycle failure',
  ])
  equal(
    rows.map((row) => (row.error as { tags: { request: string } }).tags.request)
      .sort(),
    [
      'Subject constructor',
      'Subject fail',
      'Subject fetch',
    ],
  )
})

class Reading {
  constructor(
    private state: { storage: Parameters<typeof bounded>[0] },
    _env: unknown,
  ) {}
  read() {
    bounded(this.state.storage).count({
      shape: () => 'statement returning one row',
      rowsRead: SCAN,
      rowsWritten: 0,
      returned: 1,
    })
    return 1
  }
}

test('instrumentation keeps a store Scan as a warning and returns the answer', () => {
  let rows: Bundle[] = []
  let env = {
    ERRORS: {
      send: (batch: Bundle[]) => {
        rows.push(...batch)
        return Promise.resolve()
      },
    },
  }
  let state = {
    id: { name: 'ada/notes' },
    storage: {
      ...raw(),
      sql: { exec: () => [] },
      transactionSync: <T>(run: () => T) => run(),
    },
  }
  let tracked = new (instrument(Reading))(state, env)
  equal(tracked.read(), 1)
  let [error] = rows.flatMap((row) => row.error ? [row.error as Comp] : [])
  equal([error.level, (error.tags as Comp).object], ['warning', 'ada/notes'])
})

// abort can throw before storage's replacement probe notices the shutdown.
// The reset belongs to the caller's retry, even while SELECT and a transaction
// on the retiring object's storage still answer.
class Retiring {
  restarted = false
  constructor(private state: Restartable, private env: unknown) {}
  // deno-lint-ignore require-await
  async fetch() {
    if (!this.restarted) {
      this.restarted = true
      restart(this.state, 'Durable Object reset because the store is moving')
    }
    return new Response('answered')
  }
}

test('a deliberate restart is retried without reporting the retiring instance', async () => {
  let rows: Bundle[] = [], attempts = 0
  let env = {
    ERRORS: {
      send: (batch: Bundle[]) => {
        rows.push(...batch)
        return Promise.resolve()
      },
    },
  }
  let state = {
    storage: {
      ...raw(),
      sql: { exec: () => [] },
      transactionSync: <T>(run: () => T) => run(),
    },
    abort: (reason?: string): never => {
      throw new Error(reason)
    },
  }
  let Tracked = instrument(Retiring), old = new Tracked(state, env)
  let ns = {
    idFromName: (name: string) => name,
    get: () => ({
      fetch: () => {
        attempts++
        return old.fetch()
      },
    }),
  }
  let answer = await storeOf(
    ns,
    'ada/notes',
    undefined,
    () => Promise.resolve(),
  )('/query')
  equal(await answer.text(), 'answered')
  equal(attempts, 2)
  equal(rows.filter((row) => row.error), [])
})

// A new instance goes on in the hour an earlier one kept, and the first
// statement that starts a store writes: the directory must take it, or every
// door that reads the directory fails until the hour ends.
test('the directory is never stopped, even in an hour an earlier instance spent past its writes', () => {
  let stopped = (name: string) => {
    let kept = new Map<string, unknown>([['ceiling:spent', [
      { ms: 3_600_000, since: Date.now(), read: 0, written: 500_001 },
    ]]])
    let storage = {
      kv: { get: (k: string) => kept.get(k), put: kept.set.bind(kept) },
      sql: { exec: () => [] },
      transactionSync: <T>(run: () => T) => run(),
    }
    new (instrument(Subject))({ id: { name }, storage }, {})
    return bounded(storage).refusal(true)?.name ?? null
  }
  equal([stopped(PLATFORM_OBJECT), stopped('ada/notes')], [null, 'Stopped'])
})

// An object that expects a failure of the work it times, as the Operator's
// pool does of a model step it will ask again.
class Expecting extends Durable {
  constructor(ctx: State, _env: unknown) {
    super(ctx, { open: () => Promise.resolve({}), report: () => {} })
  }
  expects() {
    return this.timed('step', () => Promise.reject(Error('asked again')))
      .catch(() => 'waiting')
  }
  breaks() {
    return this.timed('step', () => Promise.reject(Error('broke')))
  }
}

test('a failure of timed work is reported only where it escapes the entry', async () => {
  let rows: Bundle[] = []
  let env = {
    ERRORS: {
      send: (batch: Bundle[]) => {
        rows.push(...batch)
        return Promise.resolve()
      },
    },
  }
  let ctx = {
    storage: { ...raw(), sql: { exec: () => [] } },
    acceptWebSocket() {},
    getWebSockets: () => [],
  } as unknown as State
  let object = new (instrument(Expecting))(ctx, env)
  equal(await object.expects(), 'waiting')
  await throws(() => object.breaks(), 'broke')
  equal(
    rows.filter((row) => row.error).map((row) => [
      (row.exception as Comp).value,
      ((row.error as Comp).tags as Comp).request,
    ]),
    [['broke', 'Expecting breaks']],
  )
})
