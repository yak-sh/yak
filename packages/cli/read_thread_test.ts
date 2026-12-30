// Reader scheduling and teardown through an in-process worker.
import { whole } from '@yaks/query'
import { test } from '@yaks/testing'
import { assertEquals, assertMatch, assertRejects } from '@std/assert'
import { readThread } from './read_thread.ts'
import type { Spent } from './stall.ts'
import { readActivity } from './read_activity.ts'
import { type Asker, asking } from '@yaks/graph/asker'
import { Interrupted } from '@yaks/tools/errors'
import { Refused } from '@yaks/graph/errors'

// A worker stuck in synchronous SQL cannot service the close message. No
// writes live in this worker, so closing must terminate it without a reply.
test('closing a busy web reader terminates it and rejects its waiting reads', async () => {
  let Original = globalThis.Worker
  let terminated = 0
  class Busy {
    onmessage = null
    onerror = null
    postMessage() {}
    terminate() {
      terminated++
    }
  }
  globalThis.Worker = Busy as unknown as typeof Worker
  try {
    let reader = readThread('unused.json')
    let waiting = assertRejects(
      () =>
        Promise.resolve(
          asking({ door: 'graph_query' }, () => reader.read('.doc')),
        ),
      Interrupted,
      'the reader closed: .doc (asked by graph_query)',
    )
    let closed = false
    let closing = reader.close().then(() => {
      closed = true
    })
    await Promise.resolve()
    assertEquals(terminated, 1)
    assertEquals(closed, true)
    await waiting
    await closing
    await reader.close()
    assertEquals(terminated, 1)
    await assertRejects(
      () => Promise.resolve(reader.read('.doc')),
      Error,
      'the reader is closed: .doc',
    )
  } finally {
    globalThis.Worker = Original
  }
})

// Readiness must exercise the reader's query path, not an empty identity seek.
test('reader readiness waits for a read on every worker and propagates a refusal', async () => {
  let Original = globalThis.Worker
  let answers: ((failed: boolean) => void)[] = []
  let answer = (failed: boolean) => answers.splice(0).forEach((a) => a(failed))
  class Reader {
    onmessage: ((event: { data: unknown }) => void) | null = null
    onerror = null
    postMessage(data: { id?: number; op?: string }) {
      if (!data.id) return
      if (data.op == 'get') {
        this.onmessage?.({ data: { id: data.id, value: [] } })
      } else {
        answers.push((failed) =>
          this.onmessage?.({
            data: failed
              ? {
                id: data.id,
                error: {
                  name: 'Refused',
                  message: 'query failed',
                  details: {},
                },
              }
              : { id: data.id, value: [] },
          })
        )
      }
    }
    terminate() {}
  }
  globalThis.Worker = Reader as unknown as typeof Worker
  let reader = readThread('unused.json')
  try {
    let settled = false
    let waiting = reader.ready().then(() => {
      settled = true
    })
    await Promise.resolve()
    await Promise.resolve()
    assertEquals(settled, false)
    assertEquals(answers.length, 3)
    answer(false)
    await waiting
    assertEquals(settled, true)
    let failed = assertRejects(() => reader.ready(), Error, 'query failed')
    answer(true)
    await failed
  } finally {
    await reader.close()
    globalThis.Worker = Original
  }
})

// A fake worker: it records each read posted to it and answers the latest
// when told, as a worker returning from synchronous SQL would.
// Fake workers, started as soon as they are configured unless `starting`:
// then each starts when its `start` is called.
let fakes = (
  { starting = false, clock = () => 0 }: {
    starting?: boolean
    clock?: () => number
  } = {},
) => {
  let workers: Fake[] = []
  class Fake {
    onmessage: ((event: { data: unknown }) => void) | null = null
    onerror = null
    jobs: {
      id: number
      op?: string
      query?: string
      opts?: object
      comps?: string[]
      observed?: boolean
    }[] = []
    activity?: ReturnType<typeof readActivity>
    ended = false
    constructor() {
      workers.push(this)
    }
    postMessage(
      data: {
        id?: number
        query?: string
        opts?: object
        activity?: SharedArrayBuffer
      },
    ) {
      if (data.activity) {
        this.activity = readActivity(data.activity, clock)
        this.activity.say('waiting in a read operation')
        if (!starting) this.start()
      }
      if (data.id) this.jobs.push({ ...data, id: data.id })
    }
    terminate() {
      this.ended = true
    }
    // As a worker does: where its thread is, then that it composed.
    start() {
      this.onmessage?.({ data: { thread: '1/task/2' } })
      this.onmessage?.({ data: { started: true } })
    }
    answer() {
      let job = this.jobs.at(-1)!
      this.onmessage?.({ data: { id: job.id, value: [] } })
    }
    posted() {
      this.activity!.done(this.jobs.at(-1)!.id)
    }
  }
  let Original = globalThis.Worker
  globalThis.Worker = Fake as unknown as typeof Worker
  return { workers, restore: () => globalThis.Worker = Original }
}
let abandoned = (reader: ReturnType<typeof readThread>, query: string) => {
  let abort = new AbortController()
  let refused = assertRejects(
    () => Promise.resolve(reader.read(whole(query), { signal: abort.signal })),
    DOMException,
    'aborted',
  )
  return { abort: () => abort.abort(), refused }
}

// A synchronous query occupies its worker until it returns. Independent reads
// bypass a slow one. A cancelled read is refused at once, and its worker,
// kept, takes the next read when that SQL returns: Deno keeps part of every
// worker that ends, so a cancel never ends one.
test('independent reads bypass slow SQL and cancelled reads keep their workers', async () => {
  let { workers, restore } = fakes()
  let reader = readThread('unused.json')
  try {
    let slow = reader.read('.slow')
    let fast = reader.read('.fast')
    assertEquals(workers.length, 2)
    workers[1].answer()
    assertEquals(await fast, [])
    workers[0].answer()
    await slow
    let clicks = Array.from({ length: 4 }, () => abandoned(reader, '.old'))
    for (let click of clicks) click.abort()
    await Promise.all(clicks.map((c) => c.refused))
    let latest = reader.read('.latest')
    // The first worker back from its cancelled read answers the latest one.
    workers[1].answer()
    assertEquals(workers[1].jobs.at(-1)?.query, '.latest')
    assertEquals(workers[1].jobs.at(-1)?.opts, {})
    workers[1].answer()
    assertEquals(await latest, [])
    workers[0].answer()
    let next = reader.read('.next')
    assertEquals(workers[0].jobs.at(-1)?.query, '.next')
    workers[0].answer()
    assertEquals(await next, [])
    assertEquals(workers.map((w) => w.ended), [false, false])
  } finally {
    await reader.close()
    restore()
  }
})

// A cancelled read still running past its grace is a runaway: its worker is
// let go, and the reads waiting behind it go on in a new one.
test('a cancelled read past its grace gives up its worker', async () => {
  let { workers, restore } = fakes()
  let overdue: (() => void)[] = []
  let reader = readThread('unused.json', {
    timer: (fn) => {
      overdue.push(fn)
      return () => {}
    },
  })
  try {
    let runaway = abandoned(reader, '.runaway')
    let busy = reader.read('.busy')
    let queued = reader.read('.queued')
    runaway.abort()
    await runaway.refused
    for (let fn of [...overdue]) fn()
    assertEquals(workers[0].ended, true)
    assertEquals(workers[2].jobs.at(-1)?.query, '.queued')
    workers[1].answer()
    workers[2].answer()
    assertEquals(await Promise.all([busy, queued]), [[], []])
  } finally {
    await reader.close()
    restore()
  }
})

// Two reads that never end held both lanes, and every read behind them.
test('a read past its longest is refused and frees its lane', async () => {
  let { workers, restore } = fakes()
  let clock = 0
  let due: { at: number; fn: () => void }[] = []
  let reader = readThread('unused.json', {
    now: () => clock,
    measure: () => undefined,
    observe: () => () => {},
    timer: (fn, ms) => {
      let timer = { at: clock + ms, fn }
      due.push(timer)
      return () => due = due.filter((t) => t !== timer)
    },
  })
  let to = (ms: number) => {
    clock = ms
    for (let timer of due.filter((t) => t.at <= clock)) {
      due = due.filter((t) => t !== timer)
      timer.fn()
    }
  }
  try {
    let stuck = ['.one', '.two'].map((q) =>
      assertRejects(
        () => Promise.resolve(reader.read(whole(q))),
        Refused,
        `this read ran 120 s without an answer and was stopped: ${q}`,
      )
    )
    let queued = reader.read('.queued')
    for (let ms of [10_000, 11_000, 119_000]) to(ms)
    assertEquals(workers.map((w) => w.ended), [false, false])
    to(120_000)
    await Promise.all(stuck)
    assertEquals(workers.map((w) => w.ended), [true, true, false])
    assertEquals(workers[2].jobs.at(-1)?.query, '.queued')
    workers[2].answer()
    assertEquals(await queued, [])
  } finally {
    await reader.close()
    restore()
  }
})

// A reader over workers whose statements can be stopped: `cut` lists the
// connection of each interrupt.
let stoppable = () => {
  let { workers, restore } = fakes()
  let clock = 0
  let due: { at: number; fn: () => void }[] = []
  let cut: bigint[] = []
  let reader = readThread('unused.json', {
    now: () => clock,
    measure: () => undefined,
    observe: () => () => {},
    interrupt: (address) => void cut.push(address),
    timer: (fn, ms) => {
      let timer = { at: clock + ms, fn }
      due.push(timer)
      return () => due = due.filter((t) => t !== timer)
    },
  })
  return {
    workers,
    reader,
    cut,
    /** what a real worker says and does as it takes up its latest read */
    begin: (n: number) => {
      workers[n].onmessage?.({ data: { address: BigInt(n) } })
      workers[n].activity!.begin(workers[n].jobs.at(-1)!.id)
    },
    interrupted: (n: number) => {
      let { id } = workers[n].jobs.at(-1)!
      let error = { name: 'Error', message: 'interrupted', details: {} }
      workers[n].onmessage?.({ data: { id, error } })
    },
    to: (ms: number) => {
      clock = ms
      for (let timer of due.filter((t) => t.at <= clock)) {
        if (!due.includes(timer)) continue
        due = due.filter((t) => t !== timer)
        timer.fn()
      }
    },
    [Symbol.asyncDispose]: async () => {
      await reader.close()
      restore()
    },
  }
}

// Two searches of every kept tool result held both lanes, and 489 reads
// behind them (T-11969).
test('the newer of two long reads gives way to the reads waiting', async () => {
  await using f = stoppable()
  let { reader, workers, cut, begin, to } = f
  // Each worker has said where its connection is before these reads.
  let warm = [reader.read('.w'), reader.read('.w')]
  begin(0), begin(1)
  workers[0].answer(), workers[1].answer()
  await Promise.all(warm)
  let long = [reader.read('.one'), reader.read('.two')]
  begin(0), begin(1)
  to(2_000)
  assertEquals(cut, [], 'nothing waits, so both go on')
  let queued = [reader.read('.three'), reader.read('.four')]
  assertEquals(cut, [1n])
  f.interrupted(1)
  for (let [i, query] of ['.three', '.four'].entries()) {
    assertEquals(workers[1].jobs.at(-1)?.query, query)
    workers[1].answer()
    assertEquals(await queued[i], [])
  }
  // The one that gave way waits for the other long read, then runs whole.
  assertEquals(workers[1].jobs.at(-1)?.query, '.four')
  workers[0].answer()
  assertEquals(await long[0], [])
  let again = workers.findIndex((w) => w.jobs.at(-1)?.query == '.two')
  begin(again)
  let other = reader.read('.five')
  begin(1 - again)
  let last = reader.read('.six')
  to(4_000)
  assertEquals(cut, [1n, BigInt(1 - again)], 'a read gives way once')
  workers[again].answer()
  assertEquals(await long[1], [])
  f.interrupted(1 - again)
  for (let w of workers) w.answer()
  for (let w of workers) w.answer()
  assertEquals(await Promise.all([other, last]), [[], []])
  assertEquals(workers.map((w) => w.ended), [false, false])
})

test('a read left or past its longest is stopped and keeps its worker', async () => {
  await using f = stoppable()
  let { reader, workers, cut, begin, to } = f
  let left = abandoned(reader, '.left')
  begin(0)
  left.abort()
  await left.refused
  assertEquals(cut, [0n])
  to(100)
  assertEquals(cut, [0n, 0n], 'tried again until it answers')
  f.interrupted(0)
  let endless = assertRejects(
    () => Promise.resolve(reader.read('.endless')),
    Refused,
    'this read ran 120 s without an answer and was stopped',
  )
  begin(0)
  for (let ms of [10_100, 11_100, 120_100]) to(ms)
  await endless
  assertEquals(cut.length, 3)
  f.interrupted(0)
  let next = reader.read('.next')
  workers[0].answer()
  assertEquals(await next, [])
  assertEquals(workers.map((w) => w.ended), [false])
})

// The box is why it is slow, so it is not told as slow, but it still holds a
// lane others wait for (bug 5dc62b1c).
test('a read the box holds past its longest frees its lane too', async () => {
  for (let wait of [0, 1]) {
    let { workers, restore } = fakes()
    let clock = 0, told = 0
    let due: { at: number; fn: () => void }[] = []
    let reader = readThread('unused.json', {
      now: () => clock,
      // Held by the disk, or by other work on the CPUs.
      measure: () => ({ cpu: 0, wait: wait * clock, read: 0 }),
      starved: () => {},
      diskStarved: () => {},
      observe: (_thread, log) => {
        log.add({ at: clock, state: 'D/folio_wait_bit_common' })
        return () => {}
      },
      timer: (fn, ms) => {
        let timer = { at: clock + ms, fn }
        due.push(timer)
        return () => due = due.filter((t) => t !== timer)
      },
    })
    reader.overrun(() => void told++)
    try {
      let stuck = assertRejects(
        () => Promise.resolve(reader.read('.doc')),
        Refused,
        'this read ran 120 s without an answer',
      )
      let to = (ms: number) => {
        clock = ms
        for (let timer of due.filter((t) => t.at <= clock)) {
          due = due.filter((t) => t !== timer)
          timer.fn()
        }
      }
      for (let ms = 1000; ms < 120_000; ms += 1000) to(ms)
      assertEquals([workers[0].ended, told], [false, 0])
      for (let ms = 120_000; ms <= 122_000; ms += 1000) to(ms)
      assertEquals([workers[0].ended, told], [true, 0])
      await stuck
    } finally {
      await reader.close()
      restore()
    }
  }
})

// A stopping web waits for its admitted writes, whose reads queue behind these
// lanes. Reads nobody waits for, cancelled before the stop or let go with the
// tool that asked them, give their workers up soon after.
test('a stopping reader soon frees the lanes of reads let go', async () => {
  let { workers, restore } = fakes()
  let timers = new Set<{ fn: () => void; ms: number }>()
  let reader = readThread('unused.json', {
    brief: 7,
    grace: 11,
    timer: (fn, ms) => {
      let t = { fn, ms }
      timers.add(t)
      return () => void timers.delete(t)
    },
  })
  let due = (ms: number) => [...timers].filter((t) => t.ms == ms)
  try {
    let hungUp = abandoned(reader, '.runaway')
    let cut = new AbortController()
    let tool = assertRejects(
      () =>
        Promise.resolve(
          asking(
            { door: 'graph_query', signal: cut.signal },
            () => reader.read('.slow'),
          ),
        ),
      DOMException,
      'aborted',
    )
    let write = reader.read('.write')
    hungUp.abort()
    await hungUp.refused
    assertEquals([due(11).length, due(7).length], [1, 0])
    reader.ending()
    assertEquals([due(11).length, due(7).length], [0, 1])
    cut.abort()
    await tool
    assertEquals(due(7).length, 2)
    for (let { fn } of due(7)) fn()
    assertEquals(workers.slice(0, 2).map((w) => w.ended), [true, true])
    assertEquals(workers[2].jobs.at(-1)?.query, '.write')
    workers[2].answer()
    assertEquals(await write, [])
  } finally {
    await reader.close()
    restore()
  }
})

// Drawing an answer's prose only makes it easier to read: past its time the
// answer is given as stored, and the lane it held is let go like any read
// whose caller left.
test('an answer slow to draw is given undrawn and gives up its worker', async () => {
  let { workers, restore } = fakes()
  let timers: { fn: () => void; ms: number }[] = []
  let reader = readThread('unused.json', {
    draw: 7,
    grace: 11,
    timer: (fn, ms) => {
      timers.push({ fn, ms })
      return () => {}
    },
  })
  let pass = (ms: number) =>
    timers.filter((t) => t.ms == ms).forEach((t) => t.fn())
  let answer = [{ entity: { eid: 'stored' } }]
  try {
    let drawn = reader.readable(answer)
    assertEquals(workers[0].jobs.at(-1)?.op, 'readable')
    pass(7)
    assertEquals(await drawn, answer)
    assertEquals(workers[0].ended, false)
    pass(11)
    assertEquals(workers[0].ended, true)
    let quick = reader.readable(answer)
    workers[1].answer()
    assertEquals(await quick, [])
  } finally {
    await reader.close()
    restore()
  }
})

// One read, `.memory.scope="secret"`, on a reader whose timers fire when its
// clock passes them, asked for `who` when given. Each step is `<ms>` (the
// clock moves there and the checks due run), `<ms> <cpu> <wait> [<MB>]` (the
// same, with what the worker's thread has spent by then, in s, and what
// storage has read for it), `answer`, or
// `start`: a worker made `starting` starts then. Says what was told, and who
// asked when someone did.
let watched = (...steps: string[]) => watching(undefined, steps)
let watching = async (
  who: Asker | undefined,
  steps: string[],
  {
    starting = false,
    starved = () => {},
    diskStarved = () => {},
    waitState,
    reading = false,
    levels = [],
  }: {
    starting?: boolean
    starved?: (evidence: string) => void
    diskStarved?: (evidence: string) => void
    waitState?: string
    levels?: (string | undefined)[]
    /** the platform says what storage read for the worker */
    reading?: boolean
  } = {},
) => {
  let { workers, restore } = fakes({ starting })
  let clock = 0,
    spent: Spent = { cpu: 0, wait: 0, ...reading ? { read: 0 } : {} }
  let due: { at: number; fn: () => void }[] = []
  let reader = readThread('unused.json', {
    now: () => clock,
    measure: () => ({ ...spent }),
    starved,
    diskStarved,
    observe: (_thread, log) => {
      if (waitState) log.add({ at: clock, state: waitState })
      return () => {}
    },
    timer: (fn, ms) => {
      let timer = { at: clock + ms, fn }
      due.push(timer)
      return () => due = due.filter((t) => t !== timer)
    },
  })
  let told: string[] = []
  reader.overrun((error, asker, level) => {
    levels.push(level)
    told.push(
      `${error.message} (${(error.cause as Error).message})` +
        (asker ? ` asked by ${JSON.stringify(asker)}` : ''),
    )
  })
  try {
    let long = Promise.resolve(
      asking(who, () => reader.read('.memory.scope="secret"')),
    )
    long.catch(() => {})
    for (let step of steps) {
      if (step == 'answer') {
        workers[0].answer()
        await long
        continue
      }
      if (step == 'start') {
        workers[0].start()
        continue
      }
      if (step == 'posted') {
        workers[0].posted()
        continue
      }
      if (step == 'next') {
        long = Promise.resolve(reader.read('.memory.scope="secret"'))
        long.catch(() => {})
        continue
      }
      let [ms, cpu, wait, mb] = step.split(' ').map(Number)
      clock = ms
      if (wait != null) {
        spent = { cpu: cpu * 1000, wait: wait * 1000 }
        if (mb != null) spent.read = mb * 1e6
      }
      for (let timer of due.filter((t) => t.at <= clock)) {
        due = due.filter((t) => t !== timer)
        timer.fn()
      }
    }
    return told
  } finally {
    await reader.close()
    restore()
  }
}

// A read whose own time passes `slow` while it runs is told once, by its
// masked query, with how its worker spent the time. Its own time leaves out
// what the box kept its worker waiting for a CPU, and no first look tells,
// since the answer may be waiting behind the main thread that just came free.
test('a read is told when its own time passes slow', async () => {
  let slow = 'a read has run 10 s and is still running: .memory.scope=? '
  let cases: [string[], string[]][] = [
    [['5000', 'answer', '30000'], []],
    [['10000 9 0.5', '11000 9.5 0.5', '30000'], [
      slow + '(in 11.0 s its worker ran 9.5 s on a CPU, waited 0.5 s for one ' +
      'and was off one 1.0 s; worker operation: waiting in a read operation, for 11.0 s; kernel wait sampling: no observations during the gap; its worker had not answered a read yet)',
    ]],
    // The main thread came free just before an on-time check; the answer was
    // waiting behind it.
    [['10500 0 0', 'answer', '30000'], []],
    // The main thread was held past the check; the answer was waiting.
    [['15800 0 0', 'answer', '30000'], []],
    [['15800 9 0', '16800 9.5 0'], [
      slow + '(in 16.8 s its worker ran 9.5 s on a CPU, waited 0.0 s for one ' +
      'and was off one 7.3 s; worker operation: waiting in a read operation, for 16.8 s; kernel wait sampling: no observations during the gap; its worker had not answered a read yet)',
    ]],
    // The box kept the worker waiting for a CPU: slow only on its own time.
    [['10000 2 7', 'answer', '30000'], []],
    [['10000 2 7', '17000 4 7'], [
      slow + '(in 17.0 s its worker ran 4.0 s on a CPU, waited 7.0 s for one ' +
      'and was off one 6.0 s; worker operation: waiting in a read operation, for 17.0 s; kernel wait sampling: no observations during the gap; its worker had not answered a read yet)',
    ]],
  ]
  for (let [steps, told] of cases) assertEquals(await watched(...steps), told)
})

test('a slow read warns with the kernel wait sampled before its deadline', async () => {
  let levels: (string | undefined)[] = []
  let [report] = await watching(undefined, [
    '1000 0.2 0',
    '10000 0.3 0',
    '11000 0.4 0',
  ], { waitState: 'D/io_schedule', levels })
  assertEquals(levels, ['warning'])
  assertMatch(report, /1 observations 1\.0 s–1\.0 s: D\/io_schedule/)
})

test('a CPU-delayed read below its own deadline reports the scheduler delay', async () => {
  let waits: string[] = []
  let reports = await watching(undefined, [
    '10000 2 5',
    '15800 2.4 6.2',
    'answer',
  ], { starved: (evidence) => void waits.push(evidence) })
  assertEquals(reports, [])
  assertEquals(waits.length, 1)
  assertMatch(waits[0], /waited 5\.0 s for one.*; worker operation: /)
})

// A read that waited a second for a CPU and spent the rest on its own work is
// its own slowness, not the box's.
test('a read that mostly worked is not told as a CPU-starved box', async () => {
  let waits: string[] = []
  let reports = await watching(undefined, ['10000 2.3 1.4', 'answer'], {
    starved: (evidence) => void waits.push(evidence),
  })
  assertEquals([reports, waits], [[], []])
})

// A cheap read held on a disk others kept busy is the box's, told once per
// incident; one that reads at the disk's speed is its own query's.
test('a read blocked on a busy disk is told as the box, not as slow', async () => {
  let disk: string[] = []
  let held = (mb: string) =>
    watching(undefined, ['1000 0.1 0 0', `11000 0.2 0 ${mb}`, '12000'], {
      waitState: 'D/folio_wait_bit_common',
      reading: true,
      diskStarved: (evidence) => void disk.push(evidence),
    })
  assertEquals(await held('0.1'), [])
  assertEquals(disk.length, 1)
  assertMatch(disk[0], /had the disk read 0\.1 MB.*D\/folio_wait_bit_common/s)
  assertMatch((await held('400'))[0], /^a read has run 10 s/)
  assertEquals(disk.length, 1)
})

// A read given to a worker still starting (loading its modules, composing its
// graph) waits on the start, and its time begins when the worker has started.
test('a read is timed from its worker starting', async () => {
  let starting = (...steps: string[]) =>
    watching(undefined, steps, { starting: true })
  assertEquals(
    await starting('10000 0.2 0', '11000 0.2 0', 'start', 'answer', '30000'),
    [],
  )
  assertEquals(
    await starting('11000 0.2 0', 'start', '21000 9 0', '22000 9.5 0'),
    [
      'a read has run 10 s and is still running: .memory.scope=? ' +
      '(in 11.0 s its worker ran 9.3 s on a CPU, waited 0.0 s for one ' +
      'and was off one 1.7 s; worker operation: waiting in a read operation, for 22.0 s; kernel wait sampling: no observations during the gap; its worker had not answered a read yet)',
    ],
  )
})

test('a posted read reply awaiting delivery is no longer a running read', async () => {
  assertEquals(
    await watched('10000 0.1 0', 'posted', '11000 0.1 0', 'answer'),
    [],
  )
})

test('a previous posted reply does not hide a later read still running', async () => {
  assertEquals(
    (await watched('posted', 'answer', 'next', '10000 9 0', '11000 9.5 0'))
      .length,
    1,
  )
})

test('a cancelled read whose reply was posted keeps its worker', async () => {
  let { workers, restore } = fakes()
  let timers: (() => void)[] = []
  let reader = readThread('unused.json', {
    timer: (fn) => {
      timers.push(fn)
      return () => {}
    },
  })
  try {
    let read = abandoned(reader, '.completed')
    workers[0].posted()
    read.abort()
    await read.refused
    for (let timer of [...timers]) timer()
    assertEquals(workers[0].ended, false)
    workers[0].answer()
  } finally {
    await reader.close()
    restore()
  }
})

// A slow read names who asked it, as its door said where the read began: the
// timer that tells of it runs long after the door's work has moved on.
test('a slow read is told with who asked it', async () => {
  let who = { door: '/ws', page: '/P-19', session: 's' }
  let [told] = await watching(who, ['10000 9 0', '11000 9.5 0'])
  assertEquals(told.split(' asked by ')[1], JSON.stringify(who))
})

// Read projections and raw storage requests share scheduling but stay distinct
// across the thread boundary, including raw component selections.
test('raw storage reads keep their arguments and connection-local revisions distinct', async () => {
  let { workers, restore } = fakes()
  let reader = readThread('unused.json')
  let reply = (worker: typeof workers[number], value: unknown) => {
    let job = worker.jobs.at(-1)!
    worker.onmessage?.({ data: { id: job.id, value } })
  }
  try {
    let found = reader.storage.read('.doc', { native: true }, ['doc'])
    let job = workers[0].jobs[0]
    assertEquals(job, {
      id: 1,
      op: 'rawRead',
      query: '.doc',
      opts: { native: true },
      comps: ['doc'],
      observed: false,
    })
    reply(workers[0], [{ entity: { eid: 'x' } }])
    assertEquals(await found, [{ entity: { eid: 'x' } }])
    let first = reader.storage.revision!()
    let occupied = reader.read('.slow')
    reply(workers[0], 1)
    let token = await first
    let second = reader.storage.revision!()
    reply(workers[0], 1)
    assertEquals(await second, token)
    let busy = reader.read('.busy')
    let next = reader.storage.revision!()
    reply(workers[2], 1)
    assertEquals((await next) === token, false)
    reply(workers[1], [])
    await occupied
    reply(workers[0], [])
    await busy
  } finally {
    await reader.close()
    restore()
  }
})

test('a reader says what its lanes are reading and what waits', async () => {
  let at = 0, spent: Spent = { cpu: 0, wait: 0 }
  let { workers, restore } = fakes({ clock: () => at })
  let reader = readThread('unused.json', {
    now: () => at,
    measure: () => spent,
  })
  try {
    let reads = [reader.read('.a'), reader.read('.b'), reader.read('.c')]
    at = 10
    workers[0].activity!.say('refreshing')
    assertMatch(
      reader.doing(),
      /had \.a for 10 ms \(its worker had not begun it; .*; it was in refreshing, for 0 ms\)/,
    )
    at = 15
    workers[0].activity!.begin(workers[0].jobs[0].id)
    workers[0].activity!.say('phase rank', '1 statements in 3 ms')
    at = 30
    workers[1].posted()
    at = 40
    spent = { cpu: 12, wait: 5 }
    assertEquals(
      reader.doing(),
      'a read lane had .a for 40 ms (its worker began it after 15 ms; ' +
        'in 40 ms that worker ran 12 ms on a CPU, waited 5 ms for one and ' +
        'was off one 23 ms; it was in phase rank, for 25 ms; ' +
        'before that 1 statements in 3 ms); ' +
        'a read lane had .b for 40 ms, its reply not yet heard ' +
        '(posted 10 ms ago; in 40 ms the main thread ran 12 ms on a CPU, ' +
        'waited 5 ms for one and was off one 23 ms); ' +
        '1 reads waited for a lane',
    )
    assertEquals(
      reader.doing({ brief: true }),
      'a read lane had .a for 40 ms; ' +
        'a read lane had .b for 40 ms, its reply not yet heard; ' +
        '1 reads waited for a lane',
    )
    workers[1].answer()
    workers[0].answer()
    workers[1].answer()
    await Promise.all(reads)
    assertEquals(
      reader.doing(),
      'a read lane was idle; a read lane was idle; 0 reads waited for a lane',
    )
  } finally {
    await reader.close()
    restore()
  }
})

// A finished tool call waited 9 s to read its own answer by key, behind the
// long queries holding both lanes (T-10218).
test('a keyed read never waits behind long queries', async () => {
  let { workers, restore } = fakes()
  let reader = readThread('unused.json')
  try {
    let long = [reader.read('.a'), reader.read('.b')]
    let queued = reader.read('.c')
    let gets = [reader.get(['x']), reader.storage.get(['y'])]
    assertEquals(workers.length, 3)
    workers[2].answer()
    assertEquals(await gets[0], [])
    workers[2].answer()
    assertEquals(await gets[1], [])
    // Its lane, free again, is kept for the next keyed read.
    assertEquals(workers[2].jobs.map((j) => j.op), ['get', 'rawGet'])
    workers[0].answer()
    assertEquals(workers[0].jobs.at(-1)?.query, '.c')
    workers[0].answer()
    workers[1].answer()
    await Promise.all([...long, queued])
  } finally {
    await reader.close()
    restore()
  }
})

// The effects pool stopped for minutes behind a queue of long queries, until
// the watchdog ended its process (T-11920).
test('a query asked keyed never waits behind long queries', async () => {
  let { workers, restore } = fakes()
  let reader = readThread('unused.json')
  try {
    let long = ['.a', '.b', '.c', '.d'].map((q) => reader.read(q as '.a'))
    let asked = [
      reader.read('.e', { keyed: true }),
      reader.rows('.f', { keyed: true }),
      reader.storage.read('.g', { keyed: true }),
    ]
    for (let answer of asked) {
      // How it is queued is the reader's: the worker's read never sees it.
      assertEquals('keyed' in (workers[2].jobs.at(-1)?.opts ?? {}), false)
      workers[2].answer()
      assertEquals(await answer, [])
    }
    assertEquals(workers[2].jobs.map((j) => j.query), ['.e', '.f', '.g'])
    for (let i of [0, 1, 0, 1]) workers[i].answer()
    await Promise.all(long)
  } finally {
    await reader.close()
    restore()
  }
})

// The journal feed's statements must keep up with what the feed keeps: one
// asked first takes the next free lane ahead of reads already waiting.
test('a statement asked first goes ahead of the reads waiting', async () => {
  let { workers, restore } = fakes()
  let reader = readThread('unused.json')
  try {
    let busy = [reader.read('.a'), reader.read('.b')]
    let queued = [reader.read('.c'), reader.read('.d')]
    let feed = reader.statements.query(
      { t: 'select', cols: [] } as never,
      { first: true },
    )
    workers[0].answer()
    await busy[0]
    assertEquals(workers[0].jobs.at(-1)?.op, 'statement')
    workers[0].answer()
    assertEquals(await feed, [])
    assertEquals(workers[0].jobs.at(-1)?.query, '.c')
    workers[1].answer()
    workers[0].answer()
    await Promise.all([...busy, queued[0]])
    workers[1].answer()
    await queued[1]
  } finally {
    await reader.close()
    restore()
  }
})

// A prompt's recall has 700 ms, and waited behind eight other callers' reads.
test('a read and a search asked first go ahead of the reads waiting', async () => {
  let { workers, restore } = fakes()
  let reader = readThread('unused.json')
  try {
    let all = [
      reader.read('.a'),
      reader.read('.b'),
      reader.read('.c'),
      reader.meaning('words', { limit: 2, first: true }),
      reader.read('.d', { first: true }),
    ]
    let ran: (string | undefined)[] = []
    for (let _ of [1, 2, 3]) {
      workers[0].answer()
      await Promise.resolve()
      let job = workers[0].jobs.at(-1)!
      ran.push(job.op == 'read' ? job.query : job.op)
      // The turn is the queue's: the worker's read never sees it.
      assertEquals('first' in (job.opts ?? {}), false)
    }
    assertEquals(ran, ['meaning', '.d', '.c'])
    workers[0].answer()
    workers[1].answer()
    await Promise.all(all)
  } finally {
    await reader.close()
    restore()
  }
})
