import { memory } from '@yaks/file/memory'
import * as io from '@yaks/file/io'
import { equal, test, throws, until } from '@yaks/testing'
import { traceControl } from './trace_control.ts'

// A control that polls its sidecar every millisecond, and a wait that looks
// as often, so noticing another instance's arming costs a test a millisecond
// rather than a quarter second.
let watching = (db: string, pid: number) => traceControl(db, pid, 1)
let noticed = (fact: () => Promise<boolean>, label: string) =>
  until(fact, { poll: 1, label })

let scratch = async <T>(run: (db: string) => T | Promise<T>): Promise<T> => {
  let dir = memory()
  return await run(`${dir}/watched.db`)
}

test('trace control targets one PID and preserves independent rates and captures', () =>
  scratch(async (db) => {
    let server = watching(db, 101)
    let worker = watching(db, 102)
    let arm = traceControl(db, 103)
    try {
      equal(await worker.take(), { requested: false, rate: 0 })
      await arm.set({ process: 101, next: 2, rate: 0.25 })
      await noticed(
        async () => (await server.take()).requested,
        'server receives targeted capture',
      )
      equal(await worker.take(), { requested: false, rate: 0 })
      equal(await server.take(), { requested: true, rate: 0.25 })
      equal(await server.take(), { requested: false, rate: 0.25 })
      await arm.set({ rate: 0.5 })
      await noticed(
        async () => (await worker.take()).rate == 0.5,
        'worker receives global rate',
      )
      equal(await server.take(), { requested: false, rate: 0.25 })
      equal(await arm.set({ next: 1 }), { next: 1, rate: 0.5 })
      await noticed(
        async () => (await worker.take()).requested,
        'worker receives shared capture',
      )
      equal(await server.take(), { requested: false, rate: 0.25 })
    } finally {
      server.close()
      worker.close()
      arm.close()
    }
  }))

test('independent control instances atomically consume a shared budget', () =>
  scratch(async (db) => {
    let arm = traceControl(db)
    try {
      await arm.set({ next: 3 })
      // Each instance reads the same three captures before concurrent take calls.
      let consumers = Array.from(
        { length: 12 },
        (_, i) => traceControl(db, 100 + i),
      )
      try {
        let selected = await Promise.all(consumers.map((c) => c.take()))
        equal(selected.filter((s) => s.requested).length, 3)
        let after = traceControl(db)
        try {
          equal(await after.take(), { requested: false, rate: 0 })
        } finally {
          after.close()
        }
      } finally {
        consumers.forEach((c) => c.close())
      }
    } finally {
      arm.close()
    }
  }))

test('idle trace controls make no files and notice arming in a newly created parent', () =>
  scratch(async (db) => {
    let nested = db.replace('/watched.db', '/nested/watched.db')
    let idle = watching(nested, 101)
    let arm = traceControl(nested)
    try {
      for (let i = 0; i < 20; i++) {
        equal(await idle.take(), { requested: false, rate: 0 })
      }
      throws(() => io.statSync(`${nested}.trace.json`))
      await arm.set({ process: 101, next: 1 })
      await noticed(
        async () => (await idle.take()).requested,
        'new directory capture arrives',
      )
      equal(await idle.take(), { requested: false, rate: 0 })
    } finally {
      idle.close()
      arm.close()
    }
  }))

test('a slow sidecar poll leaves the last known trace settings available', async () => {
  let db = `/trace-test-${crypto.randomUUID()}/watched.db`
  let path = `${db}.trace.json`
  let slow = Promise.withResolvers<void>()
  let stats = 0, sync = 0
  let version = (ino: number) => ({
    ino,
    mtime: new Date(0),
    size: 64,
    isFile: () => true,
    isDirectory: () => false,
    isSymbolicLink: () => false,
  })
  let text = (rate: number) => JSON.stringify({ next: 0, rate, processes: {} })
  io.mount({
    holds: (target) => target == path,
    fs: {
      statSync: () => {
        sync++
        return version(1)
      },
      readFileSync: () => {
        sync++
        return text(0.25)
      },
    },
    fsp: {
      stat: async () => {
        if (++stats == 1) return version(1)
        await slow.promise
        return version(2)
      },
      readFile: () => Promise.resolve(text(stats == 1 ? 0.25 : 0.5)),
    },
  })
  let control = watching(db, 101)
  try {
    equal(await control.take(), { requested: false, rate: 0.25 })
    equal(sync, 0)
    await until(() => stats >= 2, { poll: 1, label: 'second stat starts' })
    equal(await control.take(), { requested: false, rate: 0.25 })
    equal(stats, 2)
    slow.resolve()
    await noticed(async () => (await control.take()).rate == 0.5, 'new rate')
    equal(sync, 0)
  } finally {
    slow.resolve()
    control.close()
  }
})

test('trace controls reject invalid probability and capture counts without writing', () =>
  scratch((db) => {
    let control = traceControl(db)
    try {
      for (let next of [-1, 0.5, Infinity, NaN, Number.MAX_SAFE_INTEGER + 1]) {
        throws(() => control.set({ next }))
      }
      for (let rate of [-1, 1.1, Infinity, NaN]) {
        throws(() => control.set({ rate }))
      }
      for (let process of [-1, 0, 0.5, Infinity]) {
        throws(() => control.set({ process }))
      }
      throws(() => io.statSync(`${db}.trace.json`))
    } finally {
      control.close()
    }
  }))

let commandResult = await scratch(async (db) => {
  let { traceCommand } = await import('./trace_control.ts')
  let said: string[] = []
  let code = await traceCommand({ db }).run!({
    process: 101,
    next: 2,
    rate: 0.1,
  }, { out: (line) => void said.push(line) } as import('./run.ts').Ctx)
  let absent = false
  try {
    io.statSync(db)
  } catch (error) {
    if (!(error instanceof io.errors.NotFound)) throw error
    absent = true
  }
  let control = traceControl(db, 101)
  try {
    return {
      code,
      said: JSON.parse(said[0]),
      absent,
      selection: await control.take(),
    }
  } finally {
    control.close()
  }
})
test('trace command arms a missing database without opening or creating it', () => {
  equal(commandResult, {
    code: 0,
    said: { next: 2, rate: 0.1, process: 101 },
    absent: true,
    selection: { requested: true, rate: 0.1 },
  })
})

let kept = await scratch(async (db) => {
  let worker = traceControl(db, 101), other = traceControl(db, 102)
  let arm = traceControl(db)
  let wrote = (pid: number) => {
    try {
      return JSON.parse(io.readTextFileSync(`${db}.${pid}.cpuprofile`))
    } catch {
      return undefined
    }
  }
  try {
    await worker.profiled({ n: 0 })
    let unasked = wrote(101)
    await arm.set({ process: 101, profile: true })
    // A control made after the arming reads it at once.
    let asked = traceControl(db, 101)
    await asked.profiled({ n: 1 })
    await asked.profiled({ n: 2 })
    await other.profiled({ n: 3 })
    asked.close()
    return { unasked, asked: wrote(101), other: wrote(102) }
  } finally {
    worker.close()
    other.close()
    arm.close()
  }
})

test('a process asked for its profile writes one, and no other process does', () => {
  equal(kept, { unasked: undefined, asked: { n: 1 }, other: undefined })
})
